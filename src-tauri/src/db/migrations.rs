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
];

pub const LATEST_VERSION: i64 = 11;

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
        assert_eq!(version, 11);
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

        assert_eq!(apply(&mut conn).expect("upgrade to 0011"), 11);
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
