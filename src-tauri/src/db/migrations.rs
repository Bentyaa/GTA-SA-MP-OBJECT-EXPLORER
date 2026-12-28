use rusqlite::Connection;

use crate::error::AppResult;

pub struct Migration {
    pub version: i64,
    pub sql: &'static str,
}

/// Ordered, forward-only migrations. Each entry is idempotent at the runner
/// level because it is skipped once `PRAGMA user_version` has reached it.
pub const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        sql: include_str!("../../migrations/0001_init.sql"),
    },
    Migration {
        version: 2,
        sql: include_str!("../../migrations/0002_assets.sql"),
    },
    Migration {
        version: 3,
        sql: include_str!("../../migrations/0003_conversion_cache.sql"),
    },
    Migration {
        version: 4,
        sql: include_str!("../../migrations/0004_phase3.sql"),
    },
    Migration {
        version: 5,
        sql: include_str!("../../migrations/0005_phase4.sql"),
    },
    Migration {
        version: 6,
        sql: include_str!("../../migrations/0006_phase5.sql"),
    },
    Migration {
        version: 7,
        sql: include_str!("../../migrations/0007_phase6.sql"),
    },
    Migration {
        version: 8,
        sql: include_str!("../../migrations/0008_phase6_col_index.sql"),
    },
    Migration {
        version: 9,
        sql: include_str!("../../migrations/0009_phase6_resolver.sql"),
    },
    Migration {
        version: 10,
        sql: include_str!("../../migrations/0010_phase7_col_status.sql"),
    },
    Migration {
        version: 11,
        sql: include_str!("../../migrations/0011_phase7_coverage_stale_categories.sql"),
    },
    Migration {
        version: 12,
        sql: include_str!("../../migrations/0012_phase7_scene_materials.sql"),
    },
    Migration {
        version: 13,
        sql: include_str!("../../migrations/0013_phase7_scene_material_text.sql"),
    },
    Migration {
        version: 14,
        sql: include_str!("../../migrations/0014_phase9_scene_object_locked.sql"),
    },
    Migration {
        version: 15,
        sql: include_str!("../../migrations/0015_phase9_bookmarks_drafts.sql"),
    },
    Migration {
        version: 16,
        sql: include_str!("../../migrations/0016_remove_buildings.sql"),
    },
    Migration {
        version: 17,
        sql: include_str!("../../migrations/0017_export_presets_history.sql"),
    },
    Migration {
        version: 18,
        sql: include_str!("../../migrations/0018_nested_groups.sql"),
    },
    Migration {
        version: 19,
        sql: include_str!("../../migrations/0019_group_templates.sql"),
    },
    Migration {
        version: 20,
        sql: include_str!("../../migrations/0020_app_settings.sql"),
    },
];

pub const LATEST_VERSION: i64 = 20;

fn current_version(conn: &Connection) -> AppResult<i64> {
    Ok(conn.query_row("PRAGMA user_version", [], |row| row.get(0))?)
}

/// Applies every migration newer than the stored `user_version`.
/// Returns the resulting schema version.
pub fn apply(conn: &mut Connection) -> AppResult<i64> {
    let mut applied = current_version(conn)?;

    for migration in MIGRATIONS {
        if migration.version <= applied {
            continue;
        }

        let tx = conn.transaction()?;
        tx.execute_batch(migration.sql)?;
        tx.pragma_update(None, "user_version", migration.version)?;
        tx.commit()?;
        applied = migration.version;
    }

    Ok(applied)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runner_is_idempotent_and_leaves_table_empty() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");

        let first = apply(&mut conn).expect("first migration run");
        assert_eq!(first, LATEST_VERSION);

        let second = apply(&mut conn).expect("second migration run");
        assert_eq!(second, LATEST_VERSION);

        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM objects", [], |row| row.get(0))
            .expect("count objects");
        assert_eq!(count, 0, "migrations must not seed any object rows");

        let indexes: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_objects_%'",
                [],
                |row| row.get(0),
            )
            .expect("count indexes");
        assert_eq!(indexes, 3);
    }

    #[test]
    fn migration_0009_to_0010_keeps_existing_data() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        for m in &MIGRATIONS[..9] {
            conn.execute_batch(m.sql).expect("apply old");
            conn.pragma_update(None, "user_version", m.version)
                .expect("set version");
        }
        conn.execute(
            "INSERT INTO asset_sources (id, path, kind, label) VALUES (1, 'C:/gta3.img', 'img', 'gta3.img')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO scan_runs (id, source_id, kind, status) VALUES (1, 1, 'img', 'completed')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO img_entries (id, scan_id, source_id, name, name_lower, extension,
                                      offset_sector, size_sector, offset_bytes, size_bytes, bounds_ok)
             VALUES (1, 1, 1, 'objs.col', 'objs.col', 'col', 1, 1, 2048, 2048, 1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO col_models (img_entry_id, source_id, scan_id, col_entry_name,
                                     col_entry_name_lower, model_name, model_name_lower,
                                     header_model_id, magic, body_status, offset_in_entry, size_bytes)
             VALUES (1, 1, 1, 'objs.col', 'objs.col', 'house', 'house', 100, 'COL3',
                     'header-indexed', 0, 120)",
            [],
        )
        .unwrap();

        let version = apply(&mut conn).expect("upgrade to latest");
        assert_eq!(version, LATEST_VERSION);
        // Legacy header-indexed row is preserved as-is (header-only until
        // backfill; the migration backfills nothing silently) and the new
        // entry-status table starts empty.
        let status: String = conn
            .query_row("SELECT body_status FROM col_models WHERE model_name = 'house'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(status, "header-indexed");
        let entry_status_rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM col_entry_status", [], |r| r.get(0))
            .unwrap();
        assert_eq!(entry_status_rows, 0);
        // Idempotent at the runner level.
        assert_eq!(apply(&mut conn).expect("re-apply"), LATEST_VERSION);
    }

    #[test]
    fn migration_0010_to_0011_seeds_per_category_stale_from_global() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        for m in &MIGRATIONS[..10] {
            conn.execute_batch(m.sql).expect("apply old");
            conn.pragma_update(None, "user_version", m.version)
                .expect("set version");
        }
        // Legacy global stale marker + one run (the watermark source).
        conn.execute(
            "UPDATE coverage_state SET stale = 1, reason = 'scan lama' WHERE id = 1",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO asset_sources (id, path, kind, label) VALUES (1, 'C:/gta3.img', 'img', 'gta3.img')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO scan_runs (id, source_id, kind, status) VALUES (7, 1, 'img', 'completed')",
            [],
        )
        .unwrap();

        assert_eq!(apply(&mut conn).expect("upgrade to latest"), LATEST_VERSION);
        // Every known category seeded stale (affected set was not recorded),
        // reason names the legacy origin, watermark = max run id. The
        // migration clears nothing silently.
        let rows: Vec<(String, i64, String, i64)> = {
            let mut stmt = conn
                .prepare(
                    "SELECT category, stale, reason, stale_after_run_id
                     FROM coverage_stale_categories ORDER BY category",
                )
                .unwrap();
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap()
        };
        assert_eq!(rows.len(), 6, "{rows:?}");
        assert!(rows.iter().all(|(_, stale, reason, wm)| {
            *stale == 1 && reason.contains("pra-P7-1c") && reason.contains("scan lama") && *wm == 7
        }), "{rows:?}");
        // Global row untouched for downgrade compatibility.
        let global: i64 = conn
            .query_row("SELECT stale FROM coverage_state WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(global, 1);
        assert_eq!(apply(&mut conn).expect("re-apply"), LATEST_VERSION);
    }

    #[test]
    fn migration_0011_to_0012_keeps_scenes_and_adds_materials_table() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        for m in &MIGRATIONS[..11] {
            conn.execute_batch(m.sql).expect("apply old");
            conn.pragma_update(None, "user_version", m.version)
                .expect("set version");
        }
        // A scene saved before P7-2: no material rows can exist yet.
        conn.execute("INSERT INTO scenes (id, name) VALUES (1, 'Lama')", [])
            .unwrap();
        conn.execute(
            "INSERT INTO scene_objects (id, scene_id, instance_id, entry_name, model_id)
             VALUES (1, 1, 'inst-1', 'flowera.dff', 325)",
            [],
        )
        .unwrap();

        assert_eq!(apply(&mut conn).expect("upgrade to latest"), LATEST_VERSION);
        let objects: i64 = conn
            .query_row("SELECT COUNT(*) FROM scene_objects", [], |r| r.get(0))
            .unwrap();
        assert_eq!(objects, 1, "pre-P7-2 scene objects are preserved");
        let materials: i64 = conn
            .query_row("SELECT COUNT(*) FROM scene_object_materials", [], |r| r.get(0))
            .unwrap();
        assert_eq!(materials, 0, "migration backfills no materials silently");
        assert_eq!(apply(&mut conn).expect("re-apply"), LATEST_VERSION);
    }

    #[test]
    fn migration_0012_to_0013_keeps_texture_materials_as_texture_kind() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        for m in &MIGRATIONS[..12] {
            conn.execute_batch(m.sql).expect("apply old");
            conn.pragma_update(None, "user_version", m.version)
                .expect("set version");
        }
        // A P7-2 scene with a texture material row.
        conn.execute("INSERT INTO scenes (id, name) VALUES (1, 'Material')", [])
            .unwrap();
        conn.execute(
            "INSERT INTO scene_objects (id, scene_id, instance_id, entry_name, model_id)
             VALUES (1, 1, 'inst-1', 'flowera.dff', 325)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO scene_object_materials
                (scene_object_id, slot, model_id, txd_name, texture_name, color_argb)
             VALUES (1, 2, 19379, 'mattextures', 'wallbrick', 4279309363)",
            [],
        )
        .unwrap();

        assert_eq!(apply(&mut conn).expect("upgrade to latest"), LATEST_VERSION);
        let (kind, txd, text, size, font, font_size, bold, font_color, back, align): (
            String, String, String, i64, String, i64, i64, i64, i64, i64,
        ) = conn
            .query_row(
                "SELECT kind, txd_name, text, material_size, font_face, font_size,
                        bold, font_color_argb, back_color_argb, text_alignment
                 FROM scene_object_materials WHERE scene_object_id = 1 AND slot = 2",
                [],
                |r| {
                    Ok((
                        r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?,
                        r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(kind, "texture", "pre-P7-3 rows stay texture slots");
        assert_eq!(txd, "mattextures", "texture data preserved");
        assert_eq!(
            (text.as_str(), size, font.as_str(), font_size, bold, font_color, back, align),
            ("", 90, "Arial", 24, 1, 4_294_967_295, 0, 0),
            "text columns take documented defaults, no backfill of content"
        );
        assert_eq!(apply(&mut conn).expect("re-apply"), LATEST_VERSION);
    }

    #[test]
    fn migration_0013_to_0014_locked_defaults_unlocked_and_keeps_objects() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        for m in &MIGRATIONS[..13] {
            conn.execute_batch(m.sql).expect("apply old");
            conn.pragma_update(None, "user_version", m.version)
                .expect("set version");
        }
        // A scene saved before P9-1: no locked column exists yet.
        conn.execute("INSERT INTO scenes (id, name) VALUES (1, 'Lama')", [])
            .unwrap();
        conn.execute(
            "INSERT INTO scene_objects (id, scene_id, instance_id, entry_name, model_id)
             VALUES (1, 1, 'inst-1', 'flowera.dff', 325)",
            [],
        )
        .unwrap();

        assert_eq!(apply(&mut conn).expect("upgrade to latest"), LATEST_VERSION);
        let locked: i64 = conn
            .query_row("SELECT locked FROM scene_objects WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(locked, 0, "pre-P9-1 objects load unlocked, nothing backfilled");
        // CHECK constraint rejects values outside 0/1.
        assert!(conn
            .execute("UPDATE scene_objects SET locked = 2 WHERE id = 1", [])
            .is_err());
        assert_eq!(apply(&mut conn).expect("re-apply"), LATEST_VERSION);
    }

    #[test]
    fn migration_0014_to_0015_bookmarks_drafts_keep_scenes() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        for m in &MIGRATIONS[..14] {
            conn.execute_batch(m.sql).expect("apply old");
            conn.pragma_update(None, "user_version", m.version)
                .expect("set version");
        }
        // A scene saved before P9-6: no bookmark/draft tables yet.
        conn.execute("INSERT INTO scenes (id, name) VALUES (1, 'Lama')", [])
            .unwrap();
        conn.execute(
            "INSERT INTO scene_objects (id, scene_id, instance_id, entry_name, model_id, locked)
             VALUES (1, 1, 'inst-1', 'flowera.dff', 325, 1)",
            [],
        )
        .unwrap();

        assert_eq!(apply(&mut conn).expect("upgrade to latest"), LATEST_VERSION);
        let locked: i64 = conn
            .query_row("SELECT locked FROM scene_objects WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(locked, 1, "existing scene data survives the additive migration");
        for table in ["scene_bookmarks", "scene_drafts"] {
            let count: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
                .unwrap();
            assert_eq!(count, 0, "{table} starts empty, nothing backfilled");
        }
        assert_eq!(apply(&mut conn).expect("re-apply"), LATEST_VERSION);
    }

    #[test]
    fn migration_0015_to_0016_remove_buildings_keep_scenes_and_drafts() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        for m in &MIGRATIONS[..15] {
            conn.execute_batch(m.sql).expect("apply old");
            conn.pragma_update(None, "user_version", m.version)
                .expect("set version");
        }
        conn.execute("INSERT INTO scenes (id, name) VALUES (1, 'Lama')", [])
            .unwrap();
        conn.execute(
            "INSERT INTO scene_drafts (draft_key, scene_id, scene_name, objects_json, object_count)
             VALUES ('scene:1', 1, 'Lama', '[]', 0)",
            [],
        )
        .unwrap();

        assert_eq!(apply(&mut conn).expect("upgrade to latest"), LATEST_VERSION);
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM scene_remove_buildings", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0, "remove buildings start empty, nothing backfilled");
        let draft_json: String = conn
            .query_row(
                "SELECT remove_buildings_json FROM scene_drafts WHERE draft_key = 'scene:1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(draft_json, "[]", "pre-feature draft reads back empty");
        assert_eq!(apply(&mut conn).expect("re-apply"), LATEST_VERSION);
    }

    #[test]
    fn migration_0016_to_0017_export_tables_keep_old_scenes() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        for m in &MIGRATIONS[..16] {
            conn.execute_batch(m.sql).expect("apply old");
            conn.pragma_update(None, "user_version", m.version)
                .expect("set version");
        }
        // A scene saved before P10-4 Stage 3, with an object and a
        // RemoveBuilding entry: all of it must survive untouched.
        conn.execute("INSERT INTO scenes (id, name) VALUES (1, 'Lama')", [])
            .unwrap();
        conn.execute(
            "INSERT INTO scene_objects (id, scene_id, instance_id, entry_name, model_id)
             VALUES (1, 1, 'inst-1', 'flowera.dff', 325)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO scene_remove_buildings (scene_id, model_id, x, y, z, radius)
             VALUES (1, 706, 1.0, 2.0, 3.0, 0.25)",
            [],
        )
        .unwrap();

        assert_eq!(apply(&mut conn).expect("upgrade to latest"), LATEST_VERSION);
        assert!(LATEST_VERSION >= 17);
        let (name, objects, removals): (String, i64, i64) = conn
            .query_row(
                "SELECT s.name,
                        (SELECT COUNT(*) FROM scene_objects o WHERE o.scene_id = s.id),
                        (SELECT COUNT(*) FROM scene_remove_buildings r WHERE r.scene_id = s.id)
                 FROM scenes s WHERE s.id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!((name.as_str(), objects, removals), ("Lama", 1, 1),
            "pre-feature scene is preserved whole");
        for table in [
            "scene_export_presets",
            "export_global_preset",
            "scene_export_history",
        ] {
            let count: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
                .unwrap();
            assert_eq!(count, 0, "{table} starts empty, nothing backfilled");
        }
        assert_eq!(apply(&mut conn).expect("re-apply"), LATEST_VERSION);
    }

    #[test]
    fn migration_0017_to_0018_flat_groups_become_top_level() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        for m in &MIGRATIONS[..17] {
            conn.execute_batch(m.sql).expect("apply old");
            conn.pragma_update(None, "user_version", m.version)
                .expect("set version");
        }
        // Old scene with flat groups, one name containing " / " (must
        // stay a single top-level leaf, not become nested).
        conn.execute("INSERT INTO scenes (id, name) VALUES (1, 'Lama')", [])
            .unwrap();
        for (id, group) in [(1, "Gate"), (2, "Gate"), (3, "Rumah / Dapur"), (4, "")] {
            conn.execute(
                "INSERT INTO scene_objects (id, scene_id, instance_id, entry_name, group_name)
                 VALUES (?1, 1, ?2, 'flowera.dff', ?3)",
                rusqlite::params![id, format!("inst-{id}"), group],
            )
            .unwrap();
        }
        assert_eq!(apply(&mut conn).expect("upgrade"), LATEST_VERSION);
        assert!(LATEST_VERSION >= 19);
        let mut stmt = conn
            .prepare(
                "SELECT path, name, parent_path, depth FROM scene_groups
                 WHERE scene_id = 1 ORDER BY path",
            )
            .unwrap();
        let rows: Vec<(String, String, String, i64)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        assert_eq!(
            rows,
            vec![
                ("Gate".to_string(), "Gate".to_string(), String::new(), 1),
                (
                    "Rumah / Dapur".to_string(),
                    "Rumah / Dapur".to_string(),
                    String::new(),
                    1
                ),
            ],
            "flat groups map to identical top-level rows"
        );
        // Objects untouched.
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM scene_objects WHERE scene_id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 4);
        drop(stmt);
        assert_eq!(apply(&mut conn).expect("re-apply"), LATEST_VERSION);
    }

    #[test]
    fn migration_0018_to_0019_templates_keep_old_scenes() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        for m in &MIGRATIONS[..18] {
            conn.execute_batch(m.sql).expect("apply old");
            conn.pragma_update(None, "user_version", m.version)
                .expect("set version");
        }
        conn.execute("INSERT INTO scenes (id, name) VALUES (1, 'Lama')", [])
            .unwrap();
        conn.execute(
            "INSERT INTO scene_objects (id, scene_id, instance_id, entry_name, group_name)
             VALUES (1, 1, 'inst-1', 'flowera.dff', 'Gate')",
            [],
        )
        .unwrap();
        assert_eq!(apply(&mut conn).expect("upgrade"), LATEST_VERSION);
        assert!(LATEST_VERSION >= 19);
        let templates: i64 = conn
            .query_row("SELECT COUNT(*) FROM group_templates", [], |r| r.get(0))
            .unwrap();
        assert_eq!(templates, 0, "template table starts empty, nothing backfilled");
        let objects: i64 = conn
            .query_row("SELECT COUNT(*) FROM scene_objects WHERE scene_id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(objects, 1, "old scene objects untouched");
        assert_eq!(apply(&mut conn).expect("re-apply"), LATEST_VERSION);
    }

    #[test]
    fn migration_0019_to_0020_app_settings_keep_old_scenes() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        for m in &MIGRATIONS[..19] {
            conn.execute_batch(m.sql).expect("apply old");
            conn.pragma_update(None, "user_version", m.version)
                .expect("set version");
        }
        conn.execute("INSERT INTO scenes (id, name) VALUES (1, 'Lama')", [])
            .unwrap();
        assert_eq!(apply(&mut conn).expect("upgrade"), LATEST_VERSION);
        assert_eq!(LATEST_VERSION, 20);
        let settings: i64 = conn
            .query_row("SELECT COUNT(*) FROM app_settings", [], |r| r.get(0))
            .unwrap();
        assert_eq!(settings, 0, "settings start empty: default export folder");
        let scenes: i64 = conn
            .query_row("SELECT COUNT(*) FROM scenes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(scenes, 1, "old scenes untouched");
        assert_eq!(apply(&mut conn).expect("re-apply"), LATEST_VERSION);
    }

    #[test]
    fn schema_has_expected_columns() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        apply(&mut conn).expect("migrate");

        let mut stmt = conn
            .prepare("SELECT name FROM pragma_table_info('objects') ORDER BY cid")
            .expect("prepare pragma_table_info");
        let columns: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .expect("query columns")
            .collect::<Result<Vec<_>, _>>()
            .expect("collect columns");

        assert_eq!(
            columns,
            vec![
                "model_id",
                "name",
                "category",
                "definition",
                "source",
                "created_at",
                "updated_at"
            ]
        );
    }
}
