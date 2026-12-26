-- Phase 6 (P6-1): coverage staleness marker.
-- Additive only: existing tables and data are preserved.
-- model_assets.resolved is frozen at IDE import time; scanning or adding an
-- IMG archive afterwards makes coverage numbers stale until IDE files are
-- re-imported in the correct order (scan batch first, then IDE import).
-- This single-row table records that state explicitly instead of letting
-- old numbers pose as current ones.

CREATE TABLE IF NOT EXISTS coverage_state (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    stale      INTEGER NOT NULL DEFAULT 0,
    reason     TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO coverage_state (id, stale, reason) VALUES (1, 0, '');
