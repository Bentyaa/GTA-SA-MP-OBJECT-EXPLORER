//! GTA San Andreas IDE metadata parser.
//!
//! Only the metadata lines are read — no geometry, no textures. Every value
//! (Model ID, model name, TXD name) comes from the file supplied by the user;
//! nothing is hardcoded.

use std::path::Path;

use crate::error::AppResult;

/// Sections whose lines define models: `id, model, txd, ...`.
pub const MODEL_SECTIONS: &[&str] = &["objs", "tobj", "anim", "weap", "veh", "peds", "hier"];
/// Known sections that never contain model definitions; skipped on purpose.
pub const NON_MODEL_SECTIONS: &[&str] = &["txdp", "2dfx", "path", "cars", "mlo"];

#[derive(Debug, Clone, PartialEq)]
pub struct IdeModel {
    pub section: String,
    pub line_no: usize,
    pub model_id: i64,
    pub model_name: String,
    pub txd_name: String,
    pub draw_distance: Option<f64>,
    pub flags: Option<i64>,
    /// Remaining comma-separated fields, joined with `,`.
    pub extra: String,
    pub is_duplicate: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct IdeLineError {
    pub line_no: usize,
    pub section: String,
    pub reason: String,
    pub raw: String,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct IdeParseResult {
    pub models: Vec<IdeModel>,
    pub errors: Vec<IdeLineError>,
    pub warnings: Vec<String>,
    pub lines_total: usize,
    pub lines_skipped: usize,
    pub duplicate_model_ids: usize,
    pub sections_seen: Vec<String>,
}

fn strip_comment(line: &str) -> &str {
    match line.find('#') {
        Some(pos) => &line[..pos],
        None => line,
    }
}

fn parse_number(raw: &str) -> Option<f64> {
    raw.trim().parse::<f64>().ok()
}

/// Parses IDE text. Comments (`#`), blank lines, unknown sections and invalid
/// rows are tolerated and reported rather than aborting the whole file.
pub fn parse_str(text: &str) -> IdeParseResult {
    let mut result = IdeParseResult::default();
    let mut section = String::new();
    let mut seen_ids: std::collections::HashMap<i64, usize> = std::collections::HashMap::new();
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);

    for (idx, raw_line) in text.lines().enumerate() {
        let line_no = idx + 1;
        result.lines_total += 1;
        let without_comment = strip_comment(raw_line);
        let line = without_comment.trim();
        if line.is_empty() {
            result.lines_skipped += 1;
            continue;
        }

        let lower = line.to_ascii_lowercase();
        if lower == "end" {
            section.clear();
            continue;
        }

        // A section header is a single token without commas that is not numeric.
        if !line.contains(',') && parse_number(line).is_none() {
            section = lower.clone();
            if !result.sections_seen.contains(&section) {
                result.sections_seen.push(section.clone());
            }
            if !MODEL_SECTIONS.contains(&section.as_str())
                && !NON_MODEL_SECTIONS.contains(&section.as_str())
            {
                result
                    .warnings
                    .push(format!("line {line_no}: unknown section '{line}'"));
            }
            continue;
        }

        if section.is_empty() {
            result.errors.push(IdeLineError {
                line_no,
                section: section.clone(),
                reason: "row outside any section".to_string(),
                raw: line.to_string(),
            });
            continue;
        }

        if NON_MODEL_SECTIONS.contains(&section.as_str()) {
            result.lines_skipped += 1;
            continue;
        }
        if !MODEL_SECTIONS.contains(&section.as_str()) {
            result.lines_skipped += 1;
            continue;
        }

        let fields: Vec<&str> = line.split(',').map(|f| f.trim()).collect();
        if fields.len() < 3 {
            result.errors.push(IdeLineError {
                line_no,
                section: section.clone(),
                reason: format!("expected at least 3 fields, found {}", fields.len()),
                raw: line.to_string(),
            });
            continue;
        }

        let model_id = match fields[0].parse::<i64>() {
            Ok(value) if value >= 0 => value,
            Ok(value) => {
                result.errors.push(IdeLineError {
                    line_no,
                    section: section.clone(),
                    reason: format!("negative model id {value}"),
                    raw: line.to_string(),
                });
                continue;
            }
            Err(_) => {
                result.errors.push(IdeLineError {
                    line_no,
                    section: section.clone(),
                    reason: format!("model id '{}' is not an integer", fields[0]),
                    raw: line.to_string(),
                });
                continue;
            }
        };

        let model_name = fields[1].to_string();
        let txd_name = fields[2].to_string();
        if model_name.is_empty() || txd_name.is_empty() {
            result.errors.push(IdeLineError {
                line_no,
                section: section.clone(),
                reason: "empty model name or txd name".to_string(),
                raw: line.to_string(),
            });
            continue;
        }

        // Optional fields differ per section; take what parses, keep the rest.
        let (draw_distance, flags) = match section.as_str() {
            "objs" => (
                fields.get(3).and_then(|v| parse_number(v)),
                fields.get(4).and_then(|v| v.parse::<i64>().ok()),
            ),
            "tobj" => (
                fields.get(3).and_then(|v| parse_number(v)),
                fields.get(4).and_then(|v| v.parse::<i64>().ok()),
            ),
            "anim" => (
                fields.get(4).and_then(|v| parse_number(v)),
                fields.get(5).and_then(|v| v.parse::<i64>().ok()),
            ),
            "weap" => (
                fields.get(4).and_then(|v| parse_number(v)),
                fields.get(5).and_then(|v| v.parse::<i64>().ok()),
            ),
            _ => (None, None),
        };

        let extra = if fields.len() > 3 {
            fields[3..].join(",")
        } else {
            String::new()
        };

        let is_duplicate = seen_ids.insert(model_id, line_no).is_some();
        if is_duplicate {
            result.duplicate_model_ids += 1;
        }

        result.models.push(IdeModel {
            section: section.clone(),
            line_no,
            model_id,
            model_name,
            txd_name,
            draw_distance,
            flags,
            extra,
            is_duplicate,
        });
    }

    result
}

/// Reads and parses an IDE file from disk. The file is opened read-only.
pub fn parse_file(path: &Path) -> AppResult<IdeParseResult> {
    let bytes = std::fs::read(path)?;
    let text = String::from_utf8_lossy(&bytes);
    Ok(parse_str(&text))
}
