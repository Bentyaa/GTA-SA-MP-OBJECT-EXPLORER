//! Binary YDR drawable decoder (Phase 18 stage 2), version 165 only.
//!
//! Every offset below was proven first against the three XML
//! ground-truth pairs (szio `test_drawable` 8v/12i, Sollumz
//! `model_with_simple_bounds` 48v/72i over High+Med with embedded
//! Box bounds, `model_with_embedded_textures` 24v/36i with an
//! embedded texture dictionary), then against the bengkel_free2
//! (16 YDR) and ls_hills_house (23 YDR) corpora: all 39 files decode
//! with consistent counts, declaration stride == sum of attribute
//! sizes, and indices inside the vertex range. See
//! `validation/phase18/RSC7_BINARY_FORMAT_NOTES.md` §7.
//!
//! Proven layout (system segment unless noted):
//! - Drawable root (0xD0 bytes): shader-group ptr +0x10, skeleton
//!   ptr +0x18, bounding sphere centre/radius +0x20 (vec4), box min
//!   +0x30, box max +0x40, LOD model-array ptrs +0x50..+0x68
//!   (High/Med/Low/Vlow), LOD distances +0x70 (4×f32), name ptr
//!   +0xA8, lights array +0xB0, embedded-bounds ptr +0xC8.
//! - Shader group: embedded texture-dictionary ptr +0x08 (same
//!   dictionary layout as a YTD root), shader pointer array +0x10.
//! - Shader (0x28 bytes): parameter array ptr +0x00, name hash
//!   (joaat) +0x08, parameter count u8 +0x10, hash-array layout
//!   +0x14 (u16 offset from the parameter array to the u32
//!   parameter-name hashes, u16 total allocation), preset-file hash
//!   +0x18. Parameter entries are 16 bytes: type u8 at +0 (0 =
//!   texture, data ptr -> texture struct, name at struct+0x28;
//!   1 = vector, data ptr -> vec4), data ptr +0x08. Shader and
//!   parameter *names* exist only as joaat hashes in the binary;
//!   the few names proven by the ground-truth XML are resolved,
//!   everything else is reported as `hash_xxxxxxxx`, never guessed.
//! - Model (0x30 bytes): geometry pointer array +0x08, bounding-box
//!   min vec4 ptr +0x18 (max vec4 immediately after), shader-index
//!   array ptr +0x20 (one u16 per geometry, in geometry order,
//!   indexing the drawable's shader list), render mask u8 +0x2C,
//!   geometry-count u8 +0x2E (duplicates the array count on 60/60
//!   corpus models). The shader-index array is present and every
//!   index is in range on all 39 corpus files and the ground-truth
//!   pairs; it is NOT the geometry order in general (bengkel
//!   room2 model2 = [15,16,17,18,25,26,27,28,32,33], bg_doorthird
//!   = [0,2]). A null/unreadable array or an out-of-range index is
//!   a diagnostic + `None`, never a guessed order.
//! - Geometry (0x80 bytes): vertex-buffer ptr +0x18, index-buffer
//!   ptr +0x38, index count u32 +0x58, triangle count u32 +0x5C,
//!   vertex count u16 +0x60, stride u32 +0x70, vertex data ptr
//!   +0x78. The geometry struct itself stores no shader index;
//!   the association lives in the model's +0x20 array (above).
//! - Vertex buffer: stride u32 +0x08, vertex count u32 +0x18, data
//!   ptr +0x20 (== geometry+0x78 on 566/566 corpus geometries; the
//!   duplicate ptr at +0x10 is sometimes null), declaration ptr
//!   +0x30. Declaration: attribute-present flags u32 +0x00 (bit =
//!   attribute index: Position 0, BlendWeights 1, BlendIndices 2,
//!   Normal 3, Colour0 4, Colour1 5, TexCoord0..7 = 6..13,
//!   Tangent 14), stride u8 +0x04, attribute count u8 +0x07, type
//!   nibbles u64 +0x08 (nibble per attribute index; proven types
//!   5 = float2/8B, 6 = float3/12B, 7 = float4/16B, 9 = ubyte4/4B).
//!   Unknown type codes make the geometry unsupported, not guessed.
//! - Index buffer: count u32 +0x08, data ptr +0x10, u16 indices.
//! - Embedded bounds: type u32 +0x10 (3 = Box, proven against XML;
//!   10 = the corpus type, structure not yet decoded), sphere
//!   radius f32 +0x14, box max vec3 +0x20, margin f32 +0x2C, box
//!   min vec3 +0x30, box centre vec3 +0x40, material index u8
//!   +0x4C, sphere centre vec3 +0x50.
//!
//! Honest limits: vertex Colour0 bytes are carried in stored order
//! (the ground-truth fixtures are all-white, so RGBA vs BGRA order
//! is unproven); render bucket, bone index and the +0x90 root word
//! are not claimed; bounds types other than Box are reported as a
//! reference + diagnostic, never reconstructed. Versions other
//! than 165 (e.g. gen9 159) are reported, not force-parsed.

use super::model::{
    Bounds, BoundsNode, DeepParse, Drawable, DrawableModel, Geometry, Material, ParsedResource,
    ShaderParameter,
};
use super::resource::decompress_rsc7;
use super::rsc7bin::{joaat, ParseError, Reader, Segment, Segments, VirtualPtr};
use super::ytdbin::{parse_texture_dictionary, YtdTexture};
use super::{Diagnostic, Provenance, SupportStatus};
use serde::Serialize;

/// Only YDR version proven against ground truth + real corpora.
pub const YDR_PROVEN_VERSION: u32 = 165;

const MAX_SHADERS: u32 = 8_192;
const MAX_PARAMS: u32 = 256;
const MAX_MODELS_PER_LOD: u32 = 4_096;
const MAX_GEOMETRIES_PER_MODEL: u32 = 8_192;
const MAX_VERTICES_PER_GEOMETRY: u32 = 1_000_000;
const MAX_INDICES_PER_GEOMETRY: u32 = 3_000_000;
const MAX_TOTAL_VERTICES: usize = 4_000_000;

const ATTR_NAMES: [&str; 15] = [
    "Position",
    "BlendWeights",
    "BlendIndices",
    "Normal",
    "Colour0",
    "Colour1",
    "TexCoord0",
    "TexCoord1",
    "TexCoord2",
    "TexCoord3",
    "TexCoord4",
    "TexCoord5",
    "TexCoord6",
    "TexCoord7",
    "Tangent",
];

/// Byte size of a proven declaration type code.
fn type_size(code: u32) -> Option<usize> {
    match code {
        5 => Some(8),  // float2
        6 => Some(12), // float3
        7 => Some(16), // float4
        9 => Some(4),  // ubyte4
        _ => None,
    }
}

/// Names whose joaat hash is proven by the ground-truth XML pairs
/// or by a hash actually present in the bengkel_free2 corpus
/// (shader name, preset-file, or parameter-name hash; pinned by
/// `ydr_known_hash_names_match_bengkel_corpus`). Anything else
/// stays a hash label — names are never invented. Note joaat is
/// case-insensitive, so `DiffuseSampler` also covers the corpus
/// spelling `diffuseSampler`; `cutout`/`alpha` occur in bengkel
/// only as preset files (`cutout.sps`/`alpha.sps` on `default`
/// shaders), so only the `.sps` forms are listed for those two.
pub(crate) fn known_hash_name(hash: u32) -> Option<&'static str> {
    const KNOWN: &[&str] = &[
        "default",
        "default.sps",
        "emissive",
        "emissive.sps",
        "DiffuseSampler",
        "matMaterialColorScale",
        "HardAlphaBlend",
        "useTessellation",
        "wetnessMultiplier",
        "globalAnimUV1",
        "globalAnimUV0",
        "emissiveMultiplier",
        // Sampler parameters proven in the bengkel corpus.
        "bumpSampler",
        "specSampler",
        "environmentSampler",
        "tintPaletteSampler",
        // Shader names + preset files proven in the bengkel corpus.
        "normal",
        "normal.sps",
        "normal_spec",
        "normal_spec.sps",
        "spec",
        "spec.sps",
        "default_spec",
        "default_spec.sps",
        "glass",
        "glass.sps",
        "glass_env",
        "glass_env.sps",
        "cutout.sps",
        "decal",
        "decal.sps",
        "alpha.sps",
        "spec_reflect",
        "spec_reflect.sps",
        "reflect",
        "reflect.sps",
    ];
    KNOWN.iter().copied().find(|name| joaat(name) == hash)
}

fn hash_label(hash: u32) -> String {
    known_hash_name(hash)
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("hash_{hash:08x}"))
}

#[derive(Debug, Clone, Serialize)]
pub struct YdrShaderInfo {
    pub name_hash: u32,
    pub file_hash: u32,
    pub parameter_count: u32,
    /// Raw words at +0x20/+0x24 (render-bucket area, unproven).
    pub raw_tail: [u32; 2],
}

#[derive(Debug, Clone, Serialize)]
pub struct YdrBoundsRef {
    /// System-segment offset of the embedded bounds struct.
    pub offset: usize,
    pub type_raw: u32,
    pub box_min: [f32; 3],
    pub box_max: [f32; 3],
    pub sphere_center: [f32; 3],
    pub sphere_radius: f32,
    pub material_index: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct YdrBinary {
    pub version: u32,
    pub system_bytes: usize,
    pub graphics_bytes: usize,
    pub drawable: Option<Drawable>,
    /// Embedded textures with proven pixel references (graphics
    /// segment offsets), for `convert14::texture::decode_ytd_level0`.
    pub embedded_textures: Vec<YtdTexture>,
    pub shaders: Vec<YdrShaderInfo>,
    pub bounds_ref: Option<YdrBoundsRef>,
    pub lod_distances: [f32; 4],
    pub lights_count: u32,
    pub has_skeleton: bool,
    pub total_vertices: usize,
    pub total_indices: usize,
    pub diagnostics: Vec<Diagnostic>,
    /// Graphics segment bytes, kept so embedded texture pixels can
    /// be decoded by the converter without re-inflating.
    #[serde(skip)]
    pub graphics: Vec<u8>,
}

impl YdrBinary {
    fn failed(version: u32, diagnostics: Vec<Diagnostic>) -> Self {
        Self {
            version,
            system_bytes: 0,
            graphics_bytes: 0,
            drawable: None,
            embedded_textures: Vec::new(),
            shaders: Vec::new(),
            bounds_ref: None,
            lod_distances: [0.0; 4],
            lights_count: 0,
            has_skeleton: false,
            total_vertices: 0,
            total_indices: 0,
            diagnostics,
            graphics: Vec::new(),
        }
    }
}

/// Optional system pointer slot: null -> None, anything else must
/// resolve inside the system segment.
fn opt_sys_ptr(
    reader: &Reader,
    offset: usize,
    field: &'static str,
) -> Result<Option<usize>, ParseError> {
    if reader.u32(Segment::System, offset, field)? == 0 {
        // Still validate the high word of a null slot is zero.
        let high = reader.u32(Segment::System, offset + 4, field)?;
        if high != 0 {
            return Err(ParseError::new(
                "rsc7_pointer_high_nonzero",
                field,
                offset,
                format!("null pointer slot high u32 is 0x{high:08x}, expected 0"),
            ));
        }
        return Ok(None);
    }
    Ok(Some(reader.ptr(Segment::System, offset, Segment::System, field)?.offset))
}

/// Pointer slot that may target either segment (vertex/index data).
fn any_ptr(
    reader: &Reader,
    offset: usize,
    field: &'static str,
) -> Result<Option<VirtualPtr>, ParseError> {
    let raw = reader.u32(Segment::System, offset, field)?;
    if raw == 0 {
        return Ok(None);
    }
    let high = reader.u32(Segment::System, offset + 4, field)?;
    if high != 0 {
        return Err(ParseError::new(
            "rsc7_pointer_high_nonzero",
            field,
            offset,
            format!("pointer slot high u32 is 0x{high:08x}, expected 0"),
        ));
    }
    let expect = match raw >> 28 {
        5 => Segment::System,
        6 => Segment::Graphics,
        _ => {
            return Err(ParseError::new(
                "rsc7_pointer_bad_tag",
                field,
                offset,
                format!("pointer 0x{raw:08x} top nibble is neither 0x5 (system) nor 0x6 (graphics)"),
            ))
        }
    };
    Ok(Some(reader.resolve(raw, expect, field, offset)?))
}

fn vec3(reader: &Reader, offset: usize, field: &'static str) -> Result<[f32; 3], ParseError> {
    Ok([
        reader.f32(Segment::System, offset, field)?,
        reader.f32(Segment::System, offset + 4, field)?,
        reader.f32(Segment::System, offset + 8, field)?,
    ])
}

struct Ctx<'a> {
    reader: Reader<'a>,
    diagnostics: Vec<Diagnostic>,
    total_vertices: usize,
    total_indices: usize,
}

impl Ctx<'_> {
    fn diag(&mut self, code: &'static str, message: String) {
        self.diagnostics.push(Diagnostic::new(code, message));
    }
    fn fail<T>(&mut self, e: ParseError) -> Option<T> {
        self.diagnostics.push(e.to_diagnostic());
        None
    }
}

fn parse_shader(ctx: &mut Ctx, base: usize) -> Option<(Material, YdrShaderInfo)> {
    let reader = ctx.reader;
    let params_base = match opt_sys_ptr(&reader, base, "ydr.shader.parameters") {
        Ok(p) => p,
        Err(e) => return ctx.fail(e),
    };
    let name_hash = reader.u32(Segment::System, base + 0x08, "ydr.shader.name_hash").unwrap_or(0);
    let count_word = reader.u32(Segment::System, base + 0x10, "ydr.shader.param_count").unwrap_or(0);
    let param_count = count_word & 0xFF;
    let layout_word = reader.u32(Segment::System, base + 0x14, "ydr.shader.param_layout").unwrap_or(0);
    let file_hash = reader.u32(Segment::System, base + 0x18, "ydr.shader.file_hash").unwrap_or(0);
    let raw_tail = [
        reader.u32(Segment::System, base + 0x20, "ydr.shader.tail").unwrap_or(0),
        reader.u32(Segment::System, base + 0x24, "ydr.shader.tail").unwrap_or(0),
    ];
    let info = YdrShaderInfo { name_hash, file_hash, parameter_count: param_count, raw_tail };

    let mut parameters = Vec::new();
    if param_count > MAX_PARAMS {
        ctx.diag(
            "ydr_shader_param_count_over_cap",
            format!("shader hash_{name_hash:08x}: {param_count} parameters exceeds cap {MAX_PARAMS}; parameters skipped"),
        );
    } else if let Some(params_base) = params_base {
        // Parameter-name hashes follow the entries + vector data.
        let hash_offset = (layout_word & 0xFFFF) as usize;
        let mut entries: Vec<(u8, Option<VirtualPtr>)> = Vec::new();
        let mut vector_count = 0usize;
        for i in 0..param_count as usize {
            let entry = params_base + i * 16;
            let kind = match reader.u8(Segment::System, entry, "ydr.shader.parameter.type") {
                Ok(k) => k,
                Err(e) => {
                    ctx.diagnostics.push(e.to_diagnostic());
                    break;
                }
            };
            if kind == 1 {
                vector_count += 1;
            }
            let data = match any_ptr(&reader, entry + 8, "ydr.shader.parameter.data") {
                Ok(d) => d,
                Err(e) => {
                    ctx.diagnostics.push(e.to_diagnostic());
                    None
                }
            };
            entries.push((kind, data));
        }
        let expected_hash_offset = entries.len() * 16 + vector_count * 16;
        if hash_offset != expected_hash_offset {
            ctx.diag(
                "ydr_shader_param_hash_offset_unexpected",
                format!(
                    "shader {}: name-hash offset {hash_offset}, expected {expected_hash_offset} (entries+vectors); hashes still read at the stored offset",
                    hash_label(name_hash)
                ),
            );
        }
        for (i, (kind, data)) in entries.iter().enumerate() {
            let name_hash_param = reader
                .u32(Segment::System, params_base + hash_offset + i * 4, "ydr.shader.parameter.name_hash")
                .unwrap_or(0);
            let name = hash_label(name_hash_param);
            match kind {
                0 => {
                    let texture_name = data.and_then(|tex| {
                        if tex.segment != Segment::System {
                            return None;
                        }
                        opt_sys_ptr(&reader, tex.offset + 0x28, "ydr.shader.parameter.texture_name")
                            .ok()
                            .flatten()
                            .and_then(|name_off| {
                                reader
                                    .cstring(
                                        VirtualPtr { segment: Segment::System, offset: name_off },
                                        "ydr.shader.parameter.texture_name",
                                    )
                                    .ok()
                            })
                            .filter(|n| !n.is_empty())
                    });
                    if texture_name.is_none() {
                        ctx.diag(
                            "ydr_shader_texture_param_unresolved",
                            format!("shader {} parameter {name}: texture struct/name not readable", hash_label(name_hash)),
                        );
                    }
                    parameters.push(ShaderParameter {
                        name,
                        kind: "Texture".into(),
                        texture_name,
                        vector: None,
                    });
                }
                1 => {
                    let vector = data.and_then(|v| {
                        if v.segment != Segment::System {
                            return None;
                        }
                        let mut out = [0f32; 4];
                        for (j, slot) in out.iter_mut().enumerate() {
                            *slot = reader.f32(Segment::System, v.offset + j * 4, "ydr.shader.parameter.vector").ok()?;
                        }
                        Some(out)
                    });
                    parameters.push(ShaderParameter {
                        name,
                        kind: "Vector".into(),
                        texture_name: None,
                        vector,
                    });
                }
                other => {
                    ctx.diag(
                        "ydr_shader_param_type_unsupported",
                        format!("shader {} parameter {name}: type {other} is not texture(0)/vector(1); parameter kept as metadata", hash_label(name_hash)),
                    );
                    parameters.push(ShaderParameter {
                        name,
                        kind: format!("Unknown{other}"),
                        texture_name: None,
                        vector: None,
                    });
                }
            }
        }
    } else if param_count > 0 {
        ctx.diag(
            "ydr_shader_params_missing",
            format!("shader {}: {param_count} parameters declared but parameter array pointer is null", hash_label(name_hash)),
        );
    }

    Some((
        Material {
            name: hash_label(name_hash),
            shader_file: Some(hash_label(file_hash)),
            // Render-bucket field is not proven; not claimed.
            render_bucket: None,
            parameters,
        },
        info,
    ))
}

fn parse_geometry(
    ctx: &mut Ctx,
    base: usize,
    shader_index: Option<u32>,
    model_bounds: Bounds,
) -> Option<Geometry> {
    let reader = ctx.reader;
    let vb = match opt_sys_ptr(&reader, base + 0x18, "ydr.geometry.vertex_buffer") {
        Ok(Some(v)) => v,
        Ok(None) => {
            ctx.diag("ydr_geometry_no_vertex_buffer", format!("geometry @0x{base:x}: vertex buffer pointer is null"));
            return None;
        }
        Err(e) => return ctx.fail(e),
    };
    let ib = match opt_sys_ptr(&reader, base + 0x38, "ydr.geometry.index_buffer") {
        Ok(v) => v,
        Err(e) => return ctx.fail(e),
    };
    let declared_indices = reader.u32(Segment::System, base + 0x58, "ydr.geometry.index_count").unwrap_or(0);
    let declared_vertices = reader.u16(Segment::System, base + 0x60, "ydr.geometry.vertex_count").unwrap_or(0) as u32;
    let declared_stride = reader.u32(Segment::System, base + 0x70, "ydr.geometry.stride").unwrap_or(0);

    let vb_stride = reader.u32(Segment::System, vb + 0x08, "ydr.vertex_buffer.stride").unwrap_or(0);
    let vb_count = reader.u32(Segment::System, vb + 0x18, "ydr.vertex_buffer.count").unwrap_or(0);
    let vb_data = match any_ptr(&reader, vb + 0x20, "ydr.vertex_buffer.data") {
        Ok(d) => d,
        Err(e) => return ctx.fail(e),
    };
    let decl = match opt_sys_ptr(&reader, vb + 0x30, "ydr.vertex_buffer.declaration") {
        Ok(Some(d)) => d,
        Ok(None) => {
            ctx.diag("ydr_geometry_no_declaration", format!("geometry @0x{base:x}: vertex declaration pointer is null"));
            return None;
        }
        Err(e) => return ctx.fail(e),
    };

    if vb_count != declared_vertices {
        ctx.diag(
            "ydr_vertex_count_mismatch",
            format!("geometry @0x{base:x}: geometry declares {declared_vertices} vertices, vertex buffer declares {vb_count}; using the vertex buffer"),
        );
    }
    if vb_stride != declared_stride {
        ctx.diag(
            "ydr_stride_mismatch",
            format!("geometry @0x{base:x}: geometry stride {declared_stride} != vertex buffer stride {vb_stride}"),
        );
    }
    if vb_count > MAX_VERTICES_PER_GEOMETRY {
        ctx.diag(
            "ydr_vertex_count_over_cap",
            format!("geometry @0x{base:x}: {vb_count} vertices exceeds cap {MAX_VERTICES_PER_GEOMETRY}; geometry skipped"),
        );
        return None;
    }
    if ctx.total_vertices + vb_count as usize > MAX_TOTAL_VERTICES {
        ctx.diag(
            "ydr_total_vertex_cap",
            format!("geometry @0x{base:x}: total vertex cap {MAX_TOTAL_VERTICES} reached; geometry skipped"),
        );
        return None;
    }

    // Declaration: flags + type nibbles -> attribute offsets.
    let decl_flags = reader.u32(Segment::System, decl, "ydr.declaration.flags").unwrap_or(0);
    let decl_stride = reader.u8(Segment::System, decl + 4, "ydr.declaration.stride").unwrap_or(0) as u32;
    let decl_attr_count = reader.u8(Segment::System, decl + 7, "ydr.declaration.attr_count").unwrap_or(0) as u32;
    let types_lo = reader.u32(Segment::System, decl + 8, "ydr.declaration.types").unwrap_or(0) as u64;
    let types_hi = reader.u32(Segment::System, decl + 12, "ydr.declaration.types").unwrap_or(0) as u64;
    let types = types_lo | (types_hi << 32);

    let mut attributes: Vec<String> = Vec::new();
    let mut offsets: Vec<(usize, u32, usize)> = Vec::new(); // (attr index, type, byte offset)
    let mut cursor = 0usize;
    let mut unsupported: Option<String> = None;
    for attr in 0..15usize {
        if decl_flags & (1u32 << attr) == 0 {
            continue;
        }
        let code = ((types >> (4 * attr)) & 0xF) as u32;
        attributes.push(ATTR_NAMES[attr].to_string());
        match type_size(code) {
            Some(size) => {
                offsets.push((attr, code, cursor));
                cursor += size;
            }
            None => {
                unsupported = Some(format!(
                    "attribute {} has unproven declaration type {code}",
                    ATTR_NAMES[attr]
                ));
            }
        }
    }
    if decl_flags & !0x7FFF != 0 {
        unsupported = Some(format!("declaration flags 0x{decl_flags:x} set bits beyond Tangent"));
    }
    if decl_attr_count != attributes.len() as u32 {
        ctx.diag(
            "ydr_declaration_attr_count_mismatch",
            format!("geometry @0x{base:x}: declaration attr count {decl_attr_count} != flags popcount {}", attributes.len()),
        );
    }
    if decl_stride != vb_stride {
        ctx.diag(
            "ydr_declaration_stride_mismatch",
            format!("geometry @0x{base:x}: declaration stride {decl_stride} != vertex buffer stride {vb_stride}"),
        );
    }

    let mut geo = Geometry {
        shader_index,
        layout: format!("binary:flags=0x{decl_flags:x},stride={vb_stride},types=0x{types:016x}"),
        attributes,
        positions: Vec::new(),
        normals: Vec::new(),
        colours0: Vec::new(),
        texcoords0: Vec::new(),
        indices: Vec::new(),
        bounds: model_bounds,
    };

    // Indices (u16) — decoded even if the vertex declaration is
    // unsupported, so counts stay honest.
    if let Some(ib) = ib {
        let ib_count = reader.u32(Segment::System, ib + 0x08, "ydr.index_buffer.count").unwrap_or(0);
        if ib_count != declared_indices {
            ctx.diag(
                "ydr_index_count_mismatch",
                format!("geometry @0x{base:x}: geometry declares {declared_indices} indices, index buffer declares {ib_count}; using the index buffer"),
            );
        }
        if ib_count > MAX_INDICES_PER_GEOMETRY {
            ctx.diag(
                "ydr_index_count_over_cap",
                format!("geometry @0x{base:x}: {ib_count} indices exceeds cap {MAX_INDICES_PER_GEOMETRY}; indices skipped"),
            );
        } else {
            match any_ptr(&reader, ib + 0x10, "ydr.index_buffer.data") {
                Ok(Some(data)) => {
                    match reader.bytes(data.segment, data.offset, ib_count as usize * 2, "ydr.index_buffer.data") {
                        Ok(raw) => {
                            geo.indices = raw
                                .chunks_exact(2)
                                .map(|b| u16::from_le_bytes([b[0], b[1]]) as u32)
                                .collect();
                        }
                        Err(e) => ctx.diagnostics.push(e.to_diagnostic()),
                    }
                }
                Ok(None) => ctx.diag(
                    "ydr_index_data_missing",
                    format!("geometry @0x{base:x}: index buffer data pointer is null"),
                ),
                Err(e) => ctx.diagnostics.push(e.to_diagnostic()),
            }
        }
    } else if declared_indices > 0 {
        ctx.diag(
            "ydr_geometry_no_index_buffer",
            format!("geometry @0x{base:x}: {declared_indices} indices declared but index buffer pointer is null"),
        );
    }
    if let Some(&max_idx) = geo.indices.iter().max() {
        if max_idx >= vb_count && vb_count > 0 {
            ctx.diag(
                "ydr_index_out_of_range",
                format!("geometry @0x{base:x}: index {max_idx} >= vertex count {vb_count}"),
            );
        }
    }

    if let Some(reason) = unsupported {
        ctx.diag(
            "ydr_vertex_declaration_unsupported",
            format!("geometry @0x{base:x}: {reason}; vertices not decoded, indices kept"),
        );
        ctx.total_indices += geo.indices.len();
        return Some(geo);
    }
    if cursor != vb_stride as usize {
        ctx.diag(
            "ydr_declaration_stride_sum_mismatch",
            format!(
                "geometry @0x{base:x}: attribute sizes sum to {cursor}, stride is {vb_stride}; vertices not decoded"
            ),
        );
        ctx.total_indices += geo.indices.len();
        return Some(geo);
    }
    let Some(data) = vb_data else {
        ctx.diag("ydr_vertex_data_missing", format!("geometry @0x{base:x}: vertex data pointer is null"));
        ctx.total_indices += geo.indices.len();
        return Some(geo);
    };
    let raw = match reader.bytes(
        data.segment,
        data.offset,
        vb_count as usize * vb_stride as usize,
        "ydr.vertex_buffer.data",
    ) {
        Ok(raw) => raw,
        Err(e) => {
            ctx.diagnostics.push(e.to_diagnostic());
            ctx.total_indices += geo.indices.len();
            return Some(geo);
        }
    };
    let find = |attr: usize, code: u32| {
        offsets.iter().find(|(a, c, _)| *a == attr && *c == code).map(|(_, _, o)| *o)
    };
    let (pos_o, nor_o, col_o, uv_o) = (find(0, 6), find(3, 6), find(4, 9), find(6, 5));
    let stride = vb_stride as usize;
    let f32_at = |v: usize, off: usize| -> f32 {
        let b = &raw[v * stride + off..v * stride + off + 4];
        f32::from_le_bytes([b[0], b[1], b[2], b[3]])
    };
    let mut non_finite = 0usize;
    for v in 0..vb_count as usize {
        if let Some(o) = pos_o {
            let p = [f32_at(v, o), f32_at(v, o + 4), f32_at(v, o + 8)];
            if !p.iter().all(|c| c.is_finite()) {
                non_finite += 1;
            }
            geo.positions.push(p);
        }
        if let Some(o) = nor_o {
            geo.normals.push([f32_at(v, o), f32_at(v, o + 4), f32_at(v, o + 8)]);
        }
        if let Some(o) = col_o {
            let b = &raw[v * stride + o..v * stride + o + 4];
            // Stored byte order; RGBA vs BGRA is unproven (fixtures
            // are all-white) — see module docs.
            geo.colours0.push([b[0], b[1], b[2], b[3]]);
        }
        if let Some(o) = uv_o {
            geo.texcoords0.push([f32_at(v, o), f32_at(v, o + 4)]);
        }
    }
    if non_finite > 0 {
        ctx.diag(
            "ydr_vertex_non_finite",
            format!("geometry @0x{base:x}: {non_finite} vertices have non-finite positions (kept as stored)"),
        );
    }
    ctx.total_vertices += geo.positions.len();
    ctx.total_indices += geo.indices.len();
    Some(geo)
}

fn parse_model(
    ctx: &mut Ctx,
    base: usize,
    lod: &str,
    shader_count: usize,
) -> Option<DrawableModel> {
    let reader = ctx.reader;
    let geometries = match reader.array_header(
        Segment::System,
        base + 0x08,
        Segment::System,
        MAX_GEOMETRIES_PER_MODEL,
        "ydr.model.geometries",
    ) {
        Ok(h) => h,
        Err(e) => return ctx.fail(e),
    };
    let geo_base = match reader.check_array_bounds(&geometries, 8, "ydr.model.geometries") {
        Ok(b) => b,
        Err(e) => return ctx.fail(e),
    };
    // Model bounding box: min vec4 ptr at +0x18, max vec4 after it.
    let model_bounds = match opt_sys_ptr(&reader, base + 0x18, "ydr.model.bounds") {
        Ok(Some(off)) => Bounds {
            box_min: vec3(&reader, off, "ydr.model.bounds_min").ok(),
            box_max: vec3(&reader, off + 0x10, "ydr.model.bounds_max").ok(),
            sphere_center: None,
            sphere_radius: None,
        },
        _ => Bounds::default(),
    };
    let tail = reader.u32(Segment::System, base + 0x2C, "ydr.model.tail").unwrap_or(0);
    let declared_geo_count = (tail >> 16) & 0xFF;
    if declared_geo_count != geometries.count {
        ctx.diag(
            "ydr_model_geometry_count_mismatch",
            format!(
                "model @0x{base:x} lod={lod}: tail geometry count {declared_geo_count} != array count {}",
                geometries.count
            ),
        );
    }
    // Shader-index array at +0x20: one u16 per geometry, indexing
    // the drawable's shader list. Null/unreadable -> diagnostic and
    // every geometry's index is None; order is never guessed.
    let shader_indices: Option<Vec<u16>> = match opt_sys_ptr(&reader, base + 0x20, "ydr.model.shader_indices") {
        Ok(Some(off)) => match reader.bytes(
            Segment::System,
            off,
            geometries.count as usize * 2,
            "ydr.model.shader_indices",
        ) {
            Ok(raw) => Some(
                raw.chunks_exact(2)
                    .map(|b| u16::from_le_bytes([b[0], b[1]]))
                    .collect(),
            ),
            Err(e) => {
                ctx.diagnostics.push(e.to_diagnostic());
                ctx.diag(
                    "ydr_model_shader_index_array_unreadable",
                    format!(
                        "model @0x{base:x} lod={lod}: shader-index array ({} geometries) is not readable; material association unknown",
                        geometries.count
                    ),
                );
                None
            }
        },
        Ok(None) => {
            if geometries.count > 0 {
                ctx.diag(
                    "ydr_model_shader_index_array_missing",
                    format!(
                        "model @0x{base:x} lod={lod}: shader-index array pointer at +0x20 is null for {} geometries; material association unknown",
                        geometries.count
                    ),
                );
            }
            None
        }
        Err(e) => {
            ctx.diagnostics.push(e.to_diagnostic());
            ctx.diag(
                "ydr_model_shader_index_array_unreadable",
                format!(
                    "model @0x{base:x} lod={lod}: shader-index array pointer at +0x20 is invalid; material association unknown"
                ),
            );
            None
        }
    };
    let mut geos = Vec::new();
    for gi in 0..geometries.count as usize {
        let geo_ptr = match reader.ptr(Segment::System, geo_base + gi * 8, Segment::System, "ydr.model.geometries[i]") {
            Ok(p) => p.offset,
            Err(e) => {
                ctx.diagnostics.push(e.to_diagnostic());
                continue;
            }
        };
        let shader_index = match &shader_indices {
            Some(indices) => {
                let stored = indices[gi] as usize;
                if stored < shader_count {
                    Some(stored as u32)
                } else {
                    ctx.diag(
                        "ydr_geometry_shader_index_out_of_range",
                        format!("model @0x{base:x} lod={lod} geometry {gi}: stored shader index {stored} but only {shader_count} shaders; material association unknown"),
                    );
                    None
                }
            }
            // Model-level diagnostic already emitted above.
            None => None,
        };
        if let Some(geo) = parse_geometry(ctx, geo_ptr, shader_index, model_bounds.clone()) {
            geos.push(geo);
        }
    }
    Some(DrawableModel {
        lod: lod.to_string(),
        // Byte +0x2D is zero on every fixture/corpus model; a
        // nonzero value is reported as skin presence, bone index
        // is not claimed.
        has_skin: (tail >> 8) & 0xFF != 0,
        bone_index: None,
        geometries: geos,
    })
}

/// Parse a binary YDR v165 payload into detailed records. Structural
/// failures are diagnostics inside the result, never panics.
pub fn parse_ydr_binary_detailed(name: &str, data: &[u8]) -> YdrBinary {
    let (header, payload) = match decompress_rsc7(data) {
        Ok(v) => v,
        Err(d) => return YdrBinary::failed(0, vec![d]),
    };
    if header.version != YDR_PROVEN_VERSION {
        return YdrBinary::failed(
            header.version,
            vec![Diagnostic::new(
                "ydr_version_unproven",
                format!(
                    "{name}: YDR version {} is not proven (only v{YDR_PROVEN_VERSION} decoded); not force-parsed",
                    header.version
                ),
            )],
        );
    }
    let segments = match Segments::split(&header, &payload) {
        Ok(s) => s,
        Err(e) => return YdrBinary::failed(header.version, vec![e.to_diagnostic()]),
    };
    let mut ctx = Ctx {
        reader: Reader::new(segments),
        diagnostics: Vec::new(),
        total_vertices: 0,
        total_indices: 0,
    };
    let reader = ctx.reader;
    if segments.system.len() < 0xD0 {
        ctx.diag(
            "ydr_root_truncated",
            format!("{name}: system segment {} bytes is smaller than the 0xD0 drawable root", segments.system.len()),
        );
        let mut out = YdrBinary::failed(header.version, ctx.diagnostics);
        out.system_bytes = segments.system.len();
        out.graphics_bytes = segments.graphics.len();
        return out;
    }

    let drawable_name = opt_sys_ptr(&reader, 0xA8, "ydr.name")
        .ok()
        .flatten()
        .and_then(|off| {
            reader
                .cstring(VirtualPtr { segment: Segment::System, offset: off }, "ydr.name")
                .ok()
        })
        .filter(|n| !n.is_empty());
    let bounds = Bounds {
        sphere_center: vec3(&reader, 0x20, "ydr.bounds.sphere_center").ok(),
        sphere_radius: reader.f32(Segment::System, 0x2C, "ydr.bounds.sphere_radius").ok(),
        box_min: vec3(&reader, 0x30, "ydr.bounds.box_min").ok(),
        box_max: vec3(&reader, 0x40, "ydr.bounds.box_max").ok(),
    };
    let mut lod_distances = [0f32; 4];
    for (i, slot) in lod_distances.iter_mut().enumerate() {
        *slot = reader.f32(Segment::System, 0x70 + i * 4, "ydr.lod_distances").unwrap_or(0.0);
    }
    let has_skeleton = matches!(opt_sys_ptr(&reader, 0x18, "ydr.skeleton"), Ok(Some(_)));
    let lights_count = reader
        .array_header(Segment::System, 0xB0, Segment::System, 65_535, "ydr.lights")
        .map(|h| h.count)
        .unwrap_or(0);

    // Shader group: embedded textures + shaders.
    let mut materials = Vec::new();
    let mut shader_infos = Vec::new();
    let mut embedded_textures = Vec::new();
    match opt_sys_ptr(&reader, 0x10, "ydr.shader_group") {
        Ok(Some(sg)) => {
            match opt_sys_ptr(&reader, sg + 0x08, "ydr.shader_group.texture_dictionary") {
                Ok(Some(td)) => {
                    embedded_textures =
                        parse_texture_dictionary(&reader, td, &mut ctx.diagnostics);
                }
                Ok(None) => {}
                Err(e) => ctx.diagnostics.push(e.to_diagnostic()),
            }
            match reader.array_header(
                Segment::System,
                sg + 0x10,
                Segment::System,
                MAX_SHADERS,
                "ydr.shader_group.shaders",
            ) {
                Ok(array) => match reader.check_array_bounds(&array, 8, "ydr.shader_group.shaders") {
                    Ok(base) => {
                        for i in 0..array.count as usize {
                            match reader.ptr(
                                Segment::System,
                                base + i * 8,
                                Segment::System,
                                "ydr.shader_group.shaders[i]",
                            ) {
                                Ok(p) => {
                                    if let Some((material, info)) = parse_shader(&mut ctx, p.offset) {
                                        materials.push(material);
                                        shader_infos.push(info);
                                    }
                                }
                                Err(e) => ctx.diagnostics.push(e.to_diagnostic()),
                            }
                        }
                    }
                    Err(e) => ctx.diagnostics.push(e.to_diagnostic()),
                },
                Err(e) => ctx.diagnostics.push(e.to_diagnostic()),
            }
        }
        Ok(None) => ctx.diag("ydr_no_shader_group", format!("{name}: shader group pointer is null")),
        Err(e) => ctx.diagnostics.push(e.to_diagnostic()),
    }

    // LOD models.
    let mut models = Vec::new();
    for (lod_idx, lod) in ["High", "Med", "Low", "Vlow"].iter().enumerate() {
        let array_ptr = match opt_sys_ptr(&reader, 0x50 + lod_idx * 8, "ydr.lod_models") {
            Ok(p) => p,
            Err(e) => {
                ctx.diagnostics.push(e.to_diagnostic());
                None
            }
        };
        let Some(array_ptr) = array_ptr else { continue };
        let array = match reader.array_header(
            Segment::System,
            array_ptr,
            Segment::System,
            MAX_MODELS_PER_LOD,
            "ydr.lod_models.array",
        ) {
            Ok(a) => a,
            Err(e) => {
                ctx.diagnostics.push(e.to_diagnostic());
                continue;
            }
        };
        let base = match reader.check_array_bounds(&array, 8, "ydr.lod_models.array") {
            Ok(b) => b,
            Err(e) => {
                ctx.diagnostics.push(e.to_diagnostic());
                continue;
            }
        };
        for i in 0..array.count as usize {
            match reader.ptr(Segment::System, base + i * 8, Segment::System, "ydr.lod_models[i]") {
                Ok(p) => {
                    if let Some(model) = parse_model(&mut ctx, p.offset, lod, materials.len()) {
                        models.push(model);
                    }
                }
                Err(e) => ctx.diagnostics.push(e.to_diagnostic()),
            }
        }
    }
    // Embedded bounds reference.
    let mut bounds_ref = None;
    let mut bounds_node = None;
    match opt_sys_ptr(&reader, 0xC8, "ydr.bounds") {
        Ok(Some(off)) => {
            let type_raw = reader.u32(Segment::System, off + 0x10, "ydr.bounds.type").unwrap_or(0);
            let reference = YdrBoundsRef {
                offset: off,
                type_raw,
                box_max: vec3(&reader, off + 0x20, "ydr.bounds.box_max").unwrap_or([0.0; 3]),
                box_min: vec3(&reader, off + 0x30, "ydr.bounds.box_min").unwrap_or([0.0; 3]),
                sphere_center: vec3(&reader, off + 0x50, "ydr.bounds.sphere_center").unwrap_or([0.0; 3]),
                sphere_radius: reader.f32(Segment::System, off + 0x14, "ydr.bounds.sphere_radius").unwrap_or(0.0),
                material_index: reader.u8(Segment::System, off + 0x4C, "ydr.bounds.material").unwrap_or(0) as u32,
            };
            if type_raw == 3 {
                // Box: proven field-for-field against the XML pair.
                bounds_node = Some(Box::new(BoundsNode {
                    node_type: "Box".into(),
                    bounds: Bounds {
                        box_min: Some(reference.box_min),
                        box_max: Some(reference.box_max),
                        sphere_center: Some(reference.sphere_center),
                        sphere_radius: Some(reference.sphere_radius),
                    },
                    material_index: Some(reference.material_index),
                    room_id: None,
                    vertices: Vec::new(),
                    polygons: Vec::new(),
                    children: Vec::new(),
                }));
            } else {
                ctx.diag(
                    "ydr_bounds_type_undecoded",
                    format!(
                        "embedded bounds type {type_raw} at system 0x{off:x} is referenced but its inner structure is not decoded yet (only Box type 3 is proven); collision not reconstructed"
                    ),
                );
            }
            bounds_ref = Some(reference);
        }
        Ok(None) => {}
        Err(e) => ctx.diagnostics.push(e.to_diagnostic()),
    }

    let drawable = Drawable {
        name: drawable_name,
        bounds,
        materials,
        embedded_textures: embedded_textures.iter().map(|t| t.to_texture_info()).collect(),
        models,
        bounds_node,
    };
    YdrBinary {
        version: header.version,
        system_bytes: segments.system.len(),
        graphics_bytes: segments.graphics.len(),
        drawable: Some(drawable),
        embedded_textures,
        shaders: shader_infos,
        bounds_ref,
        lod_distances,
        lights_count,
        has_skeleton,
        total_vertices: ctx.total_vertices,
        total_indices: ctx.total_indices,
        diagnostics: ctx.diagnostics,
        graphics: segments.graphics.to_vec(),
    }
}

/// Deep-parse entry point: binary YDR into the existing model
/// structs. PARTIALLY_SUPPORTED when real geometry was decoded
/// (shader names are hashes, Colour0 byte order and non-Box bounds
/// remain unproven), HEADER_ONLY otherwise.
pub fn parse_ydr_binary(name: &str, data: &[u8]) -> DeepParse {
    let detailed = parse_ydr_binary_detailed(name, data);
    let provenance = Provenance::file(name, data.len());
    let mut diagnostics = detailed.diagnostics.clone();
    match detailed.drawable {
        Some(drawable) if detailed.total_vertices > 0 => {
            diagnostics.push(Diagnostic::new(
                "ydr_binary_decoded",
                format!(
                    "binary YDR v{} decoded (provenance: binary RSC7): {} vertices, {} indices, {} shaders, {} embedded textures, system {} + graphics {} bytes; shader/parameter names are joaat hashes unless proven, Colour0 byte order unproven",
                    detailed.version,
                    detailed.total_vertices,
                    detailed.total_indices,
                    detailed.shaders.len(),
                    detailed.embedded_textures.len(),
                    detailed.system_bytes,
                    detailed.graphics_bytes
                ),
            ));
            DeepParse {
                status: SupportStatus::PartiallySupported,
                resource: ParsedResource::Drawable(drawable),
                provenance,
                diagnostics,
            }
        }
        _ => DeepParse {
            status: SupportStatus::HeaderOnly,
            resource: ParsedResource::Undecoded { label: name.to_string() },
            provenance,
            diagnostics,
        },
    }
}
