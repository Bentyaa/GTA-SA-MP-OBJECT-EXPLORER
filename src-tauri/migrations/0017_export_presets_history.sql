-- Export presets + history (Phase 10 P10-4 Stage 3).
-- Additive only: three new tables; existing scenes/objects/bookmarks/
-- drafts/remove-buildings untouched. Scenes saved before this feature
-- simply have no preset row (load as None) and no history rows.
--
-- scene_export_presets: last export-dialog settings per scene, as one
-- JSON document (typed/validated in Rust scenes.rs ExportPresetRow).
-- Deleting the scene cascades its preset; duplicating a scene copies
-- the preset.
--
-- export_global_preset: singleton row (id = 1) with the last export
-- settings overall, used as the fallback for scenes without a preset
-- (and for never-saved work).
--
-- scene_export_history: one row per completed export of a scene.
-- Deleting the scene cascades its history; duplicating a scene does
-- NOT copy history (the copy has not been exported yet). Rust prunes
-- to the 50 newest rows per scene on every record.

CREATE TABLE IF NOT EXISTS scene_export_presets (
    scene_id      INTEGER PRIMARY KEY REFERENCES scenes (id) ON DELETE CASCADE,
    settings_json TEXT NOT NULL,
    updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
);

CREATE TABLE IF NOT EXISTS export_global_preset (
    id            INTEGER PRIMARY KEY CHECK (id = 1),
    settings_json TEXT NOT NULL,
    updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
);

CREATE TABLE IF NOT EXISTS scene_export_history (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    scene_id     INTEGER NOT NULL REFERENCES scenes (id) ON DELETE CASCADE,
    exported_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
    target       TEXT NOT NULL,
    object_count INTEGER NOT NULL,
    file_name    TEXT NOT NULL,
    path         TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scene_export_history_scene
    ON scene_export_history (scene_id, id DESC);
