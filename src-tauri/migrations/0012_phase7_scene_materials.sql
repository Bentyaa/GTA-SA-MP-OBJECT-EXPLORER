-- Phase 7 (P7-2): material texture+color slots per scene object.
-- Additive only: existing tables and rows are preserved; scenes saved
-- before P7-2 simply have no rows here and load with no materials.
-- A downgrade to a pre-P7-2 build ignores this table (its scene save
-- deletes/reinserts scene_objects, which cascades these rows away only
-- if that old build re-saves the scene).
--
-- One row per (scene object, materialindex slot 0-15), mirroring the
-- SetObjectMaterial family: model_id is the texture-source model
-- (0 = alpha, -1 = color only, txd/texture names then unused),
-- color_argb is an unsigned 32-bit ARGB value stored in a signed
-- INTEGER (0 = keep existing color). Validation lives in scenes.rs;
-- the CHECKs below are a second line of defence, not the only one.
-- A separate table (not a JSON column) keeps slot uniqueness enforceable
-- by the database and lets scene duplicate copy materials with one
-- INSERT ... SELECT.

CREATE TABLE IF NOT EXISTS scene_object_materials (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    scene_object_id INTEGER NOT NULL REFERENCES scene_objects (id) ON DELETE CASCADE,
    slot            INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 15),
    model_id        INTEGER NOT NULL CHECK (model_id >= -1),
    txd_name        TEXT NOT NULL DEFAULT '',
    texture_name    TEXT NOT NULL DEFAULT '',
    color_argb      INTEGER NOT NULL DEFAULT 0 CHECK (color_argb BETWEEN 0 AND 4294967295),
    UNIQUE (scene_object_id, slot)
);
CREATE INDEX IF NOT EXISTS idx_scene_object_materials_object
    ON scene_object_materials (scene_object_id, slot);
