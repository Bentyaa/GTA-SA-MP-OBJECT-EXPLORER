use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectRecord {
    pub model_id: i64,
    pub name: String,
    pub category: String,
    pub definition: String,
    pub source: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbStatus {
    /// Absolute path of the local SQLite file.
    pub path: String,
    /// Whether the backing file currently exists on disk.
    pub exists: bool,
    /// Schema version recorded in `PRAGMA user_version`.
    pub schema_version: i64,
    /// Number of rows in `objects` (0 on a fresh install — no seed data).
    pub object_count: i64,
    /// Number of distinct non-empty categories present in `objects`.
    pub category_count: i64,
    /// Size of the SQLite file in bytes.
    pub database_bytes: u64,
    /// SQLite library version reported by the bundled engine.
    pub sqlite_version: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryCount {
    pub name: String,
    pub count: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchRequest {
    #[serde(default)]
    pub query: String,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub sort: Option<String>,
    #[serde(default)]
    pub limit: Option<i64>,
    #[serde(default)]
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    /// Total matches before pagination.
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
    /// Echo of the trimmed query actually applied.
    pub query: String,
    /// Normalised sort key actually applied.
    pub sort: String,
    pub category: Option<String>,
    pub items: Vec<ObjectRecord>,
}
