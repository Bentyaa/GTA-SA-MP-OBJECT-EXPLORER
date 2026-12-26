use std::sync::{Mutex, MutexGuard};

use rusqlite::Connection;

use crate::error::{AppError, AppResult};

pub mod migrations;
pub mod objects;

/// Owns the single local SQLite connection used by the app.
pub struct Database {
    conn: Mutex<Connection>,
    path: std::path::PathBuf,
}

impl Database {
    pub fn new(conn: Connection, path: std::path::PathBuf) -> Self {
        Self {
            conn: Mutex::new(conn),
            path,
        }
    }

    pub fn path(&self) -> &std::path::Path {
        &self.path
    }

    pub fn lock(&self) -> AppResult<MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|_| AppError::State("database mutex poisoned".to_string()))
    }
}

/// Applies connection-level pragmas shared by the app and the tests.
pub fn configure(conn: &Connection) -> AppResult<()> {
    conn.busy_timeout(std::time::Duration::from_secs(5))?;
    // `journal_mode` returns a row, so it cannot use `pragma_update`.
    conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;
    Ok(())
}

/// Opens (or creates) the local database file and runs pending migrations.
fn open_at(path: std::path::PathBuf) -> AppResult<Database> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut conn = Connection::open(&path)?;
    configure(&conn)?;
    migrations::apply(&mut conn)?;
    Ok(Database::new(conn, path))
}

/// Called from the Tauri setup hook. Resolves the per-user app data directory
/// so the database never lives inside the installation or source tree.
pub fn init(app: &tauri::AppHandle) -> AppResult<Database> {
    use tauri::Manager;

    let dir = app
        .path()
        .app_data_dir()
        .map_err(|err| AppError::AppData(err.to_string()))?;
    let path = dir.join("objects.sqlite3");
    open_at(path)
}

#[cfg(test)]
pub fn open_in_memory() -> AppResult<Connection> {
    let mut conn = Connection::open_in_memory()?;
    configure(&conn)?;
    migrations::apply(&mut conn)?;
    Ok(conn)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn configure_and_migrate_in_memory() {
        let conn = open_in_memory().expect("in-memory db should open");
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("user_version readable");
        assert_eq!(version, migrations::LATEST_VERSION);

        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM objects", [], |row| row.get(0))
            .expect("objects table readable");
        // Fresh database must contain no fabricated GTA SA object rows.
        assert_eq!(count, 0);
    }
}
