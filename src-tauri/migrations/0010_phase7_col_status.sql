-- Phase 7 (P7-1a): per-entry COL index status.
-- Additive only: existing tables and rows are preserved; a downgrade to a
-- Phase 6 build simply ignores this table.
--
-- col_models.body_status now carries the validated state per model
-- ("ok" = body-valid, "malformed: ..." = corrupt header/body,
-- "unsupported: COL4" = header-only). Rows written before P7-1a keep
-- "header-indexed" (header-only, body never validated) until a rescan or
-- backfill rewrites them; nothing is backfilled silently by this
-- migration, and only body-valid models count as resolved.
--
-- col_entry_status records the indexing attempt for every .col IMG entry,
-- including entries that produced zero col_models rows (empty payload,
-- zero padding, unknown magic, unreadable, over the unified 64 MiB
-- limit). Without it an exact sibling <model>.col that is empty/corrupt
-- was indistinguishable from one that was simply never indexed, and both
-- counted as resolved. status is one of:
--   ok         every indexed model body-valid, walk complete
--   partial    models indexed, but some malformed/header-only or the
--              walk warned (resync/truncated tail); detail says which
--   malformed  no usable model (empty/zero/unknown/over-limit payload)
--   unreadable payload could not be read at scan time; detail has why
-- detail carries the walk warnings / failure reason verbatim.

CREATE TABLE IF NOT EXISTS col_entry_status (
    img_entry_id       INTEGER PRIMARY KEY REFERENCES img_entries (id) ON DELETE CASCADE,
    source_id          INTEGER NOT NULL REFERENCES asset_sources (id) ON DELETE CASCADE,
    scan_id            INTEGER REFERENCES scan_runs (id) ON DELETE SET NULL,
    col_entry_name     TEXT NOT NULL,
    status             TEXT NOT NULL,
    detail             TEXT NOT NULL DEFAULT '',
    models_indexed     INTEGER NOT NULL DEFAULT 0,
    body_valid_models  INTEGER NOT NULL DEFAULT 0,
    header_only_models INTEGER NOT NULL DEFAULT 0,
    malformed_models   INTEGER NOT NULL DEFAULT 0,
    indexed_at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_col_entry_status_source ON col_entry_status (source_id);
CREATE INDEX IF NOT EXISTS idx_col_entry_status_status ON col_entry_status (status);
