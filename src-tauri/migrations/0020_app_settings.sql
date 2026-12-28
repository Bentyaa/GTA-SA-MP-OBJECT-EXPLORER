-- Phase 10 P10-13 (Stage 9): generic app settings key/value store.
-- Additive only: one new table, existing tables and rows preserved.
-- First user: the user-chosen export folder (key 'export_folder');
-- absence of the row means the default Documents exports folder.

CREATE TABLE IF NOT EXISTS app_settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
