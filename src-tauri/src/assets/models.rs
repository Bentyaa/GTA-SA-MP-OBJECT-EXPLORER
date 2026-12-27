use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetSource {
    pub id: i64,
    pub path: String,
    pub kind: String,
    pub label: String,
    pub first_seen_at: String,
    pub last_scan_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanRun {
    pub id: i64,
    pub source_id: i64,
    pub source_path: String,
    pub kind: String,
    pub status: String,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub progress: f64,
    pub entries_seen: i64,
    pub entries_accepted: i64,
    pub entries_invalid: i64,
    pub entries_skipped: i64,
    pub bytes_total: i64,
    pub duration_ms: i64,
    pub error: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportLogRow {
    pub id: i64,
    pub scan_id: Option<i64>,
    pub level: String,
    pub message: String,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImgEntryRow {
    pub id: i64,
    pub scan_id: i64,
    pub source_id: i64,
    pub index_no: i64,
    pub name: String,
    pub extension: String,
    pub offset_sector: i64,
    pub size_sector: i64,
    pub offset_bytes: i64,
    pub size_bytes: i64,
    pub bounds_ok: bool,
    pub is_duplicate: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeModelRow {
    pub id: i64,
    pub scan_id: i64,
    pub source_id: i64,
    pub file_name: String,
    pub section: String,
    pub line_no: i64,
    pub model_id: i64,
    pub model_name: String,
    pub txd_name: String,
    pub draw_distance: Option<f64>,
    pub flags: Option<i64>,
    pub extra: String,
    pub is_duplicate: bool,
    pub dff_resolved: bool,
    pub txd_resolved: bool,
    pub col_resolved: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetOverview {
    pub img_sources: i64,
    pub ide_sources: i64,
    pub img_entries: i64,
    pub img_entries_out_of_bounds: i64,
    pub img_duplicates: i64,
    pub ide_models: i64,
    pub ide_duplicates: i64,
    pub dff_total: i64,
    pub dff_resolved: i64,
    pub txd_total: i64,
    pub txd_resolved: i64,
    pub col_total: i64,
    pub col_resolved: i64,
    pub sources: Vec<AssetSource>,
    pub scans: Vec<ScanRun>,
    pub logs: Vec<ImportLogRow>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImgEntryPage {
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
    pub query: String,
    pub items: Vec<ImgEntryRow>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeModelPage {
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
    pub query: String,
    pub items: Vec<IdeModelRow>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImgEntryQuery {
    #[serde(default)]
    pub source_id: Option<i64>,
    #[serde(default)]
    pub query: String,
    #[serde(default)]
    pub limit: Option<i64>,
    #[serde(default)]
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeModelQuery {
    #[serde(default)]
    pub source_id: Option<i64>,
    #[serde(default)]
    pub query: String,
    #[serde(default)]
    pub limit: Option<i64>,
    #[serde(default)]
    pub offset: Option<i64>,
}

/// Summary returned to the UI after an IMG scan run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImgImportSummary {
    pub scan_id: i64,
    pub source_id: i64,
    pub path: String,
    pub status: String,
    pub entries_seen: i64,
    pub entries_accepted: i64,
    pub entries_skipped: i64,
    pub duplicates: i64,
    pub out_of_bounds: i64,
    /// COL models indexed (body-validated) into `col_models` during this scan.
    pub col_models_indexed: i64,
    pub bytes_total: i64,
    pub duration_ms: i64,
    pub warnings: Vec<String>,
}

/// Summary returned to the UI after an IDE import run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeImportSummary {
    pub scan_id: i64,
    pub source_id: i64,
    pub path: String,
    pub status: String,
    pub lines_total: i64,
    pub models_imported: i64,
    pub invalid_lines: i64,
    pub duplicate_model_ids: i64,
    pub dff_linked: i64,
    pub txd_linked: i64,
    pub col_linked: i64,
    /// COL relations resolved name-first with a recorded header
    /// discrepancy (P6-3; P6-2 counted these as unresolved conflicts).
    /// They are counted in `col_linked` only when the body is valid (P7-1a).
    pub col_conflicts: i64,
    pub col_unsupported: i64,
    /// Header-only COL matches (incl. unsupported): reported, not linked.
    pub col_header_only: i64,
    /// Malformed COL matches: reported, not linked.
    pub col_malformed: i64,
    pub col_not_in_index: i64,
    pub duration_ms: i64,
    pub warnings: Vec<String>,
}
