-- Group templates/prefabs (Phase 10 P10-11 Stage 7).
-- Additive only: one new global table, existing scenes/objects/drafts
-- untouched. Templates persist across scenes and sessions.
--
-- payload_json is EXACTLY the P10-2 clipboard payload
-- (gtoe-object-clipboard v1: properties, deep-copied materials,
-- relative transforms, nested group paths) — there is no second
-- template format. Rust validates the shape on save and on load;
-- the frontend re-validates with parseClipboardPayload before insert.
-- Name is unique case-insensitively; saving a duplicate name is
-- rejected honestly, never a silent overwrite.

CREATE TABLE IF NOT EXISTS group_templates (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    name         TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    object_count INTEGER NOT NULL,
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
    updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_group_templates_name_nocase
    ON group_templates (name COLLATE NOCASE);
