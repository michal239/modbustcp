package main

import (
	"context"
	"fmt"
	"log"
	"maps"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/simonvetter/modbus"
)

// collector holds what all device pollers share.
type collector struct {
	pool     *pgxpool.Pool
	events   *events
	blocks   []block
	holding  []block
	interval time.Duration
	hmi      *HMIConfig
	// dbOK reports whether the last insert of readings succeeded.
	dbOK atomic.Bool
}

// snapshot is the latest known state of a device, published by its poller after
// every poll. It is never modified after publishing.
type snapshot struct {
	Connected bool
	// Since is when Connected last changed.
	Since time.Time
	// Updated is the time of the last successful poll.
	Updated time.Time
	// Values holds the last value read for every register, also while disconnected.
	Values map[string]float64
	Error  string
}

// device polls one Modbus TCP device. The poller goroutine owns the Modbus
// connection: holding register reads and writes reach it through requests, and
// the HTTP server reads its state through snap.
type device struct {
	cfg      DeviceConfig
	requests chan holdingRequest
	snap     atomic.Pointer[snapshot]

	// Poller state.
	cur    snapshot
	online bool
	known  bool    // online is valid (a connection was attempted)
	alarms *uint32 // last alarm register value
}

func newDevice(cfg DeviceConfig) *device {
	d := &device{cfg: cfg, requests: make(chan holdingRequest)}
	d.cur = snapshot{Since: time.Now(), Values: map[string]float64{}}
	d.publish()
	return d
}

func (d *device) publish() {
	s := d.cur
	s.Values = maps.Clone(d.cur.Values)
	d.snap.Store(&s)
}

func (d *device) setOnline(c *collector, online bool, err error) {
	if err != nil {
		d.cur.Error = err.Error()
	} else {
		d.cur.Error = ""
	}
	if d.known && d.online == online {
		d.publish()
		return
	}
	d.known, d.online = true, online
	d.cur.Connected = online
	d.cur.Since = time.Now()
	d.publish()

	if online {
		c.events.clear(d.cfg.Name, codeConnection)
		c.events.add(d.cfg.Name, eventInfo, sourceCollector, "Połączono z urządzeniem "+d.cfg.Address())
	} else {
		c.events.raise(d.cfg.Name, codeConnection, sourceCollector, "Utrata połączenia Modbus z urządzeniem "+d.cfg.Address())
	}
}

// checkAlarms raises and clears alarm events for the configured bits that changed
// since the previous read (all of them on the first read).
func (d *device) checkAlarms(c *collector) {
	a := &c.hmi.Alarms
	v, ok := d.cur.Values[a.Register]
	if a.Register == "" || len(a.Bits) == 0 || !ok {
		return
	}
	cur := uint32(v)
	if d.alarms != nil && *d.alarms == cur {
		return
	}
	for _, b := range a.Bits {
		on := cur>>b.Bit&1 == 1
		if d.alarms != nil && (*d.alarms>>b.Bit&1 == 1) == on {
			continue
		}
		code := fmt.Sprintf("bit:%d", b.Bit)
		if on {
			c.events.raise(d.cfg.Name, code, a.Register, b.Name)
		} else {
			c.events.clear(d.cfg.Name, code)
		}
	}
	d.alarms = &cur
}

func (d *device) run(ctx context.Context, c *collector) {
	name := d.cfg.Name
	client, err := modbus.NewClient(&modbus.ClientConfiguration{
		URL:     d.cfg.ModbusURL(),
		Timeout: 2 * time.Second,
	})
	if err != nil {
		log.Fatalf("%s: modbus client config: %v", name, err)
	}
	if err = client.SetUnitId(d.cfg.UnitID); err != nil {
		log.Fatalf("%s: set unit id: %v", name, err)
	}
	if err = client.SetEncoding(modbus.BIG_ENDIAN, modbus.HIGH_WORD_FIRST); err != nil {
		log.Fatalf("%s: set encoding: %v", name, err)
	}

	conn := &connection{
		client: client,
		url:    d.cfg.ModbusURL(),
		unitID: d.cfg.UnitID,
		failed: func(err error) { d.setOnline(c, false, err) },
	}
	reconnect := func(err error) bool {
		d.setOnline(c, false, err)
		if !conn.reconnect(ctx, d.requests) {
			return false
		}
		d.setOnline(c, true, nil)
		return true
	}

	if !conn.open(ctx, d.requests) {
		return
	}
	defer client.Close()
	d.setOnline(c, true, nil)

	ticker := time.NewTicker(c.interval)
	defer ticker.Stop()

	var poll uint64 // poll counter for per-register "every"

	for {
		select {
		case <-ctx.Done():
			return
		case req := <-d.requests:
			resp := handleHolding(client, c.holding, req.writes)
			req.reply <- resp
			maps.Copy(d.cur.Values, resp.values)
			d.publish()
			if conn.lost(resp.err) && !reconnect(resp.err) {
				return
			}
		case <-ticker.C:
			reqStart := time.Now()
			var rows [][]any
			read := false
			for i := range c.blocks {
				b := &c.blocks[i]
				if !b.anyDue(poll) {
					continue
				}
				words, err := client.ReadRegisters(b.start, b.size, b.kind.modbusType())
				if conn.lost(err) {
					log.Printf("%s: cannot read %s registers %d..%d: %v", name, b.kind, b.start, b.start+b.size-1, err)
					if !reconnect(err) {
						return
					}
					break
				}
				if err != nil {
					log.Printf("%s: cannot read %s registers %d..%d: %v", name, b.kind, b.start, b.start+b.size-1, err)
					continue
				}
				read = true
				for j := range b.regs {
					r := &b.regs[j]
					v := r.decode(b, words)
					d.cur.Values[r.Name] = v
					if r.due(poll) {
						rows = append(rows, []any{reqStart, name, r.Name, v})
					}
				}
			}
			poll++

			if read {
				d.cur.Updated = reqStart
				d.publish()
				d.checkAlarms(c)
			}
			if len(rows) == 0 {
				continue
			}
			err := insertReadings(ctx, c.pool, rows)
			c.dbOK.Store(err == nil)
			if err != nil {
				log.Printf("%s: insert readings: %v", name, err)
			}
		}
	}
}
