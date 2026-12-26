-- Phase 2 schema: asset engine (IMG archive index, IDE metadata, relations, logs).
-- Additive only: the Phase 1 `objects` table and its data are untouched.

CREATE TABLE IF NOT EXISTS asset_sources (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    path          TEXT NOT NULL UNIQUE,
    kind          TEXT NOT NULL,
    label         TEXT NOT NULL DEFAULT '',
    first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_scan_at  TEXT
);

CREATE TABLE IF NOT EXISTS scan_runs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id       INTEGER NOT NULL REFERENCES asset_sources (id) ON DELETE CASCADE,
    kind            TEXT NOT NULL,
    status          TEXT NOT NULL,
    started_at      TEXT NOT NULL DEFAULT (datetime('now')),
    finished_at     TEXT,
    progress        REAL NOT NULL DEFAULT 0,
    entries_seen    INTEGER NOT NULL DEFAULT 0,
    entries_accepted INTEGER NOT NULL DEFAULT 0,
    entries_invalid INTEGER NOT NULL DEFAULT 0,
    entries_skipped INTEGER NOT NULL DEFAULT 0,
    bytes_total     INTEGER NOT NULL DEFAULT 0,
    duration_ms     INTEGER NOT NULL DEFAULT 0,
    error           TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_scan_runs_source ON scan_runs (source_id, started_at);

CREATE TABLE IF NOT EXISTS img_entries (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_id       INTEGER NOT NULL REFERENCES scan_runs (id) ON DELETE CASCADE,
    source_id     INTEGER NOT NULL REFERENCES asset_sources (id) ON DELETE CASCADE,
    index_no      INTEGER NOT NULL DEFAULT 0,
    name          TEXT NOT NULL,
    name_lower    TEXT NOT NULL,
    extension     TEXT NOT NULL DEFAULT '',
    offset_sector INTEGER NOT NULL,
    size_sector   INTEGER NOT NULL,
    offset_bytes  INTEGER NOT NULL,
    size_bytes    INTEGER NOT NULL,
    bounds_ok     INTEGER NOT NULL DEFAULT 0,
    is_duplicate  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_img_entries_scan ON img_entries (scan_id);
CREATE INDEX IF NOT EXISTS idx_img_entries_name ON img_entries (name_lower);
CREATE INDEX IF NOT EXISTS idx_img_entries_source ON img_entries (source_id, name_lower);

CREATE TABLE IF NOT EXISTS ide_models (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_id       INTEGER NOT NULL REFERENCES scan_runs (id) ON DELETE CASCADE,
    source_id     INTEGER NOT NULL REFERENCES asset_sources (id) ON DELETE CASCADE,
    file_name     TEXT NOT NULL DEFAULT '',
    section       TEXT NOT NULL,
    line_no       INTEGER NOT NULL,
    model_id      INTEGER NOT NULL,
    model_name    TEXT NOT NULL,
    txd_name      TEXT NOT NULL DEFAULT '',
    draw_distance REAL,
    flags         INTEGER,
    extra         TEXT NOT NULL DEFAULT '',
    is_duplicate  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ide_models_scan ON ide_models (scan_id);
CREATE INDEX IF NOT EXISTS idx_ide_models_model_id ON ide_models (model_id);
CREATE INDEX IF NOT EXISTS idx_ide_models_name ON ide_models (model_name);

CREATE TABLE IF NOT EXISTS model_assets (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    ide_model_id   INTEGER NOT NULL REFERENCES ide_models (id) ON DELETE CASCADE,
    asset_kind     TEXT NOT NULL,
    img_entry_id   INTEGER REFERENCES img_entries (id) ON DELETE SET NULL,
    img_entry_name TEXT NOT NULL DEFAULT '',
    resolved       INTEGER NOT NULL DEFAULT 0,
    UNIQUE (ide_model_id, asset_kind)
);
CREATE INDEX IF NOT EXISTS idx_model_assets_entry ON model_assets (img_entry_id);
CREATE INDEX IF NOT EXISTS idx_model_assets_kind ON model_assets (asset_kind, resolved);

CREATE TABLE IF NOT EXISTS import_logs (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_id    INTEGER REFERENCES scan_runs (id) ON DELETE CASCADE,
    level      TEXT NOT NULL,
    message    TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_import_logs_scan ON import_logs (scan_id, id);
