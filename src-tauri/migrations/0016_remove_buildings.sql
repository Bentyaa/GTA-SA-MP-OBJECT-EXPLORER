-- RemoveBuilding support: scene-level RemoveBuildingForPlayer data.
-- Additive only: one new table plus one defaulted draft column;
-- existing scenes/objects/bookmarks/drafts untouched. Scenes saved
-- before this feature simply have no remove-building rows, and old
-- drafts read back with an empty list.
--
-- scene_remove_buildings: model + centre + radius per scene, in
-- import order. Deleting the scene cascades its entries; duplicating
-- a scene copies them. The native is per-player, so entries are
-- scene data of their own, never scene objects.
--
-- scene_drafts.remove_buildings_json: the draft's entries as JSON,
-- same separation rule as objects_json (autosave never overwrites
-- the manual save).

CREATE TABLE IF NOT EXISTS scene_remove_buildings (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    scene_id   INTEGER NOT NULL REFERENCES scenes (id) ON DELETE CASCADE,
    model_id   INTEGER NOT NULL,
    x          REAL NOT NULL,
    y          REAL NOT NULL,
    z          REAL NOT NULL,
    radius     REAL NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_scene_remove_buildings_scene
    ON scene_remove_buildings (scene_id, sort_order);

ALTER TABLE scene_drafts
    ADD COLUMN remove_buildings_json TEXT NOT NULL DEFAULT '[]';
