package main

import (
	"context"
	"log"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type eventKind string

const (
	eventAlarm   eventKind = "alarm"   // raised and cleared, acknowledged by the operator
	eventInfo    eventKind = "info"    // collector messages
	eventSetting eventKind = "setting" // holding register written from the panel
	eventCommand eventKind = "command" // command sent from the panel
)

const (
	dbTimeout = 2 * time.Second

	sourceCollector = "collector"
	sourcePanel     = "panel"
	codeConnection  = "conn"
)

type eventJSON struct {
	ID        int64      `json:"id"`
	Device    string     `json:"device"`
	Kind      eventKind  `json:"kind"`
	Source    string     `json:"source"`
	Message   string     `json:"message"`
	RaisedAt  time.Time  `json:"raised_at"`
	ClearedAt *time.Time `json:"cleared_at"`
	AckedAt   *time.Time `json:"acked_at"`
}

// eventCounts summarises a device's alarms for the overview.
type eventCounts struct {
	Unacked int         `json:"unacked"`
	Active  []eventJSON `json:"active"`
}

// events writes the event log. Errors are logged, not returned: a missing event must
// not stop polling or a write that already reached the device.
type events struct {
	pool *pgxpool.Pool
}

func (e *events) exec(sql string, args ...any) {
	ctx, cancel := context.WithTimeout(context.Background(), dbTimeout)
	defer cancel()
	if _, err := e.pool.Exec(ctx, sql, args...); err != nil {
		log.Printf("event log: %v", err)
	}
}

func (e *events) add(device string, kind eventKind, source, message string) {
	e.exec(`INSERT INTO events (device, kind, source, message) VALUES ($1, $2, $3, $4)`,
		device, kind, source, message)
}

// raise records an active alarm unless the same alarm is already active.
func (e *events) raise(device, code, source, message string) {
	e.exec(`INSERT INTO events (device, kind, source, message, code) VALUES ($1, 'alarm', $2, $3, $4)
		ON CONFLICT (device, code) WHERE cleared_at IS NULL AND code IS NOT NULL DO NOTHING`,
		device, source, message, code)
}

// clear marks the active alarm as gone; it stays unacknowledged until the operator confirms it.
func (e *events) clear(device, code string) {
	e.exec(`UPDATE events SET cleared_at = now() WHERE device = $1 AND code = $2 AND cleared_at IS NULL`,
		device, code)
}

const eventColumns = `id, device, kind, source, message, raised_at, cleared_at, acked_at`

func scanEvents(rows pgx.Rows) ([]eventJSON, error) {
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (eventJSON, error) {
		var ev eventJSON
		err := row.Scan(&ev.ID, &ev.Device, &ev.Kind, &ev.Source, &ev.Message, &ev.RaisedAt, &ev.ClearedAt, &ev.AckedAt)
		return ev, err
	})
}

// list returns the newest events of a device; filter is "active", "unacked" or anything else for all.
func (e *events) list(ctx context.Context, device, filter string, limit int) ([]eventJSON, error) {
	where := ""
	switch filter {
	case "active":
		where = " AND kind = 'alarm' AND cleared_at IS NULL"
	case "unacked":
		where = " AND kind = 'alarm' AND acked_at IS NULL"
	}
	rows, err := e.pool.Query(ctx, `SELECT `+eventColumns+` FROM events WHERE device = $1`+where+`
		ORDER BY raised_at DESC, id DESC LIMIT $2`, device, limit)
	if err != nil {
		return nil, err
	}
	return scanEvents(rows)
}

// counts returns unacknowledged and active alarms of all devices.
func (e *events) counts(ctx context.Context) (map[string]*eventCounts, error) {
	rows, err := e.pool.Query(ctx, `SELECT `+eventColumns+` FROM events
		WHERE kind = 'alarm' AND (acked_at IS NULL OR cleared_at IS NULL)
		ORDER BY raised_at DESC, id DESC`)
	if err != nil {
		return nil, err
	}
	list, err := scanEvents(rows)
	if err != nil {
		return nil, err
	}
	out := make(map[string]*eventCounts)
	for _, ev := range list {
		c := out[ev.Device]
		if c == nil {
			c = &eventCounts{Active: []eventJSON{}}
			out[ev.Device] = c
		}
		if ev.AckedAt == nil {
			c.Unacked++
		}
		if ev.ClearedAt == nil {
			c.Active = append(c.Active, ev)
		}
	}
	return out, nil
}

// ack acknowledges the given alarms of a device, or all of them when ids is empty.
func (e *events) ack(ctx context.Context, device string, ids []int64) (int64, error) {
	sql := `UPDATE events SET acked_at = now() WHERE device = $1 AND kind = 'alarm' AND acked_at IS NULL`
	args := []any{device}
	if len(ids) > 0 {
		sql += ` AND id = ANY($2)`
		args = append(args, ids)
	}
	tag, err := e.pool.Exec(ctx, sql, args...)
	return tag.RowsAffected(), err
}

func (e *events) descriptions(ctx context.Context) (map[string]string, error) {
	rows, err := e.pool.Query(ctx, `SELECT device, description FROM device_info`)
	if err != nil {
		return nil, err
	}
	out := make(map[string]string)
	var device, desc string
	_, err = pgx.ForEachRow(rows, []any{&device, &desc}, func() error {
		out[device] = desc
		return nil
	})
	return out, err
}

func (e *events) setDescription(ctx context.Context, device, desc string) error {
	_, err := e.pool.Exec(ctx, `INSERT INTO device_info (device, description) VALUES ($1, $2)
		ON CONFLICT (device) DO UPDATE SET description = EXCLUDED.description`, device, desc)
	return err
}
