-- +migrate Up

-- Register metadata from config.yaml, refreshed by the collector at startup.
CREATE TABLE register_info (
    name        TEXT    PRIMARY KEY,
    kind        TEXT    NOT NULL, -- input or holding
    type        TEXT    NOT NULL, -- float32 or uint32
    unit        TEXT    NOT NULL DEFAULT '',
    description TEXT    NOT NULL DEFAULT '',
    group_name  TEXT    NOT NULL DEFAULT '',
    label       TEXT    NOT NULL DEFAULT '',
    position    INTEGER NOT NULL  -- order in config.yaml
);

-- One row per poll and device, one column per register (names in lower case, so
-- formulas can be written as rPLV / rPHV without quotes). Registers polled less
-- often than every poll are NULL in the other rows.
-- When registers are added to config.yaml, add them here too (new migration).
CREATE VIEW readings_wide AS
SELECT time, device,
    max(value) FILTER (WHERE register = 'rUHV')          AS ruhv,
    max(value) FILTER (WHERE register = 'rULV')          AS rulv,
    max(value) FILTER (WHERE register = 'rIHV')          AS rihv,
    max(value) FILTER (WHERE register = 'rILV')          AS rilv,
    max(value) FILTER (WHERE register = 'rPHV')          AS rphv,
    max(value) FILTER (WHERE register = 'rPLV')          AS rplv,
    max(value) FILTER (WHERE register = 'rTempMax')      AS rtempmax,
    max(value) FILTER (WHERE register = 'rTmos1')        AS rtmos1,
    max(value) FILTER (WHERE register = 'rTmos2')        AS rtmos2,
    max(value) FILTER (WHERE register = 'rTmos3')        AS rtmos3,
    max(value) FILTER (WHERE register = 'rTmos4')        AS rtmos4,
    max(value) FILTER (WHERE register = 'rTter1')        AS rtter1,
    max(value) FILTER (WHERE register = 'rTter2')        AS rtter2,
    max(value) FILTER (WHERE register = 'rTter3')        AS rtter3,
    max(value) FILTER (WHERE register = 'rTter4')        AS rtter4,
    max(value) FILTER (WHERE register = 'rPIe')          AS rpie,
    max(value) FILTER (WHERE register = 'rSPS')          AS rsps,
    max(value) FILTER (WHERE register = 'rDPS')          AS rdps,
    max(value) FILTER (WHERE register = 'uStatus')       AS ustatus,
    max(value) FILTER (WHERE register = 'uAlarms')       AS ualarms,
    max(value) FILTER (WHERE register = 'uVersion')      AS uversion,
    max(value) FILTER (WHERE register = 'rUHVmax')       AS ruhvmax,
    max(value) FILTER (WHERE register = 'rULVmax')       AS rulvmax,
    max(value) FILTER (WHERE register = 'rUHVmin')       AS ruhvmin,
    max(value) FILTER (WHERE register = 'rULVmin')       AS rulvmin,
    max(value) FILTER (WHERE register = 'rIHVmax')       AS rihvmax,
    max(value) FILTER (WHERE register = 'rILVmax')       AS rilvmax,
    max(value) FILTER (WHERE register = 'rSPSman')       AS rspsman,
    max(value) FILTER (WHERE register = 'rDPSman')       AS rdpsman,
    max(value) FILTER (WHERE register = 'rEref')         AS reref,
    max(value) FILTER (WHERE register = 'rKp_U')         AS rkp_u,
    max(value) FILTER (WHERE register = 'rki_U')         AS rki_u,
    max(value) FILTER (WHERE register = 'rKp_I')         AS rkp_i,
    max(value) FILTER (WHERE register = 'rki_I')         AS rki_i,
    max(value) FILTER (WHERE register = 'rUHVstart')     AS ruhvstart,
    max(value) FILTER (WHERE register = 'rULVstart')     AS rulvstart,
    max(value) FILTER (WHERE register = 'uState')        AS ustate,
    max(value) FILTER (WHERE register = 'uReg_side')     AS ureg_side,
    max(value) FILTER (WHERE register = 'uConvertOnOff') AS uconvertonoff,
    max(value) FILTER (WHERE register = 'uConvertSleep') AS uconvertsleep,
    max(value) FILTER (WHERE register = 'uID')           AS uid,
    max(value) FILTER (WHERE register = 'uMaster')       AS umaster
FROM register_readings
GROUP BY time, device;

-- Read-only login for Grafana: dashboard variables (e.g. the formula box) end up
-- in SQL, so Grafana must not be able to change data.
-- +migrate StatementBegin
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'grafana') THEN
        CREATE ROLE grafana LOGIN PASSWORD 'grafana';
    END IF;
END
$$;
-- +migrate StatementEnd
GRANT USAGE ON SCHEMA public TO grafana;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO grafana;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO grafana;

-- +migrate Down
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT ON TABLES FROM grafana;
REVOKE SELECT ON ALL TABLES IN SCHEMA public FROM grafana;
REVOKE USAGE ON SCHEMA public FROM grafana;
DROP ROLE grafana;
DROP VIEW readings_wide;
DROP TABLE register_info;
