use std::path::Path;

use rusqlite::types::Value;
use rusqlite::{params_from_iter, Connection};

use crate::error::AppResult;
use crate::models::{CategoryCount, DbStatus, ObjectRecord, SearchRequest, SearchResult};

pub const DEFAULT_LIMIT: i64 = 50;
pub const MAX_LIMIT: i64 = 200;

const SELECT_COLUMNS: &str =
    "model_id, name, category, definition, source, created_at, updated_at";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SortOrder {
    Relevance,
    ModelIdAsc,
    ModelIdDesc,
    NameAsc,
    NameDesc,
}

impl SortOrder {
    pub fn parse(raw: Option<&str>) -> Self {
        match raw.unwrap_or("relevance").trim().to_ascii_lowercase().as_str() {
            "model_id_asc" | "modelidasc" => SortOrder::ModelIdAsc,
            "model_id_desc" | "modeliddesc" => SortOrder::ModelIdDesc,
            "name_asc" | "nameasc" => SortOrder::NameAsc,
            "name_desc" | "namedesc" => SortOrder::NameDesc,
            _ => SortOrder::Relevance,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            SortOrder::Relevance => "relevance",
            SortOrder::ModelIdAsc => "model_id_asc",
            SortOrder::ModelIdDesc => "model_id_desc",
            SortOrder::NameAsc => "name_asc",
            SortOrder::NameDesc => "name_desc",
        }
    }
}

/// Escapes LIKE wildcards so user input is matched literally.
pub fn escape_like(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '\\' | '%' | '_' => {
                out.push('\\');
                out.push(ch);
            }
            other => out.push(other),
        }
    }
    out
}

fn row_to_object(row: &rusqlite::Row<'_>) -> rusqlite::Result<ObjectRecord> {
    Ok(ObjectRecord {
        model_id: row.get(0)?,
        name: row.get(1)?,
        category: row.get(2)?,
        definition: row.get(3)?,
        source: row.get(4)?,
        created_at: row.get(5)?,
        updated_at: row.get(6)?,
    })
}

pub fn db_status(conn: &Connection, path: &Path) -> AppResult<DbStatus> {
    let schema_version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    let object_count: i64 = conn.query_row("SELECT COUNT(*) FROM objects", [], |row| row.get(0))?;
    let category_count: i64 = conn.query_row(
        "SELECT COUNT(DISTINCT category) FROM objects WHERE category <> ''",
        [],
        |row| row.get(0),
    )?;
    let sqlite_version: String = conn.query_row("SELECT sqlite_version()", [], |row| row.get(0))?;
    let database_bytes = std::fs::metadata(path).map(|meta| meta.len()).unwrap_or(0);

    Ok(DbStatus {
        path: path.to_string_lossy().to_string(),
        exists: path.exists(),
        schema_version,
        object_count,
        category_count,
        database_bytes,
        sqlite_version,
    })
}

pub fn list_categories(conn: &Connection) -> AppResult<Vec<CategoryCount>> {
    let mut stmt = conn.prepare(
        "SELECT category, COUNT(*) AS total
         FROM objects
         WHERE category <> ''
         GROUP BY category
         ORDER BY category COLLATE NOCASE ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(CategoryCount {
            name: row.get(0)?,
            count: row.get(1)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn get_object(conn: &Connection, model_id: i64) -> AppResult<Option<ObjectRecord>> {
    let sql = format!("SELECT {SELECT_COLUMNS} FROM objects WHERE model_id = ?1");
    let mut stmt = conn.prepare(&sql)?;
    let mut rows = stmt.query([model_id])?;
    match rows.next()? {
        Some(row) => Ok(Some(row_to_object(row)?)),
        None => Ok(None),
    }
}

/// Searches objects by Model ID and/or name, with optional category filter,
/// sort order and pagination.
///
/// Matching rules:
/// - empty query  -> every row (still subject to category + sort + paging)
/// - numeric query -> exact Model ID, Model ID prefix, or name substring
/// - text query    -> name substring (case-insensitive)
pub fn search(conn: &Connection, req: &SearchRequest) -> AppResult<SearchResult> {
    let query = req.query.trim().to_string();
    let sort = SortOrder::parse(req.sort.as_deref());
    let limit = req.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let offset = req.offset.unwrap_or(0).max(0);
    let category = req
        .category
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);

    let numeric = if query.is_empty() {
        None
    } else {
        query.parse::<i64>().ok()
    };

    let mut filters: Vec<String> = Vec::new();
    let mut filter_params: Vec<Value> = Vec::new();

    if let Some(cat) = &category {
        filters.push("category = ?".to_string());
        filter_params.push(Value::Text(cat.clone()));
    }

    if !query.is_empty() {
        let escaped = escape_like(&query);
        match numeric {
            Some(num) => {
                filters.push(
                    "(model_id = ? OR CAST(model_id AS TEXT) LIKE ? OR name LIKE ? ESCAPE '\\')"
                        .to_string(),
                );
                filter_params.push(Value::Integer(num));
                filter_params.push(Value::Text(format!("{num}%")));
                filter_params.push(Value::Text(format!("%{escaped}%")));
            }
            None => {
                filters.push("name LIKE ? ESCAPE '\\'".to_string());
                filter_params.push(Value::Text(format!("%{escaped}%")));
            }
        }
    }

    let where_clause = if filters.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", filters.join(" AND "))
    };

    let total: i64 = conn.query_row(
        &format!("SELECT COUNT(*) FROM objects{where_clause}"),
        params_from_iter(filter_params.iter()),
        |row| row.get(0),
    )?;

    // ORDER BY built per sort mode; relevance adds ranking placeholders.
    let mut order_params: Vec<Value> = Vec::new();
    let order_clause = match sort {
        SortOrder::ModelIdAsc => "model_id ASC".to_string(),
        SortOrder::ModelIdDesc => "model_id DESC".to_string(),
        SortOrder::NameAsc => "name COLLATE NOCASE ASC, model_id ASC".to_string(),
        SortOrder::NameDesc => "name COLLATE NOCASE DESC, model_id ASC".to_string(),
        SortOrder::Relevance => {
            if let Some(num) = numeric {
                order_params.push(Value::Integer(num));
                order_params.push(Value::Text(format!("{num}%")));
                order_params.push(Value::Text(query.clone()));
                "(model_id = ?) DESC, (CAST(model_id AS TEXT) LIKE ?) DESC, \
                 (name = ? COLLATE NOCASE) DESC, model_id ASC"
                    .to_string()
            } else if query.is_empty() {
                "model_id ASC".to_string()
            } else {
                order_params.push(Value::Text(query.clone()));
                order_params.push(Value::Text(format!("{query}%")));
                "(name = ? COLLATE NOCASE) DESC, (name LIKE ? COLLATE NOCASE) DESC, \
                 name COLLATE NOCASE ASC, model_id ASC"
                    .to_string()
            }
        }
    };

    let mut data_params = filter_params;
    data_params.extend(order_params);
    data_params.push(Value::Integer(limit));
    data_params.push(Value::Integer(offset));

    let sql = format!(
        "SELECT {SELECT_COLUMNS} FROM objects{where_clause} ORDER BY {order_clause} LIMIT ? OFFSET ?"
    );
    let mut stmt = conn.prepare(&sql)?;
    let items = stmt
        .query_map(params_from_iter(data_params.iter()), row_to_object)?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(SearchResult {
        total,
        limit,
        offset,
        query,
        sort: sort.as_str().to_string(),
        category,
        items,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    /// Fixtures exist only in tests to exercise SQL behaviour; they are never
    /// shipped and never inserted into the application database.
    fn seeded_conn() -> Connection {
        let conn = open_in_memory().expect("in-memory db");
        let rows: [(i64, &str, &str); 6] = [
            (100, "tree_01", "vegetation"),
            (101, "tree_02", "vegetation"),
            (1337, "Wall Brick", "building"),
            (1338, "wall_100%_special", "building"),
            (5000, "Grove Street Sign", "sign"),
            (6000, "Tree Big", "vegetation"),
        ];
        for (model_id, name, category) in rows {
            conn.execute(
                "INSERT INTO objects (model_id, name, category, definition, source) \
                 VALUES (?1, ?2, ?3, ?4, 'unit-test')",
                (model_id, name, category, format!("def_{model_id}")),
            )
            .expect("insert fixture");
        }
        conn
    }

    fn req(query: &str) -> SearchRequest {
        SearchRequest {
            query: query.to_string(),
            ..SearchRequest::default()
        }
    }

    #[test]
    fn empty_database_returns_zero_total() {
        let conn = open_in_memory().expect("in-memory db");
        let result = search(&conn, &req("")).expect("search");
        assert_eq!(result.total, 0);
        assert!(result.items.is_empty());
        assert_eq!(result.limit, DEFAULT_LIMIT);
    }

    #[test]
    fn numeric_query_prioritises_exact_model_id() {
        let conn = seeded_conn();
        let result = search(&conn, &req("1337")).expect("search");
        assert!(result.total >= 1);
        assert_eq!(result.items[0].model_id, 1337);
    }

    #[test]
    fn numeric_query_matches_model_id_prefix() {
        let conn = seeded_conn();
        let result = search(&conn, &req("13")).expect("search");
        let ids: Vec<i64> = result.items.iter().map(|item| item.model_id).collect();
        assert!(ids.contains(&1337));
        assert!(ids.contains(&1338));
    }

    #[test]
    fn text_query_is_case_insensitive_and_matches_substring() {
        let conn = seeded_conn();
        let result = search(&conn, &req("TREE")).expect("search");
        // Matches tree_01, tree_02, Tree Big and also "Grove Street Sign",
        // because the search is a case-insensitive substring match.
        assert_eq!(result.total, 4);
        assert!(result.items.iter().any(|item| item.name == "Tree Big"));
        assert!(result.items.iter().any(|item| item.name == "Grove Street Sign"));
    }

    #[test]
    fn like_wildcards_in_query_are_literal() {
        let conn = seeded_conn();
        let result = search(&conn, &req("100%")).expect("search");
        assert_eq!(result.total, 1);
        assert_eq!(result.items[0].model_id, 1338);

        let underscore = search(&conn, &req("tree_0")).expect("search");
        assert_eq!(underscore.total, 2);
    }

    #[test]
    fn category_filter_combines_with_query() {
        let conn = seeded_conn();
        let request = SearchRequest {
            query: "tree".to_string(),
            category: Some("vegetation".to_string()),
            ..SearchRequest::default()
        };
        let result = search(&conn, &request).expect("search");
        assert_eq!(result.total, 3);

        let other = SearchRequest {
            query: "tree".to_string(),
            category: Some("building".to_string()),
            ..SearchRequest::default()
        };
        assert_eq!(search(&conn, &other).expect("search").total, 0);
    }

    #[test]
    fn sort_and_pagination_are_applied() {
        let conn = seeded_conn();
        let request = SearchRequest {
            query: String::new(),
            sort: Some("model_id_desc".to_string()),
            limit: Some(2),
            offset: Some(1),
            ..SearchRequest::default()
        };
        let result = search(&conn, &request).expect("search");
        assert_eq!(result.total, 6);
        assert_eq!(result.items.len(), 2);
        assert_eq!(result.items[0].model_id, 5000);
        assert_eq!(result.items[1].model_id, 1338);
    }

    #[test]
    fn limit_is_clamped_to_safe_range() {
        let conn = seeded_conn();
        let too_big = SearchRequest {
            limit: Some(100_000),
            ..SearchRequest::default()
        };
        assert_eq!(search(&conn, &too_big).expect("search").limit, MAX_LIMIT);

        let too_small = SearchRequest {
            limit: Some(0),
            ..SearchRequest::default()
        };
        assert_eq!(search(&conn, &too_small).expect("search").limit, 1);

        let negative_offset = SearchRequest {
            offset: Some(-10),
            ..SearchRequest::default()
        };
        assert_eq!(
            search(&conn, &negative_offset).expect("search").offset,
            0
        );
    }

    #[test]
    fn get_object_returns_none_when_missing() {
        let conn = seeded_conn();
        assert!(get_object(&conn, 999_999).expect("lookup").is_none());
        let found = get_object(&conn, 1337).expect("lookup").expect("row");
        assert_eq!(found.name, "Wall Brick");
        assert_eq!(found.source, "unit-test");
    }

    #[test]
    fn categories_are_grouped_and_sorted() {
        let conn = seeded_conn();
        let categories = list_categories(&conn).expect("categories");
        assert_eq!(
            categories,
            vec![
                CategoryCount { name: "building".to_string(), count: 2 },
                CategoryCount { name: "sign".to_string(), count: 1 },
                CategoryCount { name: "vegetation".to_string(), count: 3 },
            ]
        );
    }

    #[test]
    fn db_status_reports_counts_for_real_file() {
        let dir = std::env::temp_dir().join(format!(
            "object-explorer-status-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let path = dir.join("status-test.sqlite3");
        let _ = std::fs::remove_file(&path);

        let mut conn = Connection::open(&path).expect("open file db");
        crate::db::configure(&conn).expect("configure");
        crate::db::migrations::apply(&mut conn).expect("migrate");
        conn.execute(
            "INSERT INTO objects (model_id, name, category) VALUES (1, 'only', 'cat')",
            [],
        )
        .expect("insert");

        let status = db_status(&conn, &path).expect("status");
        assert_eq!(status.schema_version, crate::db::migrations::LATEST_VERSION);
        assert_eq!(status.object_count, 1);
        assert_eq!(status.category_count, 1);
        assert!(status.exists);
        assert!(status.database_bytes > 0);
        assert!(!status.sqlite_version.is_empty());

        drop(conn);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_dir(&dir);
    }

    #[test]
    fn escape_like_prefixes_wildcards() {
        assert_eq!(escape_like("100%_a\\b"), "100\\%\\_a\\\\b");
    }

    #[test]
    fn sort_order_parses_aliases() {
        assert_eq!(SortOrder::parse(Some("name_desc")), SortOrder::NameDesc);
        assert_eq!(SortOrder::parse(Some("modelIdAsc")), SortOrder::ModelIdAsc);
        assert_eq!(SortOrder::parse(Some("garbage")), SortOrder::Relevance);
        assert_eq!(SortOrder::parse(None), SortOrder::Relevance);
    }
}
