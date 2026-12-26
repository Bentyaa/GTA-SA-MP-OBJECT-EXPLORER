-- Phase 4: Mapping Studio scenes.
-- Additive only: existing tables and data are preserved.
-- Scenes store object references (entry_name / model_id) plus GTA-space
-- transforms. No GLB copies are embedded: geometry stays in the Phase 2/3 cache.

CREATE TABLE IF NOT EXISTS scenes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS scene_objects (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    scene_id      INTEGER NOT NULL REFERENCES scenes (id) ON DELETE CASCADE,
    instance_id   TEXT NOT NULL,
    instance_name TEXT NOT NULL DEFAULT '',
    entry_name    TEXT NOT NULL,
    model_id      INTEGER,
    model_name    TEXT NOT NULL DEFAULT '',
    x             REAL NOT NULL DEFAULT 0,
    y             REAL NOT NULL DEFAULT 0,
    z             REAL NOT NULL DEFAULT 0,
    rx            REAL NOT NULL DEFAULT 0,
    ry            REAL NOT NULL DEFAULT 0,
    rz            REAL NOT NULL DEFAULT 0,
    sx            REAL NOT NULL DEFAULT 1,
    sy            REAL NOT NULL DEFAULT 1,
    sz            REAL NOT NULL DEFAULT 1,
    visible       INTEGER NOT NULL DEFAULT 1,
    group_name    TEXT NOT NULL DEFAULT '',
    sort_order    INTEGER NOT NULL DEFAULT 0,
    UNIQUE (scene_id, instance_id)
);

CREATE INDEX IF NOT EXISTS idx_scene_objects_scene ON scene_objects (scene_id, sort_order);
