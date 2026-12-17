package main

import (
	"encoding/csv"
	"fmt"
	"log"
	"net/http"
	"slices"
	"strconv"
	"time"
)

const exportTimeLayout = "2006-01-02T15:04:05.000Z07:00"

// getExport streams readings as CSV, one row per poll and device, one column per
// register. Query: from, to (RFC 3339), device and register (repeated).
func (s *server) getExport(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	from, err1 := time.Parse(time.RFC3339, q.Get("from"))
	to, err2 := time.Parse(time.RFC3339, q.Get("to"))
	if err1 != nil || err2 != nil || !from.Before(to) {
		http.Error(w, "from and to must be RFC 3339 times, from before to", http.StatusBadRequest)
		return
	}

	devices := q["device"]
	for _, d := range devices {
		if s.byName[d] == nil {
			http.Error(w, fmt.Sprintf("unknown device %q", d), http.StatusBadRequest)
			return
		}
	}
	var regs []string // in config order
	for i := range s.cfg.Registers {
		if name := s.cfg.Registers[i].Name; slices.Contains(q["register"], name) {
			regs = append(regs, name)
		}
	}
	if len(devices) == 0 || len(regs) != len(q["register"]) || len(regs) == 0 {
		http.Error(w, "select at least one device and known registers", http.StatusBadRequest)
		return
	}
	column := make(map[string]int, len(regs))
	for i, name := range regs {
		column[name] = 2 + i
	}

	rows, err := s.c.pool.Query(r.Context(), `SELECT time, device, register, value FROM register_readings
		WHERE device = ANY($1) AND register = ANY($2) AND time >= $3 AND time < $4
		ORDER BY device, time`, devices, regs, from, to)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	name := fmt.Sprintf("hmi_%s_%s.csv", from.Format("2006-01-02"), to.Format("2006-01-02"))
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+`"`)
	_, _ = w.Write([]byte("\xef\xbb\xbf")) // BOM, so Excel reads UTF-8

	cw := csv.NewWriter(w)
	cw.Comma = ';'
	_ = cw.Write(append([]string{"czas", "urzadzenie"}, regs...))

	// Readings of one poll share the time, so consecutive rows with the same
	// (device, time) form one CSV line.
	record := make([]string, 2+len(regs))
	var curDev string
	var curTime time.Time
	flush := func() {
		if curDev != "" {
			_ = cw.Write(record)
		}
	}
	var (
		t        time.Time
		dev, reg string
		v        float64
	)
	for rows.Next() {
		if err := rows.Scan(&t, &dev, &reg, &v); err != nil {
			log.Printf("export: %v", err)
			return
		}
		if dev != curDev || !t.Equal(curTime) {
			flush()
			curDev, curTime = dev, t
			clear(record)
			record[0] = t.UTC().Format(exportTimeLayout)
			record[1] = dev
		}
		record[column[reg]] = strconv.FormatFloat(v, 'f', -1, 64)
	}
	flush()
	if err := rows.Err(); err != nil {
		// Headers are already sent; the file ends early.
		log.Printf("export: %v", err)
	}
	cw.Flush()
}
