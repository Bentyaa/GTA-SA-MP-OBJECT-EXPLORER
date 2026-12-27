-- Phase 9 (P9-1): hierarchy safety lock per scene object.
-- Additive only: one new column on scene_objects. Existing rows load
-- unlocked (DEFAULT 0), so scenes saved before P9-1 open exactly as
-- before. A downgrade to a pre-P9-1 build ignores the column (it
-- reads/writes only the older columns); only a re-save from that old
-- build drops lock state, via the same replace-all save that already
-- applied to materials.
--
-- locked = 1: the editor refuses to select, transform, rename,
-- regroup, hide/show, material-edit, duplicate, or delete the object
-- until it is unlocked from the hierarchy. Export is unaffected.

ALTER TABLE scene_objects
    ADD COLUMN locked INTEGER NOT NULL DEFAULT 0
    CHECK (locked IN (0, 1));
