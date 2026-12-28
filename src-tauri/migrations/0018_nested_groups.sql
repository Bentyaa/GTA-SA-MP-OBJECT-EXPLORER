-- Nested groups (Phase 10 P10-10 Stage 6).
-- Additive only: one new table; scenes/objects/bookmarks/drafts/
-- remove-buildings/presets untouched. An item's group path stays in
-- the existing scene_objects.group_name column (segments joined by
-- the unit-separator character U+001F; a pre-P10-10 flat name has no
-- separator and is exactly one top-level group). This table
-- materializes the group tree per scene: every node implied by the
-- objects' paths, ancestors included. It is rebuilt from the objects
-- on every manual save (scenes.rs) and copied on scene duplicate;
-- deleting the scene cascades it.
--
-- The INSERT below maps every existing flat group to a top-level row,
-- so old scenes keep identical groups after the upgrade.

CREATE TABLE IF NOT EXISTS scene_groups (
    scene_id    INTEGER NOT NULL REFERENCES scenes (id) ON DELETE CASCADE,
    path        TEXT NOT NULL,
    name        TEXT NOT NULL,
    parent_path TEXT NOT NULL DEFAULT '',
    depth       INTEGER NOT NULL DEFAULT 1 CHECK (depth >= 1),
    PRIMARY KEY (scene_id, path)
);

INSERT OR IGNORE INTO scene_groups (scene_id, path, name, parent_path, depth)
SELECT DISTINCT scene_id, group_name, group_name, '', 1
FROM scene_objects
WHERE group_name <> '';
