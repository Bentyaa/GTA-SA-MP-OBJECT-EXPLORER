-- Phase 6 (P6-2): COL content index + asset relation provenance.
-- Additive only: existing tables and rows are preserved. The plan originally
-- named this 0007, but 0007 was taken by P6-1 (coverage_state), so the COL
-- index lands as 0008.
--
-- col_models is the header index of every model inside a grouped COL archive
-- entry (objs.col, barriers.col, ...): one row per COL model header, pointing
-- back at the IMG entry it came from and the IMG archive that holds it.
-- body_status is honest about what was checked. As written by P6-2 it was
-- "header-indexed" (header walked, body NOT decoded) or "unsupported: ..."
-- for COLL/COL4. Since P6-7 COLL bodies are parsed, and since P7-1a the
-- indexer validates every body: "ok" = body-valid, "malformed: ..." =
-- corrupt header/body (incl. the 6 known-corrupt peds.col COLL entries),
-- "unsupported: COL4" = header-only, and pre-P7-1a rows stay
-- "header-indexed" until a rescan/backfill rewrites them.
-- (Comment corrected in P10-13; SQL unchanged. The migration runner
-- skips applied versions by PRAGMA user_version and stores no checksum,
-- so this cannot affect existing databases.)
--
-- model_assets gains the resolution tier and provenance of each relation so
-- a link can be audited (name / id / name+id / conflict / unsupported /
-- not-in-index for COL; ide / basename / content tiers are recorded for TXD
-- at runtime, the frozen relation records the IDE tier it was built from).
-- Legacy rows keep resolution = '' until IDE re-import or an explicit
-- relink recomputes them; nothing is backfilled silently by the migration.

CREATE TABLE IF NOT EXISTS col_models (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    img_entry_id         INTEGER NOT NULL REFERENCES img_entries (id) ON DELETE CASCADE,
    source_id            INTEGER NOT NULL REFERENCES asset_sources (id) ON DELETE CASCADE,
    scan_id              INTEGER REFERENCES scan_runs (id) ON DELETE SET NULL,
    col_entry_name       TEXT NOT NULL,
    col_entry_name_lower TEXT NOT NULL,
    model_name           TEXT NOT NULL,
    model_name_lower     TEXT NOT NULL,
    header_model_id      INTEGER NOT NULL DEFAULT 0,
    magic                TEXT NOT NULL,
    body_status          TEXT NOT NULL,
    offset_in_entry      INTEGER NOT NULL,
    size_bytes           INTEGER NOT NULL,
    indexed_at           TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (img_entry_id, offset_in_entry)
);
CREATE INDEX IF NOT EXISTS idx_col_models_name ON col_models (model_name_lower);
CREATE INDEX IF NOT EXISTS idx_col_models_header_id ON col_models (header_model_id);
CREATE INDEX IF NOT EXISTS idx_col_models_entry ON col_models (img_entry_id);
CREATE INDEX IF NOT EXISTS idx_col_models_source ON col_models (source_id);

ALTER TABLE model_assets ADD COLUMN resolution TEXT NOT NULL DEFAULT '';
ALTER TABLE model_assets ADD COLUMN provenance TEXT NOT NULL DEFAULT '';
ALTER TABLE model_assets ADD COLUMN col_model_id INTEGER REFERENCES col_models (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_model_assets_col_model ON model_assets (col_model_id);
CREATE INDEX IF NOT EXISTS idx_model_assets_resolution ON model_assets (asset_kind, resolution);
