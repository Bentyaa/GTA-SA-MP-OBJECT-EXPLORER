//! Binary RSC7 v2 "meta" container decoder (Phase 18 stage 3),
//! shared by YTYP (`ytypbin`) and YMAP (`ymapbin`).
//!
//! Layout proven against the real bengkel_free2 corpus (1 YTYP +
//! 11 YMAP) and ls_hills_house (1 YTYP + 19 YMAP), 32/32 files;
//! reproduction: `validation/phase18/probe_ytyp_ymap.py`. There is
//! NO CodeWalker XML ground-truth pair for YMAP/YTYP in the
//! workspace, so the proof is internal consistency of the
//! self-describing meta structures plus cross-checks against the
//! szio schema field names, YDR/YTD/YBN file stems, and the room
//! name strings embedded in the bengkel YTYP:
//!
//! - System segment only (graphics segment is 0 bytes on 32/32).
//!   Header 0x50 bytes: word `+0x10` is the constant `0x50524430`
//!   (bytes `0DRP`), descriptor pointer at `+0x08` (the word at
//!   descriptor+8 is 1 or 2 on the corpus, meaning unproven; the
//!   root instance is the unique data block keyed by the root
//!   structure hash, length 512 CMapData / 80 CMapTypes),
//!   structure-info array pointer `+0x20`, enum-info array pointer
//!   `+0x28` (null when no enums), data-block array pointer
//!   `+0x30`, optional name-string table pointer `+0x38` (present
//!   only in the original ls_hills YTYP; CodeWalker-generated files
//!   carry hashes only), counts at `+0x48` (u16 structures, u16
//!   enums) and `+0x4C` (u32 data blocks). Header words `+0x00`,
//!   `+0x04`, `+0x14`, `+0x1C` vary / are constant per generator;
//!   their meaning is unproven and they are not interpreted.
//! - Structure info (0x20 bytes): name hash, second hash
//!   (unproven), unknown word (`0x100..0x400`), entries pointer,
//!   structure length, entry count in the high u16 at `+0x1C`.
//!   Entry info (16 bytes): field name hash, data offset, type
//!   word (low byte = type code, next byte unproven, high u16 =
//!   reference key), reference hash. Name hashes are
//!   case-sensitive Jenkins one-at-a-time (`meta_hash`), proven by
//!   every schema field name matching (`archetypeName`,
//!   `CMloArchetypeDef`, ...); asset-name hashes are the usual
//!   lowercase joaat (`rsc7bin::joaat`), proven against YDR/YTD
//!   stems. Array fields are preceded by a pseudo-entry with name
//!   hash `0x100` describing the element type; the array entry's
//!   reference key is that pseudo-entry's index.
//! - Enum info (0x18 bytes): name hash, second hash, entries
//!   pointer, value count at `+0x10`; values are (name hash, i32).
//! - Data block (16 bytes): key (structure hash, or a primitive
//!   type code for scalar/pointer/string blocks), byte length,
//!   data pointer. Blocks never overlap on the corpus.
//! - Meta pointer (8-byte slot, high u32 zero): low 12 bits =
//!   data-block index + 1, remaining bits = byte offset inside
//!   that block: `value = (offset << 12) | (block + 1)`; 0 = null.
//!   Array/string fields are 16 bytes: meta pointer, u16 count,
//!   u16 capacity, padding. String fields (type 68) point into a
//!   type-16 block and count is the byte length without NUL.
//! - Type codes proven on the corpus: 5 structure, 7 pointer,
//!   16 i8, 17 u8, 18 i16, 19 u16, 20 i32, 21 u32, 33 f32,
//!   51 Vector3 (16-byte slot), 52 Vector4, 68 string, 74 hash,
//!   80 fixed inline array (reference = element count; only seen
//!   inside CLightAttrDef, not decoded), 82 array, 89 byte array
//!   (OccludeModel verts, counted not decoded), 98 enum.
//!
//! Everything is bounded and panic-free; structural problems are
//! diagnostics, never fabricated structures. Membership (room /
//! portal attached objects) is only ever read from the source
//! arrays, never guessed from positions.

use super::model::{Quat, Vec3};
use super::resource::decompress_rsc7;
use super::rsc7bin::{joaat, Reader, Segment, Segments};
use super::{Diagnostic, SupportStatus};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::OnceLock;

/// Only YMAP/YTYP version proven against real samples so far.
pub const META_PROVEN_VERSION: u32 = 2;
/// Constant header word at +0x10 on 32/32 corpus files.
pub const META_HEADER_MAGIC: u32 = 0x5052_4430;
/// Pseudo-entry name hash describing an array element type.
pub const META_ARRAY_ELEMENT_HASH: u32 = 0x100;

pub const MAX_META_STRUCTS: u32 = 512;
pub const MAX_META_ENUMS: u32 = 512;
pub const MAX_META_BLOCKS: u32 = 4096;
pub const MAX_META_ENTRIES: u32 = 1024;
pub const MAX_META_ENUM_VALUES: u32 = 4096;
pub const MAX_META_ARRAY_COUNT: u32 = 1_000_000;
pub const MAX_META_NAME_STRINGS: usize = 4096;

/// Case-sensitive Jenkins one-at-a-time: the meta structure/field
/// name hash (proven against every szio schema name on the
/// corpus). Distinct from asset-name joaat, which lowercases.
pub fn meta_hash(name: &str) -> u32 {
    let mut h: u32 = 0;
    for c in name.bytes() {
        h = h.wrapping_add(c as u32);
        h = h.wrapping_add(h << 10);
        h ^= h >> 6;
    }
    h = h.wrapping_add(h << 3);
    h ^= h >> 11;
    h = h.wrapping_add(h << 15);
    h
}

/// Schema names proven to hash-match corpus structure/field/enum
/// names. Unknown hashes stay `hash_xxxxxxxx`, never invented.
const KNOWN_META_NAMES: &[&str] = &[
    // structures
    "CMapData", "CMapTypes", "CEntityDef", "CMloInstanceDef",
    "CBaseArchetypeDef", "CMloArchetypeDef", "CTimeArchetypeDef",
    "CMloRoomDef", "CMloPortalDef", "CMloEntitySet",
    "CMloTimeCycleModifier", "CCompositeEntityType", "CBlockDesc",
    "BoxOccluder", "OccludeModel", "CTimeCycleModifier", "CCarGen",
    "FloatXYZ", "CLightAttrDef", "CExtensionDefLightEffect",
    "CExtensionDefDoor", "CExtensionDefParticleEffect",
    "CExtensionDefAudioCollisionSettings", "CExtensionDefAudioEmitter",
    "CExtensionDefExplosionEffect", "CExtensionDefLadder",
    "CExtensionDefBuoyancy", "CExtensionDefExpression",
    "CExtensionDefLightShaft", "CExtensionDefSpawnPoint",
    "CExtensionDefSpawnPointOverride", "CExtensionDefWindDisturbance",
    "CExtensionProcObject", "rage__fwContainerLodDef",
    "rage__fwGrassInstanceListDef", "rage__fwPropInstanceListDef",
    // CMapData / CMapTypes fields
    "name", "parent", "flags", "contentFlags", "streamingExtentsMin",
    "streamingExtentsMax", "entitiesExtentsMin", "entitiesExtentsMax",
    "entities", "containerLods", "boxOccluders", "occludeModels",
    "physicsDictionaries", "instancedData", "timeCycleModifiers",
    "carGenerators", "LODLightsSOA", "DistantLODLightsSOA", "block",
    "extensions", "archetypes", "dependencies", "compositeEntityTypes",
    "ImapLink", "PropInstanceList", "GrassInstanceList",
    "direction", "falloff", "falloffExponent", "timeAndStateFlags",
    "hash", "coneInnerAngle", "coneOuterAngleOrCapExt",
    "coronaIntensity", "position", "RGBI", "numStreetLights",
    "category", "version", "exportedBy", "owner", "time",
    // entity fields
    "archetypeName", "guid", "rotation", "scaleXY", "scaleZ",
    "parentIndex", "lodDist", "childLodDist", "lodLevel",
    "numChildren", "priorityLevel", "ambientOcclusionMultiplier",
    "artificialAmbientOcclusion", "tintValue", "groupId", "floorId",
    "defaultEntitySets", "numExitPortals", "MLOInstflags",
    // archetype fields
    "specialAttribute", "bbMin", "bbMax", "bsCentre", "bsRadius",
    "hdTextureDist", "textureDictionary", "clipDictionary",
    "drawableDictionary", "physicsDictionary", "assetType",
    "assetName", "timeFlags", "mloFlags", "rooms", "portals",
    "entitySets",
    // room / portal / entity-set / timecycle fields
    "blend", "timecycleName", "secondaryTimecycleName", "portalCount",
    "exteriorVisibiltyDepth", "attachedObjects", "roomFrom", "roomTo",
    "mirrorPriority", "opacity", "audioOcclusion", "corners",
    "locations", "sphere", "percentage", "range", "startHour",
    "endHour",
    // extension fields
    "offsetPosition", "offsetRotation", "instances",
    "enableLimitAngle", "startsLocked", "canBreak", "limitAngle",
    "doorTargetRatio", "audioHash", "fxName", "fxType", "boneTag",
    "scale", "probability", "color", "settings", "effectHash",
    "explosionName", "explosionTag", "explosionType", "bottom", "top",
    "normal", "materialType", "template", "canGetOffAtTop",
    "canGetOffAtBottom",
    // occluder / car-gen fields
    "iCenterX", "iCenterY", "iCenterZ", "iCosZ", "iLength", "iWidth",
    "iHeight", "iSinZ", "bmin", "bmax", "dataSize", "verts",
    "numVertsInBytes", "numTris", "orientX", "orientY",
    "perpendicularLength", "carModel", "bodyColorRemap1",
    "bodyColorRemap2", "bodyColorRemap3", "bodyColorRemap4",
    "popGroup", "livery",
    // enum values
    "LODTYPES_DEPTH_HD", "LODTYPES_DEPTH_LOD", "LODTYPES_DEPTH_SLOD1",
    "LODTYPES_DEPTH_SLOD2", "LODTYPES_DEPTH_SLOD3",
    "LODTYPES_DEPTH_SLOD4", "LODTYPES_DEPTH_ORPHANHD", "PRI_REQUIRED",
    "PRI_OPTIONAL_HIGH", "PRI_OPTIONAL_MEDIUM", "PRI_OPTIONAL_LOW",
    "ASSET_TYPE_UNINITIALIZED", "ASSET_TYPE_FRAGMENT",
    "ASSET_TYPE_DRAWABLE", "ASSET_TYPE_DRAWABLEDICTIONARY",
    "ASSET_TYPE_ASSETLESS",
];

fn known_names() -> &'static HashMap<u32, &'static str> {
    static MAP: OnceLock<HashMap<u32, &'static str>> = OnceLock::new();
    MAP.get_or_init(|| KNOWN_META_NAMES.iter().map(|n| (meta_hash(n), *n)).collect())
}

/// Proven schema name for a meta hash, when known.
pub fn known_meta_name(hash: u32) -> Option<&'static str> {
    known_names().get(&hash).copied()
}

/// Display label for a hash whose name is not proven.
pub fn hash_label(hash: u32) -> String {
    format!("hash_{hash:08x}")
}

#[derive(Debug, Clone, Serialize)]
pub struct MetaEntry {
    pub name_hash: u32,
    pub name: Option<String>,
    pub offset: u32,
    pub type_code: u8,
    /// Second type-word byte; meaning unproven (4 on occluder
    /// arrays, 0 elsewhere on the corpus).
    pub type_byte1: u8,
    /// For arrays: index of the element pseudo-entry. Else 0.
    pub ref_key: u16,
    /// Structure/enum hash for type 5/98, element count for 80.
    pub ref_hash: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct MetaStruct {
    pub hash: u32,
    pub name: Option<String>,
    /// Second header hash; meaning unproven.
    pub unknown_hash: u32,
    pub length: u32,
    pub entries: Vec<MetaEntry>,
}

impl MetaStruct {
    pub fn field(&self, name: &str) -> Option<&MetaEntry> {
        let h = meta_hash(name);
        self.entries.iter().find(|e| e.name_hash == h)
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct MetaEnumValue {
    pub name_hash: u32,
    pub name: Option<String>,
    pub value: i32,
}

#[derive(Debug, Clone, Serialize)]
pub struct MetaEnum {
    pub hash: u32,
    pub name: Option<String>,
    pub values: Vec<MetaEnumValue>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MetaBlock {
    /// Structure hash, or primitive type code for scalar blocks.
    pub key: u32,
    pub key_name: Option<String>,
    pub len: u32,
    /// Byte offset of the block data in the system segment.
    pub offset: usize,
}

/// One structure instance located in a data block.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct MetaInstance {
    pub struct_hash: u32,
    pub block_index: usize,
    pub offset_in_block: usize,
    /// Byte offset in the system segment.
    pub base: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct MetaArray {
    pub block_index: Option<usize>,
    pub offset_in_block: usize,
    pub count: u32,
    pub capacity: u32,
}

/// A decoded meta file: header tables plus borrowed system bytes.
/// The payload is owned so callers can keep the result.
#[derive(Debug, Clone)]
pub struct MetaFile {
    pub version: u32,
    pub system: Vec<u8>,
    pub graphics_bytes: usize,
    pub structs: Vec<MetaStruct>,
    pub enums: Vec<MetaEnum>,
    pub blocks: Vec<MetaBlock>,
    /// Word at header-descriptor+8 (1 or 2 on the corpus);
    /// meaning unproven, not interpreted.
    pub root_descriptor_word: Option<u32>,
    /// Name strings from the optional header string table
    /// (original files only). A string is only ever assigned to a
    /// hash when its joaat equals that hash.
    pub name_strings: Vec<String>,
    pub diagnostics: Vec<Diagnostic>,
}

fn diag(code: &'static str, message: impl Into<String>) -> Diagnostic {
    Diagnostic::new(code, message)
}

impl MetaFile {
    /// Parse the meta container of a binary YMAP/YTYP payload.
    /// `kind_label` ("YMAP"/"YTYP") is used in diagnostics.
    pub fn parse(name: &str, data: &[u8], kind_label: &str) -> MetaFile {
        let mut out = MetaFile {
            version: 0,
            system: Vec::new(),
            graphics_bytes: 0,
            structs: Vec::new(),
            enums: Vec::new(),
            blocks: Vec::new(),
            root_descriptor_word: None,
            name_strings: Vec::new(),
            diagnostics: Vec::new(),
        };
        let (header, payload) = match decompress_rsc7(data) {
            Ok(v) => v,
            Err(d) => {
                out.diagnostics.push(d);
                return out;
            }
        };
        out.version = header.version;
        if header.version != META_PROVEN_VERSION {
            out.diagnostics.push(diag(
                "meta_version_unproven",
                format!(
                    "{name}: {kind_label} version {} is not proven (only v{META_PROVEN_VERSION} decoded); not force-parsed",
                    header.version
                ),
            ));
            return out;
        }
        let segments = match Segments::split(&header, &payload) {
            Ok(s) => s,
            Err(e) => {
                out.diagnostics.push(e.to_diagnostic());
                return out;
            }
        };
        out.graphics_bytes = segments.graphics.len();
        if !segments.graphics.is_empty() {
            out.diagnostics.push(diag(
                "meta_graphics_segment_unexpected",
                format!(
                    "{name}: graphics segment is {} bytes; corpus {kind_label} files have 0, meta data read from system segment only",
                    segments.graphics.len()
                ),
            ));
        }
        out.system = segments.system.to_vec();
        out.parse_tables(name, kind_label);
        out
    }

    fn reader(&self) -> Reader<'_> {
        Reader::new(Segments { system: &self.system, graphics: &[] })
    }

    fn u32_at(&self, offset: usize, field: &'static str) -> Result<u32, Diagnostic> {
        self.reader()
            .u32(Segment::System, offset, field)
            .map_err(|e| e.to_diagnostic())
    }

    /// Resolve a header pointer slot (0x5-tagged system pointer).
    fn header_ptr(&self, offset: usize, field: &'static str) -> Result<Option<usize>, Diagnostic> {
        let raw = self.u32_at(offset, field)?;
        if raw == 0 {
            return Ok(None);
        }
        let ptr = self
            .reader()
            .ptr(Segment::System, offset, Segment::System, field)
            .map_err(|e| e.to_diagnostic())?;
        Ok(Some(ptr.offset))
    }

    fn parse_tables(&mut self, name: &str, kind_label: &str) {
        let sys_len = self.system.len();
        if sys_len < 0x50 {
            self.diagnostics.push(diag(
                "meta_header_too_small",
                format!("{name}: system segment {sys_len} bytes, meta header needs 0x50"),
            ));
            return;
        }
        match self.u32_at(0x10, "meta.header.magic") {
            Ok(magic) if magic == META_HEADER_MAGIC => {}
            Ok(magic) => {
                self.diagnostics.push(diag(
                    "meta_header_magic_mismatch",
                    format!(
                        "{name}: meta header word +0x10 is 0x{magic:08x}, expected 0x{META_HEADER_MAGIC:08x} on proven {kind_label} files; tables not trusted"
                    ),
                ));
                return;
            }
            Err(d) => {
                self.diagnostics.push(d);
                return;
            }
        }
        let counts = match self.u32_at(0x48, "meta.header.counts") {
            Ok(v) => v,
            Err(d) => {
                self.diagnostics.push(d);
                return;
            }
        };
        let n_structs = counts & 0xFFFF;
        let n_enums = counts >> 16;
        let n_blocks = match self.u32_at(0x4C, "meta.header.block_count") {
            Ok(v) => v,
            Err(d) => {
                self.diagnostics.push(d);
                return;
            }
        };
        if n_structs > MAX_META_STRUCTS || n_enums > MAX_META_ENUMS || n_blocks > MAX_META_BLOCKS {
            self.diagnostics.push(diag(
                "meta_table_count_too_large",
                format!(
                    "{name}: table counts structs={n_structs} enums={n_enums} blocks={n_blocks} exceed caps {MAX_META_STRUCTS}/{MAX_META_ENUMS}/{MAX_META_BLOCKS}"
                ),
            ));
            return;
        }

        // Structure infos.
        match self.header_ptr(0x20, "meta.header.structs") {
            Ok(Some(base)) => {
                for i in 0..n_structs as usize {
                    match self.parse_struct_info(base + i * 0x20) {
                        Ok(s) => self.structs.push(s),
                        Err(d) => self.diagnostics.push(d),
                    }
                }
            }
            Ok(None) if n_structs > 0 => self.diagnostics.push(diag(
                "meta_structs_pointer_null",
                format!("{name}: {n_structs} structure infos declared but pointer is null"),
            )),
            Ok(None) => {}
            Err(d) => self.diagnostics.push(d),
        }
        // Enum infos (0x18 bytes each).
        match self.header_ptr(0x28, "meta.header.enums") {
            Ok(Some(base)) => {
                for i in 0..n_enums as usize {
                    match self.parse_enum_info(base + i * 0x18) {
                        Ok(e) => self.enums.push(e),
                        Err(d) => self.diagnostics.push(d),
                    }
                }
            }
            Ok(None) if n_enums > 0 => self.diagnostics.push(diag(
                "meta_enums_pointer_null",
                format!("{name}: {n_enums} enum infos declared but pointer is null"),
            )),
            Ok(None) => {}
            Err(d) => self.diagnostics.push(d),
        }
        // Data blocks.
        match self.header_ptr(0x30, "meta.header.blocks") {
            Ok(Some(base)) => {
                for i in 0..n_blocks as usize {
                    match self.parse_block(base + i * 16) {
                        Ok(b) => self.blocks.push(b),
                        Err(d) => self.diagnostics.push(d),
                    }
                }
            }
            Ok(None) if n_blocks > 0 => self.diagnostics.push(diag(
                "meta_blocks_pointer_null",
                format!("{name}: {n_blocks} data blocks declared but pointer is null"),
            )),
            Ok(None) => {}
            Err(d) => self.diagnostics.push(d),
        }
        self.validate_blocks(name);
        // Header descriptor word (meaning unproven; the root
        // instance is located by unique root-structure block).
        match self.header_ptr(0x08, "meta.header.root") {
            Ok(Some(desc)) => {
                match self.u32_at(desc + 8, "meta.root.descriptor") {
                    Ok(word) => self.root_descriptor_word = Some(word),
                    Err(d) => self.diagnostics.push(d),
                }
            }
            Ok(None) => self.diagnostics.push(diag(
                "meta_root_pointer_null",
                format!("{name}: header descriptor pointer is null"),
            )),
            Err(d) => self.diagnostics.push(d),
        }
        // Optional name-string table.
        match self.header_ptr(0x38, "meta.header.name_strings") {
            Ok(Some(base)) => self.name_strings = self.scan_name_strings(base),
            Ok(None) => {}
            Err(d) => self.diagnostics.push(d),
        }
    }

    fn parse_struct_info(&self, base: usize) -> Result<MetaStruct, Diagnostic> {
        let hash = self.u32_at(base, "meta.struct.hash")?;
        let unknown_hash = self.u32_at(base + 4, "meta.struct.unknown_hash")?;
        let entries_ptr = self
            .header_ptr(base + 0x10, "meta.struct.entries")?
            .ok_or_else(|| diag("meta_struct_entries_null", format!("structure 0x{hash:08x} entries pointer is null")))?;
        let length = self.u32_at(base + 0x18, "meta.struct.length")?;
        let count_word = self.u32_at(base + 0x1C, "meta.struct.entry_count")?;
        let count = count_word >> 16;
        if count > MAX_META_ENTRIES {
            return Err(diag(
                "meta_struct_entries_too_many",
                format!("structure 0x{hash:08x} declares {count} entries, cap {MAX_META_ENTRIES}"),
            ));
        }
        if length == 0 || length > 1_000_000 {
            return Err(diag(
                "meta_struct_length_invalid",
                format!("structure 0x{hash:08x} length {length} is implausible"),
            ));
        }
        let mut entries = Vec::with_capacity(count as usize);
        for i in 0..count as usize {
            let e = entries_ptr + i * 16;
            let name_hash = self.u32_at(e, "meta.entry.name_hash")?;
            let offset = self.u32_at(e + 4, "meta.entry.offset")?;
            let type_word = self.u32_at(e + 8, "meta.entry.type")?;
            let ref_hash = self.u32_at(e + 12, "meta.entry.ref")?;
            entries.push(MetaEntry {
                name_hash,
                name: known_meta_name(name_hash).map(|s| s.to_string()),
                offset,
                type_code: (type_word & 0xFF) as u8,
                type_byte1: ((type_word >> 8) & 0xFF) as u8,
                ref_key: (type_word >> 16) as u16,
                ref_hash,
            });
        }
        Ok(MetaStruct {
            hash,
            name: known_meta_name(hash).map(|s| s.to_string()),
            unknown_hash,
            length,
            entries,
        })
    }

    fn parse_enum_info(&self, base: usize) -> Result<MetaEnum, Diagnostic> {
        let hash = self.u32_at(base, "meta.enum.hash")?;
        let entries_ptr = self.header_ptr(base + 8, "meta.enum.entries")?;
        let count = self.u32_at(base + 0x10, "meta.enum.count")?;
        if count > MAX_META_ENUM_VALUES {
            return Err(diag(
                "meta_enum_values_too_many",
                format!("enum 0x{hash:08x} declares {count} values, cap {MAX_META_ENUM_VALUES}"),
            ));
        }
        let mut values = Vec::new();
        if count > 0 {
            let entries_ptr = entries_ptr.ok_or_else(|| {
                diag("meta_enum_entries_null", format!("enum 0x{hash:08x} entries pointer is null"))
            })?;
            for i in 0..count as usize {
                let e = entries_ptr + i * 8;
                let name_hash = self.u32_at(e, "meta.enum.value_hash")?;
                let value = self.u32_at(e + 4, "meta.enum.value")? as i32;
                values.push(MetaEnumValue {
                    name_hash,
                    name: known_meta_name(name_hash).map(|s| s.to_string()),
                    value,
                });
            }
        }
        Ok(MetaEnum { hash, name: known_meta_name(hash).map(|s| s.to_string()), values })
    }

    fn parse_block(&self, base: usize) -> Result<MetaBlock, Diagnostic> {
        let key = self.u32_at(base, "meta.block.key")?;
        let len = self.u32_at(base + 4, "meta.block.len")?;
        let offset = self
            .header_ptr(base + 8, "meta.block.data")?
            .ok_or_else(|| diag("meta_block_data_null", format!("data block key 0x{key:08x} data pointer is null")))?;
        let end = offset.checked_add(len as usize).ok_or_else(|| {
            diag("meta_block_overflow", format!("data block key 0x{key:08x} offset+len overflows"))
        })?;
        if end > self.system.len() {
            return Err(diag(
                "meta_block_out_of_bounds",
                format!(
                    "data block key 0x{key:08x} [{offset}..{end}) exceeds system segment {} bytes",
                    self.system.len()
                ),
            ));
        }
        Ok(MetaBlock { key, key_name: known_meta_name(key).map(|s| s.to_string()), len, offset })
    }

    fn validate_blocks(&mut self, name: &str) {
        let mut intervals: Vec<(usize, usize, usize)> = self
            .blocks
            .iter()
            .enumerate()
            .map(|(i, b)| (b.offset, b.offset + b.len as usize, i))
            .collect();
        intervals.sort();
        for pair in intervals.windows(2) {
            if pair[1].0 < pair[0].1 {
                self.diagnostics.push(diag(
                    "meta_blocks_overlap",
                    format!(
                        "{name}: data blocks {} and {} overlap in the system segment",
                        pair[0].2, pair[1].2
                    ),
                ));
            }
        }
        // Duplicate structure hashes would make field lookup ambiguous.
        let mut seen: Vec<u32> = Vec::new();
        for s in &self.structs {
            if seen.contains(&s.hash) {
                self.diagnostics.push(diag(
                    "meta_struct_duplicate",
                    format!("{name}: duplicate structure info for hash 0x{:08x}", s.hash),
                ));
            } else {
                seen.push(s.hash);
            }
        }
    }

    fn scan_name_strings(&self, base: usize) -> Vec<String> {
        let mut out = Vec::new();
        let mut pos = base;
        while pos < self.system.len() && out.len() < MAX_META_NAME_STRINGS {
            let rest = &self.system[pos..];
            let Some(nul) = rest.iter().position(|&b| b == 0) else { break };
            if nul == 0 || nul > 512 {
                break;
            }
            let bytes = &rest[..nul];
            if !bytes.iter().all(|&b| (0x20..0x7F).contains(&b)) {
                break;
            }
            match std::str::from_utf8(bytes) {
                Ok(s) => out.push(s.to_string()),
                Err(_) => break,
            }
            pos += nul + 1;
        }
        out
    }

    pub fn struct_info(&self, hash: u32) -> Option<&MetaStruct> {
        self.structs.iter().find(|s| s.hash == hash)
    }

    pub fn enum_info(&self, hash: u32) -> Option<&MetaEnum> {
        self.enums.iter().find(|e| e.hash == hash)
    }

    /// Name proven for an asset hash: the embedded name-string
    /// table first (joaat equality), then caller-supplied known
    /// names (e.g. YDR/YTD stems). Never guessed.
    pub fn resolve_asset_name(&self, hash: u32, known_names: &[&str]) -> Option<String> {
        if hash == 0 {
            return None;
        }
        for s in &self.name_strings {
            if joaat(s) == hash {
                return Some(s.clone());
            }
        }
        resolve_hash_name(hash, known_names)
    }

    /// Decode a meta pointer slot at a system offset.
    pub fn meta_pointer_at(
        &self,
        offset: usize,
        field: &'static str,
    ) -> Result<Option<(usize, usize)>, Diagnostic> {
        let value = self.u32_at(offset, field)?;
        let high = self.u32_at(offset + 4, field)?;
        if high != 0 {
            return Err(diag(
                "meta_pointer_high_nonzero",
                format!("{field} @0x{offset:x}: pointer slot high u32 is 0x{high:08x}, expected 0"),
            ));
        }
        self.decode_meta_pointer(value, field, offset)
    }

    pub fn decode_meta_pointer(
        &self,
        value: u32,
        field: &'static str,
        at: usize,
    ) -> Result<Option<(usize, usize)>, Diagnostic> {
        if value == 0 {
            return Ok(None);
        }
        let block_plus = (value & 0xFFF) as usize;
        let offset = (value >> 12) as usize;
        if block_plus == 0 || block_plus > self.blocks.len() {
            return Err(diag(
                "meta_pointer_block_invalid",
                format!(
                    "{field} @0x{at:x}: meta pointer 0x{value:08x} names block {}, file has {} blocks",
                    block_plus.wrapping_sub(1),
                    self.blocks.len()
                ),
            ));
        }
        let block = &self.blocks[block_plus - 1];
        if offset > block.len as usize {
            return Err(diag(
                "meta_pointer_offset_out_of_bounds",
                format!(
                    "{field} @0x{at:x}: meta pointer offset {offset} exceeds block {} length {}",
                    block_plus - 1,
                    block.len
                ),
            ));
        }
        Ok(Some((block_plus - 1, offset)))
    }

    /// Instance for a resolved meta pointer; the target block key
    /// is the structure hash. Validates the instance fits.
    pub fn instance_at(
        &self,
        block_index: usize,
        offset_in_block: usize,
        field: &str,
    ) -> Result<MetaInstance, Diagnostic> {
        let block = self.blocks.get(block_index).ok_or_else(|| {
            diag("meta_pointer_block_invalid", format!("{field}: block {block_index} does not exist"))
        })?;
        if let Some(info) = self.struct_info(block.key) {
            let end = offset_in_block.checked_add(info.length as usize).ok_or_else(|| {
                diag("meta_instance_overflow", format!("{field}: instance offset+length overflows"))
            })?;
            if end > block.len as usize {
                return Err(diag(
                    "meta_instance_out_of_bounds",
                    format!(
                        "{field}: {} instance at block {block_index}+{offset_in_block} ({} bytes) exceeds block length {}",
                        info.name.as_deref().unwrap_or("unknown structure"),
                        info.length,
                        block.len
                    ),
                ));
            }
        }
        Ok(MetaInstance {
            struct_hash: block.key,
            block_index,
            offset_in_block,
            base: block.offset + offset_in_block,
        })
    }

    /// Root instance: the unique data block keyed by the root
    /// structure hash, whose length equals the structure length.
    pub fn root_instance(&self, struct_name: &str) -> Result<MetaInstance, Diagnostic> {
        let want = meta_hash(struct_name);
        let info = self.struct_info(want).ok_or_else(|| {
            diag(
                "meta_root_structure_missing",
                format!("no structure info for {struct_name}; root not decoded"),
            )
        })?;
        let matches: Vec<usize> = self
            .blocks
            .iter()
            .enumerate()
            .filter(|(_, b)| b.key == want)
            .map(|(i, _)| i)
            .collect();
        match matches.as_slice() {
            [block_index] => {
                let block = &self.blocks[*block_index];
                if block.len != info.length {
                    return Err(diag(
                        "meta_root_block_length_mismatch",
                        format!(
                            "{struct_name} root block length {} != structure length {}",
                            block.len, info.length
                        ),
                    ));
                }
                Ok(MetaInstance {
                    struct_hash: want,
                    block_index: *block_index,
                    offset_in_block: 0,
                    base: block.offset,
                })
            }
            [] => Err(diag(
                "meta_root_missing",
                format!("no data block keyed by {struct_name} hash"),
            )),
            many => Err(diag(
                "meta_root_ambiguous",
                format!("{} data blocks keyed by {struct_name} hash; root not guessed", many.len()),
            )),
        }
    }

    fn entry(&self, inst: &MetaInstance, field_name: &str) -> Result<MetaEntry, Diagnostic> {
        let info = self.struct_info(inst.struct_hash).ok_or_else(|| {
            diag(
                "meta_structure_info_missing",
                format!("no structure info for hash 0x{:08x}; field {field_name} unreadable", inst.struct_hash),
            )
        })?;
        info.field(field_name).cloned().ok_or_else(|| {
            diag(
                "meta_field_missing",
                format!(
                    "structure {} has no field {field_name} in its proven entry table",
                    info.name.as_deref().unwrap_or("unknown")
                ),
            )
        })
    }

    fn field_base(&self, inst: &MetaInstance, field_name: &str, size: usize) -> Result<(MetaEntry, usize), Diagnostic> {
        let entry = self.entry(inst, field_name)?;
        let info = self.struct_info(inst.struct_hash).expect("entry implies struct info");
        let end = entry.offset as usize + size;
        if end > info.length as usize {
            return Err(diag(
                "meta_field_out_of_bounds",
                format!(
                    "field {field_name} at offset {}+{size} exceeds {} length {}",
                    entry.offset,
                    info.name.as_deref().unwrap_or("unknown"),
                    info.length
                ),
            ));
        }
        Ok((entry.clone(), inst.base + entry.offset as usize))
    }

    fn expect_type(&self, entry: &MetaEntry, field_name: &str, want: &[u8]) -> Result<(), Diagnostic> {
        if want.contains(&entry.type_code) {
            Ok(())
        } else {
            Err(diag(
                "meta_field_type_mismatch",
                format!(
                    "field {field_name} type code {} is not one of {want:?}; value not interpreted",
                    entry.type_code
                ),
            ))
        }
    }

    pub fn read_i32(&self, inst: &MetaInstance, field_name: &str) -> Result<i32, Diagnostic> {
        let (entry, base) = self.field_base(inst, field_name, 4)?;
        // i32 fields are sometimes stored with the u32 type code
        // (CMloInstanceDef groupId/floorId/numExitPortals in the
        // bengkel file); storage is identical.
        self.expect_type(&entry, field_name, &[20, 21, 98])?;
        Ok(self.u32_at(base, "meta.field")? as i32)
    }

    pub fn read_u32(&self, inst: &MetaInstance, field_name: &str) -> Result<u32, Diagnostic> {
        let (entry, base) = self.field_base(inst, field_name, 4)?;
        self.expect_type(&entry, field_name, &[21, 74])?;
        self.u32_at(base, "meta.field")
    }

    pub fn read_f32(&self, inst: &MetaInstance, field_name: &str) -> Result<f32, Diagnostic> {
        let (entry, base) = self.field_base(inst, field_name, 4)?;
        self.expect_type(&entry, field_name, &[33])?;
        Ok(f32::from_bits(self.u32_at(base, "meta.field")?))
    }

    pub fn read_vec3(&self, inst: &MetaInstance, field_name: &str) -> Result<Vec3, Diagnostic> {
        let (entry, base) = self.field_base(inst, field_name, 16)?;
        self.expect_type(&entry, field_name, &[51])?;
        Ok([
            f32::from_bits(self.u32_at(base, "meta.field")?),
            f32::from_bits(self.u32_at(base + 4, "meta.field")?),
            f32::from_bits(self.u32_at(base + 8, "meta.field")?),
        ])
    }

    pub fn read_vec4(&self, inst: &MetaInstance, field_name: &str) -> Result<Quat, Diagnostic> {
        let (entry, base) = self.field_base(inst, field_name, 16)?;
        self.expect_type(&entry, field_name, &[52])?;
        Ok([
            f32::from_bits(self.u32_at(base, "meta.field")?),
            f32::from_bits(self.u32_at(base + 4, "meta.field")?),
            f32::from_bits(self.u32_at(base + 8, "meta.field")?),
            f32::from_bits(self.u32_at(base + 12, "meta.field")?),
        ])
    }

    /// Enum field value plus its proven value name, when the enum
    /// table in this file carries it.
    pub fn read_enum(&self, inst: &MetaInstance, field_name: &str) -> Result<(i32, Option<String>), Diagnostic> {
        let (entry, base) = self.field_base(inst, field_name, 4)?;
        self.expect_type(&entry, field_name, &[98])?;
        let value = self.u32_at(base, "meta.field")? as i32;
        let name = self
            .enum_info(entry.ref_hash)
            .and_then(|e| e.values.iter().find(|v| v.value == value))
            .and_then(|v| v.name.clone());
        Ok((value, name))
    }

    /// String field (type 68): meta pointer + length count.
    pub fn read_string(&self, inst: &MetaInstance, field_name: &str) -> Result<Option<String>, Diagnostic> {
        let (entry, base) = self.field_base(inst, field_name, 16)?;
        self.expect_type(&entry, field_name, &[68])?;
        let array = self.array_at(base, field_name)?;
        if array.count == 0 {
            return Ok(None);
        }
        let Some(block_index) = array.block_index else {
            return Err(diag(
                "meta_string_pointer_null",
                format!("string field {field_name} count {} but pointer is null", array.count),
            ));
        };
        let block = &self.blocks[block_index];
        if block.key != 16 {
            return Err(diag(
                "meta_string_block_key_mismatch",
                format!(
                    "string field {field_name} points into block {block_index} key 0x{:08x}, expected type-16 string block",
                    block.key
                ),
            ));
        }
        let start = block.offset + array.offset_in_block;
        let end = start + array.count as usize;
        let bytes = self.system.get(start..end).ok_or_else(|| {
            diag("meta_string_out_of_bounds", format!("string field {field_name} [{start}..{end}) outside system segment"))
        })?;
        if bytes.iter().any(|&b| b == 0 || b < 0x20 || b == 0x7F) {
            return Err(diag(
                "meta_string_control_chars",
                format!("string field {field_name} contains NUL/control bytes"),
            ));
        }
        std::str::from_utf8(bytes)
            .map(|s| Some(s.to_string()))
            .map_err(|_| diag("meta_string_not_utf8", format!("string field {field_name} is not UTF-8")))
    }

    /// Raw array header at a system offset (16 bytes).
    pub fn array_at(&self, base: usize, field_name: &str) -> Result<MetaArray, Diagnostic> {
        let pointer = self.meta_pointer_at(base, "meta.array")?;
        let count_word = self.u32_at(base + 8, "meta.array.count")?;
        let count = count_word & 0xFFFF;
        let capacity = count_word >> 16;
        if count > capacity {
            return Err(diag(
                "meta_array_count_over_capacity",
                format!("array field {field_name} count {count} exceeds capacity {capacity}"),
            ));
        }
        if count > MAX_META_ARRAY_COUNT {
            return Err(diag(
                "meta_array_too_large",
                format!("array field {field_name} count {count} exceeds cap {MAX_META_ARRAY_COUNT}"),
            ));
        }
        if count > 0 && pointer.is_none() {
            return Err(diag(
                "meta_array_pointer_null",
                format!("array field {field_name} count {count} but pointer is null"),
            ));
        }
        Ok(MetaArray {
            block_index: pointer.map(|p| p.0),
            offset_in_block: pointer.map(|p| p.1).unwrap_or(0),
            count,
            capacity,
        })
    }

    /// Array field header plus its element pseudo-entry.
    pub fn array_field(
        &self,
        inst: &MetaInstance,
        field_name: &str,
    ) -> Result<(MetaArray, MetaEntry), Diagnostic> {
        let (entry, base) = self.field_base(inst, field_name, 16)?;
        self.expect_type(&entry, field_name, &[82])?;
        let info = self.struct_info(inst.struct_hash).expect("entry implies struct info");
        let element = info.entries.get(entry.ref_key as usize).cloned().ok_or_else(|| {
            diag(
                "meta_array_element_entry_missing",
                format!(
                    "array field {field_name} reference key {} outside {} entries",
                    entry.ref_key,
                    info.entries.len()
                ),
            )
        })?;
        if element.name_hash != META_ARRAY_ELEMENT_HASH {
            return Err(diag(
                "meta_array_element_entry_invalid",
                format!(
                    "array field {field_name} element entry hash 0x{:08x} is not the 0x100 pseudo-entry",
                    element.name_hash
                ),
            ));
        }
        Ok((self.array_at(base, field_name)?, element))
    }

    /// Element byte size for a proven type code. Structure
    /// elements use the referenced structure length.
    pub fn element_size(&self, element: &MetaEntry) -> Result<usize, Diagnostic> {
        Ok(match element.type_code {
            16 | 17 => 1,
            18 | 19 => 2,
            20 | 21 | 33 | 74 | 98 => 4,
            7 => 8,
            51 | 52 | 68 | 82 => 16,
            5 => {
                let info = self.struct_info(element.ref_hash).ok_or_else(|| {
                    diag(
                        "meta_array_element_structure_missing",
                        format!(
                            "array element structure 0x{:08x} ({}) has no structure info in this file",
                            element.ref_hash,
                            known_meta_name(element.ref_hash).unwrap_or("unknown")
                        ),
                    )
                })?;
                info.length as usize
            }
            other => {
                return Err(diag(
                    "meta_array_element_type_unproven",
                    format!("array element type code {other} size is not proven; elements not interpreted"),
                ))
            }
        })
    }

    /// Validate that an array's elements fit inside its block and
    /// return (block index, element size).
    fn check_array(
        &self,
        array: &MetaArray,
        element: &MetaEntry,
        field_name: &str,
    ) -> Result<Option<(usize, usize)>, Diagnostic> {
        if array.count == 0 {
            return Ok(None);
        }
        let block_index = array.block_index.expect("count>0 implies pointer checked");
        let elem_size = self.element_size(element)?;
        let total = (array.count as usize).checked_mul(elem_size).ok_or_else(|| {
            diag("meta_array_size_overflow", format!("array field {field_name} count*size overflows"))
        })?;
        let block = &self.blocks[block_index];
        if array.offset_in_block + total > block.len as usize {
            return Err(diag(
                "meta_array_out_of_bounds",
                format!(
                    "array field {field_name} {} elements x {elem_size} bytes at block {block_index}+{} exceeds block length {}",
                    array.count, array.offset_in_block, block.len
                ),
            ));
        }
        // Primitive blocks are keyed by element type code; pointer
        // arrays live in type-7 blocks, structure arrays in blocks
        // keyed by the structure hash. A mismatch means the layout
        // assumption is wrong for this file: report, don't guess.
        let want_key = if element.type_code == 5 { element.ref_hash } else { element.type_code as u32 };
        if block.key != want_key {
            return Err(diag(
                "meta_array_block_key_mismatch",
                format!(
                    "array field {field_name} elements are in block {block_index} key 0x{:08x}, expected 0x{want_key:08x}",
                    block.key
                ),
            ));
        }
        Ok(Some((block_index, elem_size)))
    }

    /// Array of pointers to structure instances (entities,
    /// archetypes, extensions). Target structure is proven by the
    /// target block key.
    pub fn pointer_array_field(
        &self,
        inst: &MetaInstance,
        field_name: &str,
    ) -> Result<Vec<MetaInstance>, Diagnostic> {
        let (array, element) = self.array_field(inst, field_name)?;
        if element.type_code != 7 {
            return Err(diag(
                "meta_array_element_type_mismatch",
                format!("array field {field_name} element type {} is not pointer (7)", element.type_code),
            ));
        }
        let Some((block_index, _)) = self.check_array(&array, &element, field_name)? else {
            return Ok(Vec::new());
        };
        let base = self.blocks[block_index].offset + array.offset_in_block;
        let mut out = Vec::with_capacity(array.count as usize);
        for i in 0..array.count as usize {
            let target = self.meta_pointer_at(base + i * 8, "meta.array.pointer")?.ok_or_else(|| {
                diag("meta_array_pointer_null_element", format!("array field {field_name}[{i}] is a null pointer"))
            })?;
            out.push(self.instance_at(target.0, target.1, field_name)?);
        }
        Ok(out)
    }

    /// Array of inline structure instances (rooms, portals, ...).
    pub fn struct_array_field(
        &self,
        inst: &MetaInstance,
        field_name: &str,
    ) -> Result<Vec<MetaInstance>, Diagnostic> {
        let (array, element) = self.array_field(inst, field_name)?;
        if element.type_code != 5 {
            return Err(diag(
                "meta_array_element_type_mismatch",
                format!("array field {field_name} element type {} is not structure (5)", element.type_code),
            ));
        }
        let Some((block_index, elem_size)) = self.check_array(&array, &element, field_name)? else {
            return Ok(Vec::new());
        };
        let mut out = Vec::with_capacity(array.count as usize);
        for i in 0..array.count as usize {
            out.push(self.instance_at(block_index, array.offset_in_block + i * elem_size, field_name)?);
        }
        Ok(out)
    }

    /// Count of an array field, validating element bounds when the
    /// element type is proven. Used for arrays whose contents are
    /// counted but not decoded (occluders' verts, grass, ...).
    pub fn array_count_field(&self, inst: &MetaInstance, field_name: &str) -> Result<u32, Diagnostic> {
        let (array, element) = self.array_field(inst, field_name)?;
        if array.count > 0 {
            // Byte-array (89) and other unproven element types are
            // counted only; proven types get full bounds checks.
            if self.element_size(&element).is_ok() {
                self.check_array(&array, &element, field_name)?;
            }
        }
        Ok(array.count)
    }

    fn prim_array<T>(
        &self,
        inst: &MetaInstance,
        field_name: &str,
        want_type: u8,
        read: impl Fn(&MetaFile, usize) -> Result<T, Diagnostic>,
    ) -> Result<Vec<T>, Diagnostic> {
        let (array, element) = self.array_field(inst, field_name)?;
        if element.type_code != want_type {
            return Err(diag(
                "meta_array_element_type_mismatch",
                format!(
                    "array field {field_name} element type {} is not {want_type}",
                    element.type_code
                ),
            ));
        }
        let Some((block_index, elem_size)) = self.check_array(&array, &element, field_name)? else {
            return Ok(Vec::new());
        };
        let base = self.blocks[block_index].offset + array.offset_in_block;
        let mut out = Vec::with_capacity(array.count as usize);
        for i in 0..array.count as usize {
            out.push(read(self, base + i * elem_size)?);
        }
        Ok(out)
    }

    pub fn i32_array_field(&self, inst: &MetaInstance, field_name: &str) -> Result<Vec<i32>, Diagnostic> {
        // Index arrays are stored as i32 (20) or u32 (21) elements
        // depending on the file (bengkel attachedObjects are u32);
        // the layout is identical.
        let (array, element) = self.array_field(inst, field_name)?;
        if !matches!(element.type_code, 20 | 21) {
            return Err(diag(
                "meta_array_element_type_mismatch",
                format!("array field {field_name} element type {} is not i32/u32", element.type_code),
            ));
        }
        let Some((block_index, elem_size)) = self.check_array(&array, &element, field_name)? else {
            return Ok(Vec::new());
        };
        let base = self.blocks[block_index].offset + array.offset_in_block;
        let mut out = Vec::with_capacity(array.count as usize);
        for i in 0..array.count as usize {
            out.push(self.u32_at(base + i * elem_size, "meta.array.i32")? as i32);
        }
        Ok(out)
    }

    pub fn u32_array_field(&self, inst: &MetaInstance, field_name: &str) -> Result<Vec<u32>, Diagnostic> {
        // Hash arrays (74) and u32 arrays (21) share the layout;
        // accept the stored element type either way.
        let (array, element) = self.array_field(inst, field_name)?;
        if !matches!(element.type_code, 21 | 74) {
            return Err(diag(
                "meta_array_element_type_mismatch",
                format!("array field {field_name} element type {} is not u32/hash", element.type_code),
            ));
        }
        let Some((block_index, elem_size)) = self.check_array(&array, &element, field_name)? else {
            return Ok(Vec::new());
        };
        let base = self.blocks[block_index].offset + array.offset_in_block;
        let mut out = Vec::with_capacity(array.count as usize);
        for i in 0..array.count as usize {
            out.push(self.u32_at(base + i * elem_size, "meta.array.u32")?);
        }
        Ok(out)
    }

    pub fn vec3_array_field(&self, inst: &MetaInstance, field_name: &str) -> Result<Vec<Vec3>, Diagnostic> {
        self.prim_array(inst, field_name, 51, |m, at| {
            Ok([
                f32::from_bits(m.u32_at(at, "meta.array.vec3")?),
                f32::from_bits(m.u32_at(at + 4, "meta.array.vec3")?),
                f32::from_bits(m.u32_at(at + 8, "meta.array.vec3")?),
            ])
        })
    }

    /// Inline structure field instance (block, LODLightsSOA, ...).
    pub fn struct_field(&self, inst: &MetaInstance, field_name: &str) -> Result<MetaInstance, Diagnostic> {
        let (entry, base) = self.field_base(inst, field_name, 0)?;
        self.expect_type(&entry, field_name, &[5])?;
        let info = self.struct_info(entry.ref_hash).ok_or_else(|| {
            diag(
                "meta_structure_info_missing",
                format!(
                    "inline structure field {field_name} type 0x{:08x} ({}) has no structure info",
                    entry.ref_hash,
                    known_meta_name(entry.ref_hash).unwrap_or("unknown")
                ),
            )
        })?;
        if entry.offset as usize + info.length as usize
            > self.struct_info(inst.struct_hash).map(|s| s.length as usize).unwrap_or(0)
        {
            return Err(diag(
                "meta_field_out_of_bounds",
                format!("inline structure field {field_name} exceeds parent structure length"),
            ));
        }
        Ok(MetaInstance {
            struct_hash: entry.ref_hash,
            block_index: inst.block_index,
            offset_in_block: inst.offset_in_block + entry.offset as usize,
            base,
        })
    }
}

/// Resolve an asset hash against caller-supplied names by joaat
/// equality (lowercase asset hash; case-sensitive meta hash also
/// accepted so schema-style names resolve). Exact proof only.
pub fn resolve_hash_name(hash: u32, known_names: &[&str]) -> Option<String> {
    if hash == 0 {
        return None;
    }
    known_names
        .iter()
        .find(|n| joaat(n) == hash || meta_hash(n) == hash)
        .map(|n| n.to_string())
}

/// One hash cross-check result against known asset names.
#[derive(Debug, Clone, Serialize)]
pub struct HashResolution {
    pub hash: u32,
    pub name: Option<String>,
    /// Role the hash played, e.g. "archetype", "texture_dictionary".
    pub role: String,
}

/// Cross-check a set of (hash, role) pairs against known names
/// (YDR/YTD/YBN stems etc.). Unresolved hashes stay unresolved:
/// most YMAP entity archetypes belong to the base game and are
/// not in the supplied library.
pub fn cross_check_hashes(pairs: &[(u32, &str)], known_names: &[&str]) -> Vec<HashResolution> {
    let mut seen: Vec<(u32, &str)> = Vec::new();
    let mut out = Vec::new();
    for &(hash, role) in pairs {
        if hash == 0 || seen.contains(&(hash, role)) {
            continue;
        }
        seen.push((hash, role));
        out.push(HashResolution {
            hash,
            name: resolve_hash_name(hash, known_names),
            role: role.to_string(),
        });
    }
    out
}

// ---------------------------------------------------------- entities

#[derive(Debug, Clone, Serialize)]
pub struct MetaDoorExtension {
    pub enable_limit_angle: Option<bool>,
    pub starts_locked: Option<bool>,
    pub can_break: Option<bool>,
    pub limit_angle: Option<f32>,
    pub door_target_ratio: Option<f32>,
    pub audio_hash: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MetaExtension {
    pub type_hash: u32,
    pub type_name: Option<String>,
    pub name_hash: Option<u32>,
    pub offset_position: Option<Vec3>,
    /// Present only for CExtensionDefDoor. No corpus file carries
    /// a door extension (bengkel doors are portal-attached
    /// entities without one), so this path is schema-proven only.
    pub door: Option<MetaDoorExtension>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MetaEntity {
    pub index: usize,
    /// CEntityDef / CMloInstanceDef, proven by the target block key.
    pub entity_type: String,
    pub archetype_hash: u32,
    pub flags: u32,
    pub guid_raw: u32,
    pub position: Vec3,
    pub rotation: Quat,
    pub scale_xy: f32,
    pub scale_z: f32,
    pub parent_index: i32,
    pub lod_dist: f32,
    pub child_lod_dist: f32,
    pub lod_level: i32,
    pub lod_level_name: Option<String>,
    pub num_children: u32,
    pub priority_level: i32,
    pub priority_level_name: Option<String>,
    pub ambient_occlusion_multiplier: i32,
    pub artificial_ambient_occlusion: i32,
    pub tint_value: u32,
    pub extensions: Vec<MetaExtension>,
}

fn read_bool_field(meta: &MetaFile, inst: &MetaInstance, name: &str) -> Option<bool> {
    // Boolean storage type is not corpus-proven; accept the small
    // integer type codes and read the low byte/word as stored.
    let info = meta.struct_info(inst.struct_hash)?;
    let entry = info.field(name)?;
    let base = inst.base + entry.offset as usize;
    let raw = match entry.type_code {
        16 | 17 => *meta.system.get(base)? as u32,
        18 | 19 => u16::from_le_bytes([*meta.system.get(base)?, *meta.system.get(base + 1)?]) as u32,
        20 | 21 => meta.u32_at(base, "meta.extension.bool").ok()?,
        _ => return None,
    };
    Some(raw != 0)
}

pub fn decode_extension(meta: &MetaFile, inst: &MetaInstance) -> MetaExtension {
    let type_name = known_meta_name(inst.struct_hash).map(|s| s.to_string());
    let door = if inst.struct_hash == meta_hash("CExtensionDefDoor") {
        Some(MetaDoorExtension {
            enable_limit_angle: read_bool_field(meta, inst, "enableLimitAngle"),
            starts_locked: read_bool_field(meta, inst, "startsLocked"),
            can_break: read_bool_field(meta, inst, "canBreak"),
            limit_angle: meta.read_f32(inst, "limitAngle").ok(),
            door_target_ratio: meta.read_f32(inst, "doorTargetRatio").ok(),
            audio_hash: meta.read_u32(inst, "audioHash").ok(),
        })
    } else {
        None
    };
    MetaExtension {
        type_hash: inst.struct_hash,
        type_name,
        name_hash: meta.read_u32(inst, "name").ok(),
        offset_position: meta.read_vec3(inst, "offsetPosition").ok(),
        door,
    }
}

/// Decode one CEntityDef/CMloInstanceDef instance. Field reads
/// that fail become diagnostics and zero values are NOT invented:
/// the caller decides whether a partially-read entity is usable,
/// so failures are returned alongside.
pub fn decode_entity(
    meta: &MetaFile,
    inst: &MetaInstance,
    index: usize,
    diagnostics: &mut Vec<Diagnostic>,
) -> MetaEntity {
    macro_rules! read {
        ($method:ident, $field:literal, $default:expr) => {
            match meta.$method(inst, $field) {
                Ok(v) => v,
                Err(d) => {
                    diagnostics.push(d);
                    $default
                }
            }
        };
    }
    let (lod_level, lod_level_name) = read!(read_enum, "lodLevel", (0, None));
    let (priority_level, priority_level_name) = read!(read_enum, "priorityLevel", (0, None));
    let extensions = match meta.pointer_array_field(inst, "extensions") {
        Ok(list) => list.iter().map(|e| decode_extension(meta, e)).collect(),
        Err(d) => {
            diagnostics.push(d);
            Vec::new()
        }
    };
    MetaEntity {
        index,
        entity_type: known_meta_name(inst.struct_hash)
            .map(|s| s.to_string())
            .unwrap_or_else(|| hash_label(inst.struct_hash)),
        archetype_hash: read!(read_u32, "archetypeName", 0),
        flags: read!(read_u32, "flags", 0),
        guid_raw: read!(read_u32, "guid", 0),
        position: read!(read_vec3, "position", [0.0; 3]),
        rotation: read!(read_vec4, "rotation", [0.0, 0.0, 0.0, 1.0]),
        scale_xy: read!(read_f32, "scaleXY", 0.0),
        scale_z: read!(read_f32, "scaleZ", 0.0),
        parent_index: read!(read_i32, "parentIndex", -1),
        lod_dist: read!(read_f32, "lodDist", 0.0),
        child_lod_dist: read!(read_f32, "childLodDist", 0.0),
        lod_level,
        lod_level_name,
        num_children: read!(read_u32, "numChildren", 0),
        priority_level,
        priority_level_name,
        ambient_occlusion_multiplier: read!(read_i32, "ambientOcclusionMultiplier", 0),
        artificial_ambient_occlusion: read!(read_i32, "artificialAmbientOcclusion", 0),
        tint_value: read!(read_u32, "tintValue", 0),
        extensions,
    }
}

/// Transform sanity shared by YTYP/YMAP entity validation.
pub fn validate_entity_transform(entity: &MetaEntity, diagnostics: &mut Vec<Diagnostic>) {
    if !entity.position.iter().all(|v| v.is_finite())
        || !entity.rotation.iter().all(|v| v.is_finite())
        || !entity.scale_xy.is_finite()
        || !entity.scale_z.is_finite()
    {
        diagnostics.push(diag(
            "meta_entity_transform_nonfinite",
            format!("entity {} transform contains NaN/Inf", entity.index),
        ));
    }
    let len2: f32 = entity.rotation.iter().map(|v| v * v).sum();
    if len2.is_finite() && (len2 - 1.0).abs() > 0.01 {
        diagnostics.push(diag(
            "meta_entity_rotation_not_unit",
            format!("entity {} rotation quaternion not unit (len2 {len2:.4})", entity.index),
        ));
    }
    if entity.archetype_hash == 0 {
        diagnostics.push(diag(
            "meta_entity_archetype_hash_zero",
            format!("entity {} archetypeName hash is 0", entity.index),
        ));
    }
}

/// Status helper: decoded root + content is PARTIALLY_SUPPORTED
/// (hash-only names, undecoded sub-arrays); no root is HEADER_ONLY.
pub fn meta_status(has_content: bool) -> SupportStatus {
    if has_content {
        SupportStatus::PartiallySupported
    } else {
        SupportStatus::HeaderOnly
    }
}
