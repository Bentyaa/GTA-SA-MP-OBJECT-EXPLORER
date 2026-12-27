-- Phase 9 (P9-6): Mapping Environment — camera bookmarks + autosave drafts.
-- Additive only: two new tables, existing scenes/objects untouched.
-- Scenes saved before P9-6 simply have no bookmark rows and no draft.
--
-- scene_bookmarks: named camera position + orbit target (GTA coords)
-- per scene. Deleting the scene cascades its bookmarks.
--
-- scene_drafts: ONE autosave draft per scene (draft_key 'scene:<id>')
-- plus one for never-saved work (draft_key 'unsaved', scene_id NULL).
-- A draft is deliberately separate from the scene rows: autosave never
-- overwrites the manual save. A manual scene_save deletes that
-- scene's draft in the same transaction, and deleting a scene
-- cascades its draft, so a stale draft cannot resurrect old work.
-- objects_json is the validated SceneObjectRow list as JSON.

CREATE TABLE IF NOT EXISTS scene_bookmarks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    scene_id   INTEGER NOT NULL REFERENCES scenes (id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    cam_x      REAL NOT NULL,
    cam_y      REAL NOT NULL,
    cam_z      REAL NOT NULL,
    target_x   REAL NOT NULL,
    target_y   REAL NOT NULL,
    target_z   REAL NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_scene_bookmarks_scene
    ON scene_bookmarks (scene_id, sort_order);

CREATE TABLE IF NOT EXISTS scene_drafts (
    draft_key       TEXT PRIMARY KEY,
    scene_id        INTEGER REFERENCES scenes (id) ON DELETE CASCADE,
    scene_name      TEXT NOT NULL DEFAULT '',
    base_updated_at TEXT NOT NULL DEFAULT '',
    objects_json    TEXT NOT NULL,
    object_count    INTEGER NOT NULL DEFAULT 0,
    updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
);
