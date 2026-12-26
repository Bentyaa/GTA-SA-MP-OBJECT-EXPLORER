-- Phase 5: IDE catalogue discovery snapshots.
-- Additive only: existing tables and data are preserved.

CREATE TABLE IF NOT EXISTS ide_discoveries (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    install_root  TEXT NOT NULL,
    gta_dat       TEXT NOT NULL,
    total_refs    INTEGER NOT NULL DEFAULT 0,
    found_refs    INTEGER NOT NULL DEFAULT 0,
    missing_refs  INTEGER NOT NULL DEFAULT 0,
    files_json    TEXT NOT NULL DEFAULT '[]',
    summary_json  TEXT NOT NULL DEFAULT '{}'
);
