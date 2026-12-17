-- +migrate Up
CREATE TABLE events (
    id         BIGSERIAL   PRIMARY KEY,
    device     TEXT        NOT NULL,
    kind       TEXT        NOT NULL, -- alarm, info, setting, command
    source     TEXT        NOT NULL, -- collector, register name, panel
    message    TEXT        NOT NULL,
    code       TEXT,                 -- alarm identity, e.g. conn or bit:2; NULL for other kinds
    raised_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    cleared_at TIMESTAMPTZ,          -- alarm went away
    acked_at   TIMESTAMPTZ           -- alarm acknowledged by the operator
);

CREATE INDEX events_device_raised_idx ON events (device, raised_at DESC);

-- At most one active occurrence of each alarm per device.
CREATE UNIQUE INDEX events_active_alarm_idx ON events (device, code)
    WHERE cleared_at IS NULL AND code IS NOT NULL;

CREATE TABLE device_info (
    device      TEXT PRIMARY KEY,
    description TEXT NOT NULL DEFAULT ''
);

-- +migrate Down
DROP TABLE device_info;
DROP TABLE events;
