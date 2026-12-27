-- Phase 7 (P7-1c): coverage staleness per IDE category.
-- Additive only: existing tables and rows are preserved; a downgrade to a
-- Phase 6 build simply ignores this table and keeps reading the global
-- coverage_state row, which the new code keeps in sync (stale = any
-- category stale).
--
-- Before P7-1c one global marker was cleared by any batch that re-imported
-- at least one IDE file, so a subset batch (e.g. map only, samp excluded)
-- silently cleared staleness for categories whose frozen model_assets
-- relations were never recomputed. Now each category carries its own
-- marker plus stale_after_run_id: the scan_runs watermark at marking time.
-- A category is cleared only when every IDE source that currently holds
-- definitions in that category has a completed IDE import run with a
-- higher id (i.e. really re-imported after the archive set changed), or
-- when the category holds no definitions at all.
--
-- Seeding: a pre-existing global stale marker does not record which
-- categories were affected, so conservatively every known category is
-- seeded stale with the global reason and the current run watermark;
-- categories without definitions or fully re-imported afterwards are
-- cleared by the next batch/import refresh. Nothing is cleared silently
-- by this migration itself.

CREATE TABLE IF NOT EXISTS coverage_stale_categories (
    category           TEXT PRIMARY KEY,
    stale              INTEGER NOT NULL DEFAULT 0,
    reason             TEXT NOT NULL DEFAULT '',
    stale_after_run_id INTEGER NOT NULL DEFAULT 0,
    updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO coverage_stale_categories
    (category, stale, reason, stale_after_run_id)
SELECT c.category,
       COALESCE((SELECT stale FROM coverage_state WHERE id = 1), 0),
       CASE WHEN COALESCE((SELECT stale FROM coverage_state WHERE id = 1), 0) != 0
            THEN 'stale global pra-P7-1c (kategori terdampak tidak tercatat): '
                 || COALESCE((SELECT reason FROM coverage_state WHERE id = 1), '')
            ELSE '' END,
       COALESCE((SELECT MAX(id) FROM scan_runs), 0)
FROM (
    SELECT 'map' AS category
    UNION ALL SELECT 'core'
    UNION ALL SELECT 'gameplay'
    UNION ALL SELECT 'samp'
    UNION ALL SELECT 'unreferenced'
    UNION ALL SELECT 'unknown'
) c;
