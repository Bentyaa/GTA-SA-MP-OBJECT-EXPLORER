//! Deep CodeWalker/Sollumz XML parsing (P13-2). No XML dependency is
//! available, so a small bounded pull parser builds an element tree;
//! per-root extractors then read only structures proven against the
//! real samples in Bent's workspace (Sollumz + szio test assets).
//! Unknown elements/attributes are ignored with diagnostics where
//! they would otherwise silently lose geometry.

use super::model::*;
use super::{Diagnostic, Provenance, SupportStatus};

const MAX_XML_BYTES: usize = 256 * 1024 * 1024;
const MAX_DEPTH: usize = 128;
const MAX_NODES: usize = 2_000_000;
const MAX_VERTICES: usize = 4_000_000;
const MAX_INDICES: usize = 12_000_000;

#[derive(Debug, Clone, Default)]
pub struct XmlNode {
    pub tag: String,
    pub attrs: Vec<(String, String)>,
    pub text: String,
    pub children: Vec<XmlNode>,
}

impl XmlNode {
    pub fn attr(&self, name: &str) -> Option<&str> {
        self.attrs.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
    pub fn child(&self, tag: &str) -> Option<&XmlNode> {
        self.children.iter().find(|c| c.tag == tag)
    }
    pub fn children_named<'a>(&'a self, tag: &'a str) -> impl Iterator<Item = &'a XmlNode> + 'a {
        self.children.iter().filter(move |c| c.tag == tag)
    }
    /// Case-insensitive child lookup (CMapData uses camelCase,
    /// Drawable uses PascalCase, CMapTypes mixes both).
    pub fn child_ci(&self, tag: &str) -> Option<&XmlNode> {
        self.children.iter().find(|c| c.tag.eq_ignore_ascii_case(tag))
    }
    pub fn text_trimmed(&self) -> &str {
        self.text.trim()
    }
}

fn unescape(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        let tail = &rest[i..];
        let Some(end) = tail.find(';').filter(|e| *e <= 10) else {
            out.push('&');
            rest = &tail[1..];
            continue;
        };
        match &tail[1..end] {
            "amp" => out.push('&'),
            "lt" => out.push('<'),
            "gt" => out.push('>'),
            "quot" => out.push('"'),
            "apos" => out.push('\''),
            other => {
                if let Some(num) = other.strip_prefix("#x").or_else(|| other.strip_prefix("#X")) {
                    if let Ok(n) = u32::from_str_radix(num, 16) {
                        if let Some(c) = char::from_u32(n) { out.push(c); }
                    }
                } else if let Some(num) = other.strip_prefix('#') {
                    if let Ok(n) = num.parse::<u32>() {
                        if let Some(c) = char::from_u32(n) { out.push(c); }
                    }
                } else {
                    out.push_str(&tail[..=end]);
                }
            }
        }
        rest = &tail[end + 1..];
    }
    out.push_str(rest);
    out
}

/// Parse XML into a bounded element tree. Errors are diagnostics.
pub fn parse_xml(data: &[u8]) -> Result<XmlNode, Diagnostic> {
    if data.len() > MAX_XML_BYTES {
        return Err(Diagnostic::new("xml_too_large", format!("XML {} bytes exceeds cap", data.len())));
    }
    let text = std::str::from_utf8(data)
        .map_err(|_| Diagnostic::new("xml_not_utf8", "XML payload is not valid UTF-8"))?;
    let text = text.trim_start_matches('\u{feff}');
    let bytes = text.as_bytes();
    let mut pos = 0usize;
    let mut nodes = 0usize;
    // Stack of open elements; root is pushed first when found.
    let mut stack: Vec<XmlNode> = Vec::new();
    let mut root: Option<XmlNode> = None;
    while pos < bytes.len() {
        if bytes[pos] == b'<' {
            if text[pos..].starts_with("<!--") {
                pos = text[pos..].find("-->").map(|i| pos + i + 3)
                    .ok_or_else(|| Diagnostic::new("xml_malformed", "unterminated comment"))?;
            } else if text[pos..].starts_with("<?") {
                pos = text[pos..].find("?>").map(|i| pos + i + 2)
                    .ok_or_else(|| Diagnostic::new("xml_malformed", "unterminated processing instruction"))?;
            } else if text[pos..].starts_with("<![CDATA[") {
                let end = text[pos..].find("]]>")
                    .ok_or_else(|| Diagnostic::new("xml_malformed", "unterminated CDATA"))?;
                if let Some(top) = stack.last_mut() {
                    top.text.push_str(&text[pos + 9..pos + end]);
                }
                pos += end + 3;
            } else if text[pos..].starts_with("<!") {
                pos = text[pos..].find('>').map(|i| pos + i + 1)
                    .ok_or_else(|| Diagnostic::new("xml_malformed", "unterminated declaration"))?;
            } else if text[pos..].starts_with("</") {
                let end = text[pos..].find('>')
                    .ok_or_else(|| Diagnostic::new("xml_malformed", "unterminated closing tag"))?;
                let name = text[pos + 2..pos + end].trim().to_string();
                let node = stack.pop()
                    .ok_or_else(|| Diagnostic::new("xml_malformed", format!("closing </{name}> with no open element")))?;
                if node.tag != name {
                    return Err(Diagnostic::new("xml_malformed",
                        format!("mismatched tags: <{}> closed by </{name}>", node.tag)));
                }
                match stack.last_mut() {
                    Some(parent) => parent.children.push(node),
                    None => {
                        if root.is_some() {
                            return Err(Diagnostic::new("xml_malformed", "multiple root elements"));
                        }
                        root = Some(node);
                    }
                }
                pos += end + 1;
            } else {
                // Opening or self-closing tag.
                let end = find_tag_end(text, pos)
                    .ok_or_else(|| Diagnostic::new("xml_malformed", "unterminated opening tag"))?;
                let inner = &text[pos + 1..end];
                let self_closing = inner.trim_end().ends_with('/');
                let inner = if self_closing { inner.trim_end().trim_end_matches('/') } else { inner };
                let node = parse_open_tag(inner)?;
                nodes += 1;
                if nodes > MAX_NODES {
                    return Err(Diagnostic::new("xml_too_many_nodes", "XML node cap exceeded"));
                }
                if self_closing {
                    match stack.last_mut() {
                        Some(parent) => parent.children.push(node),
                        None => {
                            if root.is_some() {
                                return Err(Diagnostic::new("xml_malformed", "multiple root elements"));
                            }
                            root = Some(node);
                        }
                    }
                } else {
                    if stack.len() >= MAX_DEPTH {
                        return Err(Diagnostic::new("xml_too_deep", "XML depth cap exceeded"));
                    }
                    stack.push(node);
                }
                pos = end + 1;
            }
        } else {
            let next = text[pos..].find('<').map(|i| pos + i).unwrap_or(bytes.len());
            if let Some(top) = stack.last_mut() {
                top.text.push_str(&unescape(&text[pos..next]));
            }
            pos = next;
        }
    }
    if !stack.is_empty() {
        return Err(Diagnostic::new("xml_malformed", format!("unclosed element <{}>", stack.last().unwrap().tag)));
    }
    root.ok_or_else(|| Diagnostic::new("xml_malformed", "no root element"))
}

fn find_tag_end(text: &str, pos: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    let mut quote: Option<u8> = None;
    let mut i = pos + 1;
    while i < bytes.len() {
        match (quote, bytes[i]) {
            (Some(q), b) if b == q => quote = None,
            (None, b'"') | (None, b'\'') => quote = Some(bytes[i]),
            (None, b'>') => return Some(i),
            _ => {}
        }
        i += 1;
    }
    None
}

fn parse_open_tag(inner: &str) -> Result<XmlNode, Diagnostic> {
    let inner = inner.trim();
    let mut parts = inner.splitn(2, |c: char| c.is_whitespace());
    let tag = parts.next().unwrap_or("").to_string();
    if tag.is_empty() {
        return Err(Diagnostic::new("xml_malformed", "empty tag name"));
    }
    let mut node = XmlNode { tag, ..Default::default() };
    let mut rest = parts.next().unwrap_or("").trim();
    while !rest.is_empty() {
        let eq = rest.find('=')
            .ok_or_else(|| Diagnostic::new("xml_malformed", format!("attribute without value in <{}>", node.tag)))?;
        let name = rest[..eq].trim().to_string();
        let after = rest[eq + 1..].trim_start();
        let quote = after.chars().next()
            .filter(|c| *c == '"' || *c == '\'')
            .ok_or_else(|| Diagnostic::new("xml_malformed", "attribute value not quoted"))?;
        let value_end = after[1..].find(quote)
            .ok_or_else(|| Diagnostic::new("xml_malformed", "unterminated attribute value"))?;
        node.attrs.push((name, unescape(&after[1..1 + value_end])));
        rest = after[1 + value_end + 1..].trim();
    }
    Ok(node)
}

// ---------- scalar helpers ----------

fn f32_attr(node: &XmlNode, name: &str) -> Option<f32> {
    node.attr(name)?.trim().parse().ok()
}
fn value_f32(node: Option<&XmlNode>) -> Option<f32> {
    let n = node?;
    f32_attr(n, "value").or_else(|| n.text_trimmed().parse().ok())
}
fn value_u32(node: Option<&XmlNode>) -> Option<u32> {
    let n = node?;
    n.attr("value").and_then(|v| v.trim().parse().ok())
        .or_else(|| n.text_trimmed().parse().ok())
}
fn vec3_attr(node: Option<&XmlNode>) -> Option<Vec3> {
    let n = node?;
    Some([f32_attr(n, "x")?, f32_attr(n, "y")?, f32_attr(n, "z")?])
}
fn child_text(node: &XmlNode, tag: &str) -> Option<String> {
    node.child_ci(tag).map(|c| c.text_trimmed().to_string()).filter(|s| !s.is_empty())
}
fn bounds_of(node: &XmlNode) -> Bounds {
    Bounds {
        box_min: vec3_attr(node.child_ci("BoundingBoxMin").or_else(|| node.child_ci("BoxMin"))),
        box_max: vec3_attr(node.child_ci("BoundingBoxMax").or_else(|| node.child_ci("BoxMax"))),
        sphere_center: vec3_attr(node.child_ci("BoundingSphereCenter").or_else(|| node.child_ci("SphereCenter"))),
        sphere_radius: value_f32(node.child_ci("BoundingSphereRadius").or_else(|| node.child_ci("SphereRadius"))),
    }
}

// ---------- per-root extractors ----------

/// Vertex attribute widths (in whitespace-separated tokens) proven
/// from Sollumz/szio samples: GTAV1 layout children name the
/// attributes in order. Unknown attribute = geometry kept as counts
/// only via diagnostic, never misaligned data.
fn attribute_width(name: &str) -> Option<usize> {
    match name {
        "Position" | "Normal" => Some(3),
        "Colour0" | "Colour1" | "Tangent" | "BlendWeights" | "BlendIndices" => Some(4),
        "TexCoord0" | "TexCoord1" | "TexCoord2" | "TexCoord3" | "TexCoord4"
        | "TexCoord5" | "TexCoord6" | "TexCoord7" => Some(2),
        _ => None,
    }
}

fn parse_geometry(node: &XmlNode, diagnostics: &mut Vec<Diagnostic>) -> Geometry {
    let mut geo = Geometry {
        shader_index: value_u32(node.child_ci("ShaderIndex")),
        layout: String::new(),
        attributes: Vec::new(),
        positions: Vec::new(),
        normals: Vec::new(),
        colours0: Vec::new(),
        texcoords0: Vec::new(),
        indices: Vec::new(),
        bounds: bounds_of(node),
    };
    if let Some(ib) = node.child_ci("IndexBuffer").and_then(|b| b.child_ci("Data")) {
        let mut bad = 0usize;
        for tok in ib.text.split_whitespace() {
            if geo.indices.len() >= MAX_INDICES {
                diagnostics.push(Diagnostic::new("index_cap", "index buffer truncated at cap"));
                break;
            }
            match tok.parse::<u32>() {
                Ok(v) => geo.indices.push(v),
                Err(_) => bad += 1,
            }
        }
        if bad > 0 {
            diagnostics.push(Diagnostic::new("index_tokens_invalid", format!("{bad} non-integer index tokens skipped")));
        }
    }
    let Some(vb) = node.child_ci("VertexBuffer") else { return geo };
    if let Some(layout) = vb.child_ci("Layout") {
        geo.layout = layout.attr("type").unwrap_or("").to_string();
        geo.attributes = layout.children.iter().map(|c| c.tag.clone()).collect();
    }
    let widths: Option<Vec<usize>> = geo.attributes.iter().map(|a| attribute_width(a)).collect();
    let Some(widths) = widths else {
        diagnostics.push(Diagnostic::new("vertex_layout_unknown",
            format!("unknown vertex attribute in layout {:?}; vertex data not decoded", geo.attributes)));
        return geo;
    };
    let stride: usize = widths.iter().sum();
    let Some(data) = vb.child_ci("Data") else { return geo };
    let tokens: Vec<&str> = data.text.split_whitespace().collect();
    if stride == 0 || tokens.len() % stride != 0 {
        diagnostics.push(Diagnostic::new("vertex_data_misaligned",
            format!("{} tokens not divisible by stride {stride}", tokens.len())));
        return geo;
    }
    let count = tokens.len() / stride;
    if count > MAX_VERTICES {
        diagnostics.push(Diagnostic::new("vertex_cap", "vertex buffer exceeds cap; not decoded"));
        return geo;
    }
    // Offsets of the attributes we materialise.
    let mut offsets: Vec<usize> = Vec::new();
    let mut acc = 0;
    for w in &widths { offsets.push(acc); acc += w; }
    let find = |name: &str| geo.attributes.iter().position(|a| a == name).map(|i| offsets[i]);
    let (pos_o, nor_o, col_o, uv_o) = (find("Position"), find("Normal"), find("Colour0"), find("TexCoord0"));
    let num = |i: usize| tokens[i].parse::<f32>().unwrap_or(f32::NAN);
    let mut non_finite = 0usize;
    for v in 0..count {
        let base = v * stride;
        if let Some(o) = pos_o {
            let p = [num(base + o), num(base + o + 1), num(base + o + 2)];
            if !p.iter().all(|c| c.is_finite()) { non_finite += 1; }
            geo.positions.push(p);
        }
        if let Some(o) = nor_o {
            geo.normals.push([num(base + o), num(base + o + 1), num(base + o + 2)]);
        }
        if let Some(o) = col_o {
            let c = |i: usize| tokens[base + o + i].parse::<f32>().unwrap_or(0.0).clamp(0.0, 255.0) as u8;
            geo.colours0.push([c(0), c(1), c(2), c(3)]);
        }
        if let Some(o) = uv_o {
            geo.texcoords0.push([num(base + o), num(base + o + 1)]);
        }
    }
    if non_finite > 0 {
        diagnostics.push(Diagnostic::new("vertex_non_finite", format!("{non_finite} vertices have non-finite positions")));
    }
    if let Some(&max_idx) = geo.indices.iter().max() {
        if !geo.positions.is_empty() && (max_idx as usize) >= geo.positions.len() {
            diagnostics.push(Diagnostic::new("index_out_of_range",
                format!("index {max_idx} >= vertex count {}", geo.positions.len())));
        }
    }
    geo
}

fn parse_texture_info(node: &XmlNode) -> TextureInfo {
    TextureInfo {
        name: child_text(node, "Name").unwrap_or_default(),
        width: value_u32(node.child_ci("Width")),
        height: value_u32(node.child_ci("Height")),
        mip_levels: value_u32(node.child_ci("MipLevels")),
        format: child_text(node, "Format"),
        file_name: child_text(node, "FileName"),
        usage: child_text(node, "Usage"),
    }
}

fn parse_drawable(node: &XmlNode, diagnostics: &mut Vec<Diagnostic>) -> Drawable {
    let mut drawable = Drawable {
        name: child_text(node, "Name"),
        bounds: bounds_of(node),
        materials: Vec::new(),
        embedded_textures: Vec::new(),
        models: Vec::new(),
        bounds_node: None,
    };
    if let Some(sg) = node.child_ci("ShaderGroup") {
        if let Some(td) = sg.child_ci("TextureDictionary") {
            drawable.embedded_textures = td.children_named("Item").map(parse_texture_info).collect();
        }
        if let Some(shaders) = sg.child_ci("Shaders") {
            for item in shaders.children_named("Item") {
                let mut params = Vec::new();
                if let Some(list) = item.child_ci("Parameters") {
                    for p in list.children_named("Item") {
                        let kind = p.attr("type").unwrap_or("").to_string();
                        params.push(ShaderParameter {
                            name: p.attr("name").unwrap_or("").to_string(),
                            texture_name: if kind == "Texture" { child_text(p, "Name") } else { None },
                            vector: match (f32_attr(p, "x"), f32_attr(p, "y"), f32_attr(p, "z"), f32_attr(p, "w")) {
                                (Some(x), Some(y), Some(z), Some(w)) => Some([x, y, z, w]),
                                _ => None,
                            },
                            kind,
                        });
                    }
                }
                drawable.materials.push(Material {
                    name: child_text(item, "Name").unwrap_or_default(),
                    shader_file: child_text(item, "FileName"),
                    render_bucket: value_u32(item.child_ci("RenderBucket")),
                    parameters: params,
                });
            }
        }
    }
    for (tag, lod) in [("DrawableModelsHigh", "High"), ("DrawableModelsMed", "Med"),
                       ("DrawableModelsMedium", "Med"), ("DrawableModelsLow", "Low"),
                       ("DrawableModelsVlow", "Vlow")] {
        if let Some(models) = node.child_ci(tag) {
            for item in models.children_named("Item") {
                let geometries = item.child_ci("Geometries")
                    .map(|g| g.children_named("Item").map(|geo| parse_geometry(geo, diagnostics)).collect())
                    .unwrap_or_default();
                drawable.models.push(DrawableModel {
                    lod: lod.to_string(),
                    has_skin: value_u32(item.child_ci("HasSkin")).unwrap_or(0) != 0,
                    bone_index: value_u32(item.child_ci("BoneIndex")),
                    geometries,
                });
            }
        }
    }
    if let Some(bounds) = node.child_ci("Bounds") {
        drawable.bounds_node = Some(Box::new(parse_bounds_node(bounds, diagnostics, 0)));
    }
    drawable
}

fn parse_bounds_node(node: &XmlNode, diagnostics: &mut Vec<Diagnostic>, depth: usize) -> BoundsNode {
    let mut out = BoundsNode {
        node_type: node.attr("type").unwrap_or("Unknown").to_string(),
        bounds: bounds_of(node),
        material_index: value_u32(node.child_ci("MaterialIndex")),
        room_id: value_u32(node.child_ci("RoomID")),
        vertices: Vec::new(),
        polygons: Vec::new(),
        children: Vec::new(),
    };
    if depth > 32 {
        diagnostics.push(Diagnostic::new("bounds_too_deep", "bounds tree truncated at depth 32"));
        return out;
    }
    if let Some(verts) = node.child_ci("Vertices") {
        for line in verts.text.lines() {
            let parts: Vec<f32> = line.split(|c| c == ',' || c == ' ')
                .filter(|s| !s.trim().is_empty())
                .filter_map(|s| s.trim().parse().ok()).collect();
            if parts.len() == 3 {
                out.vertices.push([parts[0], parts[1], parts[2]]);
            } else if !line.trim().is_empty() {
                diagnostics.push(Diagnostic::new("bounds_vertex_malformed", format!("vertex line not xyz: {}", line.trim())));
            }
        }
    }
    if let Some(polys) = node.child_ci("Polygons") {
        for p in &polys.children {
            let mut idx = Vec::new();
            for key in ["v1", "v2", "v3", "v4"] {
                if let Some(v) = p.attr(key).and_then(|s| s.parse::<u32>().ok()) {
                    idx.push(v);
                }
            }
            out.polygons.push(BoundsPolygon {
                kind: p.tag.clone(),
                vertex_indices: idx,
                radius: f32_attr(p, "radius"),
                material_index: p.attr("m").and_then(|s| s.parse().ok()),
            });
        }
    }
    if let Some(children) = node.child_ci("Children") {
        out.children = children.children_named("Item")
            .map(|c| parse_bounds_node(c, diagnostics, depth + 1)).collect();
    }
    out
}

fn parse_map_data(node: &XmlNode) -> MapData {
    let entities = node.child_ci("entities")
        .map(|list| list.children_named("Item").map(|e| MapEntity {
            entity_type: e.attr("type").unwrap_or("").to_string(),
            archetype_name: child_text(e, "archetypeName"),
            archetype_hash: None,
            flags: None,
            position: vec3_attr(e.child_ci("position")),
            rotation: e.child_ci("rotation").and_then(|r| {
                Some([f32_attr(r, "x")?, f32_attr(r, "y")?, f32_attr(r, "z")?, f32_attr(r, "w")?])
            }),
            scale_xy: value_f32(e.child_ci("scaleXY")),
            scale_z: value_f32(e.child_ci("scaleZ")),
            parent_index: e.child_ci("parentIndex")
                .and_then(|n| n.attr("value")).and_then(|v| v.trim().parse().ok()),
            guid: e.child_ci("guid")
                .and_then(|n| n.attr("value")).and_then(|v| v.trim().parse().ok()),
            lod_dist: value_f32(e.child_ci("lodDist")),
        }).collect())
        .unwrap_or_default();
    MapData {
        name: child_text(node, "name"),
        name_hash: None,
        parent: child_text(node, "parent"),
        parent_hash: None,
        entities,
        entities_extents_min: vec3_attr(node.child_ci("entitiesExtentsMin")),
        entities_extents_max: vec3_attr(node.child_ci("entitiesExtentsMax")),
        streaming_extents_min: vec3_attr(node.child_ci("streamingExtentsMin")),
        streaming_extents_max: vec3_attr(node.child_ci("streamingExtentsMax")),
    }
}

fn parse_map_types(node: &XmlNode, diagnostics: &mut Vec<Diagnostic>) -> MapTypes {
    let mut archetypes = Vec::new();
    if let Some(list) = node.child_ci("archetypes") {
        for item in list.children_named("Item") {
            let Some(name) = child_text(item, "name") else {
                diagnostics.push(Diagnostic::new("archetype_unnamed", "archetype Item without name skipped"));
                continue;
            };
            archetypes.push(Archetype {
                name,
                name_hash: None,
                archetype_type: item.attr("type").map(|s| s.to_string()),
                texture_dictionary: child_text(item, "textureDictionary"),
                texture_dictionary_hash: None,
                drawable_dictionary: child_text(item, "drawableDictionary"),
                drawable_dictionary_hash: None,
                physics_dictionary: child_text(item, "physicsDictionary"),
                physics_dictionary_hash: None,
                asset_name: child_text(item, "assetName"),
                asset_name_hash: None,
                mlo_rooms: 0,
                mlo_portals: 0,
                mlo_entities: 0,
                bounds: Bounds {
                    box_min: vec3_attr(item.child_ci("bbMin")),
                    box_max: vec3_attr(item.child_ci("bbMax")),
                    sphere_center: vec3_attr(item.child_ci("bsCentre").or_else(|| item.child_ci("bsCenter"))),
                    sphere_radius: value_f32(item.child_ci("bsRadius")),
                },
            });
        }
    } else {
        diagnostics.push(Diagnostic::new("ytyp_no_archetypes", "CMapTypes without <archetypes> element"));
    }
    MapTypes { name: child_text(node, "name"), name_hash: None, archetypes }
}

/// Deep-parse one CodeWalker/Sollumz XML payload.
pub fn parse_cwxml(name: &str, data: &[u8]) -> DeepParse {
    let provenance = Provenance::file(name, data.len());
    let root = match parse_xml(data) {
        Ok(r) => r,
        Err(d) => return DeepParse {
            status: SupportStatus::Malformed,
            resource: ParsedResource::Undecoded { label: "malformed XML".into() },
            provenance,
            diagnostics: vec![d],
        },
    };
    let mut diagnostics = Vec::new();
    let (resource, status) = match root.tag.as_str() {
        "Drawable" => (ParsedResource::Drawable(parse_drawable(&root, &mut diagnostics)),
                       SupportStatus::PartiallySupported),
        "DrawableDictionary" => {
            let drawables = root.children.iter()
                .filter(|c| c.tag == "Item" || c.tag == "Drawable")
                .map(|d| parse_drawable(d, &mut diagnostics)).collect();
            (ParsedResource::DrawableDictionary { name: child_text(&root, "Name"), drawables },
             SupportStatus::PartiallySupported)
        }
        "TextureDictionary" => (ParsedResource::TextureDictionary {
                textures: root.children_named("Item").map(parse_texture_info).collect(),
            }, SupportStatus::PartiallySupported),
        "BoundsFile" => match root.child_ci("Bounds") {
            Some(b) => (ParsedResource::Bounds { root: parse_bounds_node(b, &mut diagnostics, 0) },
                        SupportStatus::PartiallySupported),
            None => {
                diagnostics.push(Diagnostic::new("boundsfile_no_bounds", "BoundsFile without <Bounds>"));
                (ParsedResource::Undecoded { label: "BoundsFile".into() }, SupportStatus::HeaderOnly)
            }
        },
        "CMapData" => (ParsedResource::MapData(parse_map_data(&root)), SupportStatus::PartiallySupported),
        "CMapTypes" => (ParsedResource::MapTypes(parse_map_types(&root, &mut diagnostics)),
                        SupportStatus::PartiallySupported),
        other => {
            diagnostics.push(Diagnostic::new("cwxml_root_undecoded",
                format!("XML root <{other}> recognised as interchange but not deep-parsed yet")));
            (ParsedResource::Undecoded { label: other.to_string() }, SupportStatus::HeaderOnly)
        }
    };
    DeepParse { status, resource, provenance, diagnostics }
}
