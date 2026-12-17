package main

import (
	"context"
	"embed"
	"log"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	migrate "github.com/rubenv/sql-migrate"
)

//go:embed migrations/*.sql
var migrationsFS embed.FS

const (
	dbMinConns = 2
	dbMaxConns = 10
)

// runMigrations applies pending migrations from migrations/ (embedded in the binary).
// sql-migrate needs *sql.DB, so it gets a database/sql wrapper over the same pool.
func runMigrations(pool *pgxpool.Pool) error {
	db := stdlib.OpenDBFromPool(pool)
	defer db.Close()

	src := &migrate.EmbedFileSystemMigrationSource{
		FileSystem: migrationsFS,
		Root:       "migrations",
	}
	n, err := migrate.Exec(db, "postgres", src, migrate.Up)
	if err != nil {
		return err
	}
	log.Printf("applied %d migration(s)", n)
	return nil
}

// insertReadings stores one poll as rows of (time, device, register, value).
// rows are []any{time, device, register, value}.
func insertReadings(ctx context.Context, pool *pgxpool.Pool, rows [][]any) error {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	_, err := pool.CopyFrom(ctx,
		pgx.Identifier{"register_readings"},
		[]string{"time", "device", "register", "value"},
		pgx.CopyFromRows(rows),
	)
	return err
}

// syncMetadata stores register metadata and device names from the config, so
// Grafana can show descriptions and units and list the devices.
func syncMetadata(ctx context.Context, pool *pgxpool.Pool, cfg *Config) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `DELETE FROM register_info`); err != nil {
		return err
	}
	for i, r := range cfg.Registers {
		if _, err := tx.Exec(ctx, `INSERT INTO register_info
			(name, kind, type, unit, description, group_name, label, position)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
			r.Name, r.Kind, r.Type, r.Unit, r.Description, r.Group, r.Label, i); err != nil {
			return err
		}
	}
	for _, d := range cfg.Devices {
		if _, err := tx.Exec(ctx, `INSERT INTO device_info (device) VALUES ($1) ON CONFLICT DO NOTHING`, d.Name); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func main() {
	cfg, err := loadConfig()
	if err != nil {
		log.Fatalf("load config: %v", err)
	}
	log.Printf("config: %d device(s), polling interval=%s, %d registers",
		len(cfg.Devices), cfg.PollInterval(), len(cfg.Registers))
	for _, d := range cfg.Devices {
		log.Printf("device %s at %s (unit %d)", d.Name, d.Address(), d.UnitID)
	}

	blocks := planBlocks(cfg.Registers)
	for _, b := range blocks {
		log.Printf("read block: %s registers %d..%d (%d registers)", b.kind, b.start, b.start+b.size-1, len(b.regs))
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	poolCfg, err := pgxpool.ParseConfig(cfg.DBURL)
	if err != nil {
		log.Fatalf("parse db config: %v", err)
	}
	poolCfg.MinConns = dbMinConns
	poolCfg.MaxConns = dbMaxConns

	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		log.Fatalf("create db pool: %v", err)
	}
	defer pool.Close()

	pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	err = pool.Ping(pingCtx)
	cancel()
	if err != nil {
		log.Fatalf("ping timescaledb: %v", err)
	}
	log.Printf("connected to TimescaleDB (min %d, max %d conns)", dbMinConns, dbMaxConns)

	if err = runMigrations(pool); err != nil {
		log.Fatalf("run migrations: %v", err)
	}
	if err = syncMetadata(ctx, pool, cfg); err != nil {
		log.Fatalf("store register metadata: %v", err)
	}

	c := &collector{
		pool:     pool,
		events:   &events{pool: pool},
		blocks:   blocks,
		holding:  holdingBlocks(blocks),
		interval: cfg.PollInterval(),
		hmi:      &cfg.HMI,
	}
	c.dbOK.Store(true)

	devices := make([]*device, len(cfg.Devices))
	for i, dc := range cfg.Devices {
		devices[i] = newDevice(dc)
	}

	srv, panelURL, err := startServer(cfg, c, devices)
	if err != nil {
		log.Fatalf("http server: %v", err)
	}
	defer func() {
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
	}()
	log.Printf("HMI panel at %s", panelURL)
	if err := openBrowser(panelURL); err != nil {
		log.Printf("cannot open browser: %v", err)
	}

	var wg sync.WaitGroup
	for _, d := range devices {
		wg.Go(func() { d.run(ctx, c) })
	}
	<-ctx.Done()
	log.Println("shutting down")
	wg.Wait()
}
