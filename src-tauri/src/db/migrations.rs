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
];

pub const LATEST_VERSION: i64 = 9;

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
