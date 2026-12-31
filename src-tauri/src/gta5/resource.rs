//! GTA V resource identification and RSC7 container parsing.
//!
//! Verified against real samples in Bent's workspace (ls_hills_house
//! stream files, manz01 ped stream files, Sollumz/szio test assets):
//! resource files start with magic `RSC7`, a version word, system
//! flags and graphics flags (16-byte header), followed by a raw
//! DEFLATE stream whose inflated bytes are the paged system+graphics
//! segments. Versions observed: YDR/YDD 165 (gen8) and 159 (gen9
//! test asset), YFT 162/171, YTD 13, YBN 43, YMAP/YTYP 2.
//! `_manifest.ymf` is NOT RSC7 — it starts with `PSIN`.
//!
//! The flags -> segment-size encoding is proven exact on the
//! bengkel_free2 corpus (Phase 18, `rsc7bin::segment_size`); see
//! validation/phase18/RSC7_BINARY_FORMAT_NOTES.md.

use super::{limits, Diagnostic, Provenance, SupportStatus};

pub const RSC7_MAGIC: &[u8; 4] = b"RSC7";
pub const PSIN_MAGIC: &[u8; 4] = b"PSIN";
pub const RSC7_HEADER_BYTES: usize = 16;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ResourceKind {
    Drawable,           // .ydr
    DrawableDictionary, // .ydd
    Fragment,           // .yft
    TextureDictionary,  // .ytd
    Bounds,             // .ybn
    MapData,            // .ymap
    MapTypes,           // .ytyp
    Manifest,           // .ymf (PSIN)
    Archive,            // .rpf
    Unknown,
}

impl ResourceKind {
    pub fn from_extension(name: &str) -> Self {
        let lower = name.to_ascii_lowercase();
        let base = lower.strip_suffix(".xml").unwrap_or(&lower);
        match base.rsplit('.').next() {
            Some("ydr") => Self::Drawable,
            Some("ydd") => Self::DrawableDictionary,
            Some("yft") => Self::Fragment,
            Some("ytd") => Self::TextureDictionary,
            Some("ybn") => Self::Bounds,
            Some("ymap") => Self::MapData,
            Some("ytyp") => Self::MapTypes,
            Some("ymf") => Self::Manifest,
            Some("rpf") => Self::Archive,
            _ => Self::Unknown,
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            Self::Drawable => "YDR drawable",
            Self::DrawableDictionary => "YDD drawable dictionary",
            Self::Fragment => "YFT fragment",
            Self::TextureDictionary => "YTD texture dictionary",
            Self::Bounds => "YBN bounds/collision",
            Self::MapData => "YMAP map data",
            Self::MapTypes => "YTYP map types/archetypes",
            Self::Manifest => "YMF manifest (PSIN)",
            Self::Archive => "RPF archive",
            Self::Unknown => "unknown",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Rsc7Header {
    pub version: u32,
    pub system_flags: u32,
    pub graphics_flags: u32,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct ResourceInfo {
    pub kind: ResourceKind,
    pub status: SupportStatus,
    pub header: Option<Rsc7Header>,
    /// Exact inflated payload size when decompression succeeded.
    pub decompressed_bytes: Option<usize>,
    pub provenance: Provenance,
    pub diagnostics: Vec<Diagnostic>,
}

/// Identify and container-parse one resource payload. Deep format
/// parsing is deliberately not claimed here: a successfully inflated
/// RSC7 container is `PartiallySupported` until its inner structure
/// is parsed and proven in the next stage.
pub fn inspect_resource(name: &str, data: &[u8]) -> ResourceInfo {
    let kind = ResourceKind::from_extension(name);
    let provenance = Provenance::file(name, data.len());
    let mut diagnostics = Vec::new();
    if data.len() > limits::MAX_INPUT_BYTES {
        diagnostics.push(Diagnostic::new(
            "input_too_large",
            format!("payload {} bytes exceeds cap {}", data.len(), limits::MAX_INPUT_BYTES),
        ));
        return ResourceInfo { kind, status: SupportStatus::Malformed, header: None, decompressed_bytes: None, provenance, diagnostics };
    }
    if data.len() >= 4 && &data[0..4] == PSIN_MAGIC {
        diagnostics.push(Diagnostic::new(
            "psin_manifest",
            "PSIN manifest container identified; inner structure not parsed yet",
        ));
        return ResourceInfo { kind, status: SupportStatus::HeaderOnly, header: None, decompressed_bytes: None, provenance, diagnostics };
    }
    if data.len() < RSC7_HEADER_BYTES || &data[0..4] != RSC7_MAGIC {
        // Maybe CodeWalker/Sollumz XML interchange.
        if let Some(xml) = detect_cwxml(name, data) {
            return xml;
        }
        diagnostics.push(Diagnostic::new(
            "bad_magic",
            "payload is neither RSC7, PSIN, nor CodeWalker XML",
        ));
        return ResourceInfo { kind, status: SupportStatus::Malformed, header: None, decompressed_bytes: None, provenance, diagnostics };
    }
    let header = Rsc7Header {
        version: u32::from_le_bytes(data[4..8].try_into().unwrap()),
        system_flags: u32::from_le_bytes(data[8..12].try_into().unwrap()),
        graphics_flags: u32::from_le_bytes(data[12..16].try_into().unwrap()),
    };
    match super::inflate::inflate(&data[RSC7_HEADER_BYTES..], limits::MAX_DECOMPRESSED_BYTES) {
        Ok(payload) => {
            // Segment split from flags is proven exact on the bengkel
            // corpus (Phase 18); report the sizes and whether they
            // add up to this payload. Decoders enforce the exact
            // split via rsc7bin::Segments::split.
            let sys = super::rsc7bin::segment_size(header.system_flags);
            let gfx = super::rsc7bin::segment_size(header.graphics_flags);
            if sys + gfx == payload.len() as u64 {
                diagnostics.push(Diagnostic::new(
                    "segment_split",
                    format!("RSC7 inflated exactly; system {sys} + graphics {gfx} bytes from flags"),
                ));
            } else {
                diagnostics.push(Diagnostic::new(
                    "segment_size_mismatch",
                    format!(
                        "flags encode system {sys} + graphics {gfx} = {} bytes, inflated payload is {} bytes; binary decode will refuse this split",
                        sys + gfx,
                        payload.len()
                    ),
                ));
            }
            ResourceInfo {
                kind,
                status: SupportStatus::PartiallySupported,
                header: Some(header),
                decompressed_bytes: Some(payload.len()),
                provenance,
                diagnostics,
            }
        }
        Err(e) => {
            diagnostics.push(Diagnostic::new("inflate_failed", e.to_string()));
            ResourceInfo { kind, status: SupportStatus::Malformed, header: Some(header), decompressed_bytes: None, provenance, diagnostics }
        }
    }
}

/// Inflate an RSC7 payload, returning header + segment bytes for the
/// next parsing stage. Errors are diagnostics, never panics.
pub fn decompress_rsc7(data: &[u8]) -> Result<(Rsc7Header, Vec<u8>), Diagnostic> {
    if data.len() < RSC7_HEADER_BYTES || &data[0..4] != RSC7_MAGIC {
        return Err(Diagnostic::new("bad_magic", "not an RSC7 resource"));
    }
    let header = Rsc7Header {
        version: u32::from_le_bytes(data[4..8].try_into().unwrap()),
        system_flags: u32::from_le_bytes(data[8..12].try_into().unwrap()),
        graphics_flags: u32::from_le_bytes(data[12..16].try_into().unwrap()),
    };
    let payload = super::inflate::inflate(&data[RSC7_HEADER_BYTES..], limits::MAX_DECOMPRESSED_BYTES)
        .map_err(|e| Diagnostic::new("inflate_failed", e.to_string()))?;
    Ok((header, payload))
}

/// CodeWalker/Sollumz XML interchange detection (`.ydr.xml`,
/// `.ymap.xml`, ...). This is the path Bent's MLO workflow already
/// uses, so it is a first-class partially-supported input: root
/// element identified, deep XML parsing is the next stage.
pub fn detect_cwxml(name: &str, data: &[u8]) -> Option<ResourceInfo> {
    let text = std::str::from_utf8(&data[..data.len().min(4096)]).ok()?;
    let text = text.trim_start_matches('\u{feff}').trim_start();
    if !text.starts_with('<') {
        return None;
    }
    // Skip XML declaration / comments, take first element name.
    let mut rest = text;
    loop {
        if let Some(r) = rest.strip_prefix("<?") {
            rest = r.split_once("?>")?.1.trim_start();
        } else if let Some(r) = rest.strip_prefix("<!--") {
            rest = r.split_once("-->")?.1.trim_start();
        } else {
            break;
        }
    }
    let inner = rest.strip_prefix('<')?;
    let root: String = inner.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
    let (kind, known) = match root.as_str() {
        "Drawable" => (ResourceKind::Drawable, true),
        "DrawableDictionary" => (ResourceKind::DrawableDictionary, true),
        "Fragment" => (ResourceKind::Fragment, true),
        "TextureDictionary" => (ResourceKind::TextureDictionary, true),
        "BoundsFile" => (ResourceKind::Bounds, true),
        "CMapData" => (ResourceKind::MapData, true),
        "CMapTypes" => (ResourceKind::MapTypes, true),
        _ => (ResourceKind::from_extension(name), false),
    };
    let mut diagnostics = vec![Diagnostic::new(
        "cwxml_detected",
        format!("CodeWalker/Sollumz XML root <{root}> identified; deep XML parsing is the next stage"),
    )];
    if !known {
        diagnostics.push(Diagnostic::new("cwxml_unknown_root", "root element not in known CodeWalker set"));
    }
    Some(ResourceInfo {
        kind,
        status: if known { SupportStatus::PartiallySupported } else { SupportStatus::HeaderOnly },
        header: None,
        decompressed_bytes: None,
        provenance: Provenance::file(name, data.len()),
        diagnostics,
    })
}
