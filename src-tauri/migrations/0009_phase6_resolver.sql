-- Phase 6 (P6-3): Model ID resolver provenance.
-- Additive only: existing tables and rows are preserved.
--
-- ide_models gains the discovery category and gta.dat discovery order that
-- were known when the file was imported, so the resolver precedence
-- (category, completeness, discovery order, file+line) can be audited even
-- when no discovery snapshot is present. Legacy rows keep category = ''
-- and discovery_order = NULL ("unknown"); the resolver then falls back to
-- the latest discovery snapshot and finally to a recorded path heuristic.
-- Nothing is backfilled silently by the migration and no duplicate
-- definition is deleted or merged.

ALTER TABLE ide_models ADD COLUMN category TEXT NOT NULL DEFAULT '';
ALTER TABLE ide_models ADD COLUMN discovery_order INTEGER;
CREATE INDEX IF NOT EXISTS idx_ide_models_category ON ide_models (category);
