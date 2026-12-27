-- Phase 7 (P7-3): material-text slots.
-- Additive only: new columns on the P7-2 scene_object_materials table.
-- Existing rows become kind 'texture' with text defaults they never
-- use; scenes saved before P7-3 load exactly as before. A downgrade to
-- a pre-P7-3 build ignores the new columns (it reads/writes only the
-- texture columns); only a re-save from that old build drops text
-- slots, via the same cascade that already applied to materials.
-- Slot uniqueness across both kinds stays enforced by the existing
-- UNIQUE (scene_object_id, slot).
--
-- Text fields mirror SetObjectMaterialText (audit §5.1): text max 2048
-- (length() counts characters; the UTF-8 byte limit is enforced in
-- scenes.rs / material.ts), material_size is an OBJECT_MATERIAL_SIZE_*
-- value, font_size 0-255, bold 0/1, font/back colors unsigned ARGB in
-- signed INTEGERs, text_alignment 0 left / 1 center / 2 right.
-- Defaults are the documented signature defaults. Validation lives in
-- scenes.rs; the CHECKs are a second line of defence.

ALTER TABLE scene_object_materials
    ADD COLUMN kind TEXT NOT NULL DEFAULT 'texture'
    CHECK (kind IN ('texture', 'text'));
ALTER TABLE scene_object_materials
    ADD COLUMN text TEXT NOT NULL DEFAULT ''
    CHECK (length(text) <= 2048);
ALTER TABLE scene_object_materials
    ADD COLUMN material_size INTEGER NOT NULL DEFAULT 90
    CHECK (material_size IN (10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140));
ALTER TABLE scene_object_materials
    ADD COLUMN font_face TEXT NOT NULL DEFAULT 'Arial';
ALTER TABLE scene_object_materials
    ADD COLUMN font_size INTEGER NOT NULL DEFAULT 24
    CHECK (font_size BETWEEN 0 AND 255);
ALTER TABLE scene_object_materials
    ADD COLUMN bold INTEGER NOT NULL DEFAULT 1
    CHECK (bold IN (0, 1));
ALTER TABLE scene_object_materials
    ADD COLUMN font_color_argb INTEGER NOT NULL DEFAULT 4294967295
    CHECK (font_color_argb BETWEEN 0 AND 4294967295);
ALTER TABLE scene_object_materials
    ADD COLUMN back_color_argb INTEGER NOT NULL DEFAULT 0
    CHECK (back_color_argb BETWEEN 0 AND 4294967295);
ALTER TABLE scene_object_materials
    ADD COLUMN text_alignment INTEGER NOT NULL DEFAULT 0
    CHECK (text_alignment BETWEEN 0 AND 2);
