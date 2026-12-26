-- Phase 1 schema. Intentionally empty of seed data: the objects table starts
-- with zero rows and is populated only by a future, user-driven import step.

CREATE TABLE IF NOT EXISTS objects (
    model_id    INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    category    TEXT NOT NULL DEFAULT '',
    definition  TEXT NOT NULL DEFAULT '',
    source      TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_objects_name     ON objects (name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_objects_category ON objects (category);
CREATE INDEX IF NOT EXISTS idx_objects_definition ON objects (definition COLLATE NOCASE);
