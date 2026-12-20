-- +migrate Up

-- Time-weighted aggregates (time_weight, average, integral) for energy panels in Grafana.
-- Needs an image that ships the extension (timescale/timescaledb-ha).
CREATE EXTENSION IF NOT EXISTS timescaledb_toolkit;

-- +migrate Down
DROP EXTENSION IF EXISTS timescaledb_toolkit;
