-- Phase 3: viewer metadata cache columns, favorites, pawn presets.
-- Additive only; existing tables and data are preserved.

ALTER TABLE conversion_cache ADD COLUMN bbox_min TEXT NOT NULL DEFAULT '';
ALTER TABLE conversion_cache ADD COLUMN bbox_max TEXT NOT NULL DEFAULT '';
ALTER TABLE conversion_cache ADD COLUMN dimensions TEXT NOT NULL DEFAULT '';
ALTER TABLE conversion_cache ADD COLUMN has_alpha INTEGER NOT NULL DEFAULT 0;
ALTER TABLE conversion_cache ADD COLUMN texture_names TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS favorites (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    model_id   INTEGER,
    entry_name TEXT NOT NULL DEFAULT '',
    label      TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (model_id, entry_name)
);

CREATE TABLE IF NOT EXISTS pawn_presets (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    model_id   INTEGER NOT NULL,
    x          REAL NOT NULL DEFAULT 0,
    y          REAL NOT NULL DEFAULT 0,
    z          REAL NOT NULL DEFAULT 0,
    rx         REAL NOT NULL DEFAULT 0,
    ry         REAL NOT NULL DEFAULT 0,
    rz         REAL NOT NULL DEFAULT 0,
    target     TEXT NOT NULL DEFAULT 'streamer',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS texture_thumb_cache (
    texture_key TEXT PRIMARY KEY,
    png_b64     TEXT NOT NULL,
    width       INTEGER NOT NULL,
    height      INTEGER NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
