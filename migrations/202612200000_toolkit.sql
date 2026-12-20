-- +migrate Up
CREATE EXTENSION IF NOT EXISTS timescaledb_toolkit;

-- +migrate Down
DROP EXTENSION IF EXISTS timescaledb_toolkit;
