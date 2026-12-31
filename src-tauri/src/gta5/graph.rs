//! GTA V dependency graph (P13-4). Edges come only from explicit
//! references in parsed resources (ymap entity archetypeName,
//! archetype texture/drawable/physics dictionary fields, drawable
//! shader texture parameters, ymap parent) — never from name
//! similarity. A target is `resolved` only when a resource with that
//! exact (case-insensitive) base name was supplied.

use super::model::*;
use super::Diagnostic;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Serialize)]
pub struct GraphNode {
    pub id: String,
    /// map / archetype / drawable / texture_dictionary /
    /// drawable_dictionary / physics_dictionary / texture / entity
    pub kind: String,
    pub name: String,
    /// Source file/archive entry the node was read from.
    pub provenance: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct GraphEdge {
    pub from: String,
    pub to: String,
    /// entity_archetype / archetype_texture_dictionary /
    /// archetype_drawable_dictionary / archetype_physics_dictionary /
    /// drawable_texture / map_parent
    pub relation: String,
    pub resolved: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct DependencyGraph {
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
    pub diagnostics: Vec<Diagnostic>,
}

fn base_name(name: &str) -> String {
    let file = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let lower = file.to_ascii_lowercase();
    let stem = lower.strip_suffix(".xml").unwrap_or(&lower);
    stem.rsplit_once('.').map(|(s, _)| s.to_string()).unwrap_or_else(|| stem.to_string())
}

/// Build the graph from deep-parsed resources. `known_files` are the
/// file/entry names available in the same library (for resolution);
/// parsed resources themselves also count as known.
pub fn build_graph(resources: &[DeepParse], known_files: &[String]) -> DependencyGraph {
    let mut nodes: Vec<GraphNode> = Vec::new();
    let mut edges: Vec<GraphEdge> = Vec::new();
    let mut diagnostics: Vec<Diagnostic> = Vec::new();
    let mut seen_nodes: HashSet<String> = HashSet::new();
    let mut known: HashSet<String> = known_files.iter().map(|f| base_name(f)).collect();
    for r in resources {
        known.insert(base_name(&r.provenance.source));
    }
    // Archetype names defined by parsed YTYPs resolve entity refs.
    // Binary YTYP/YMAP archetypes are hashes (Phase 18): resolve
    // by hash equality against the supplied YTYPs, never by name
    // similarity.
    let mut archetypes: HashSet<String> = HashSet::new();
    let mut archetype_hashes: HashSet<u32> = HashSet::new();
    for r in resources {
        if let ParsedResource::MapTypes(mt) = &r.resource {
            for a in &mt.archetypes {
                archetypes.insert(a.name.to_ascii_lowercase());
                if let Some(h) = a.name_hash {
                    archetype_hashes.insert(h);
                }
            }
        }
    }

    let mut add_node = |nodes: &mut Vec<GraphNode>, seen: &mut HashSet<String>,
                        kind: &str, name: &str, provenance: &str| -> String {
        let id = format!("{kind}:{}", name.to_ascii_lowercase());
        if seen.insert(id.clone()) {
            nodes.push(GraphNode {
                id: id.clone(), kind: kind.to_string(),
                name: name.to_string(), provenance: provenance.to_string(),
            });
        }
        id
    };

    for r in resources {
        let src = r.provenance.source.clone();
        match &r.resource {
            ParsedResource::MapData(map) => {
                let map_name = map.name.clone().unwrap_or_else(|| base_name(&src));
                let map_id = add_node(&mut nodes, &mut seen_nodes, "map", &map_name, &src);
                if let Some(parent) = &map.parent {
                    let to = add_node(&mut nodes, &mut seen_nodes, "map", parent, &src);
                    let resolved = known.contains(&parent.to_ascii_lowercase());
                    if !resolved {
                        diagnostics.push(Diagnostic::new("dependency_missing",
                            format!("ymap {map_name} parent {parent} not in supplied library")));
                    }
                    edges.push(GraphEdge { from: map_id.clone(), to, relation: "map_parent".into(), resolved });
                }
                // Binary entities carry archetype hashes; group
                // unresolved diagnostics by hash so a 400-entity
                // map does not emit 400 identical lines.
                let mut unresolved_hashes: Vec<(u32, usize)> = Vec::new();
                for (i, e) in map.entities.iter().enumerate() {
                    if let Some(arch) = &e.archetype_name {
                        let to = add_node(&mut nodes, &mut seen_nodes, "archetype", arch, &src);
                        let resolved = archetypes.contains(&arch.to_ascii_lowercase());
                        if !resolved {
                            diagnostics.push(Diagnostic::new("dependency_unresolved",
                                format!("{map_name} entity {i} archetype {arch} not defined by any supplied YTYP")));
                        }
                        edges.push(GraphEdge { from: map_id.clone(), to, relation: "entity_archetype".into(), resolved });
                    } else if let Some(hash) = e.archetype_hash {
                        let label = format!("hash_{hash:08x}");
                        let to = add_node(&mut nodes, &mut seen_nodes, "archetype", &label, &src);
                        let resolved = archetype_hashes.contains(&hash);
                        if !resolved {
                            match unresolved_hashes.iter_mut().find(|(h, _)| *h == hash) {
                                Some((_, count)) => *count += 1,
                                None => unresolved_hashes.push((hash, 1)),
                            }
                        }
                        edges.push(GraphEdge { from: map_id.clone(), to, relation: "entity_archetype".into(), resolved });
                    } else {
                        diagnostics.push(Diagnostic::new("entity_no_archetype",
                            format!("{map_name} entity {i} ({}) has no archetypeName", e.entity_type)));
                    }
                }
                for (hash, count) in unresolved_hashes {
                    diagnostics.push(Diagnostic::new("dependency_unresolved",
                        format!("{map_name}: {count} entities reference archetype hash 0x{hash:08x} not defined by any supplied YTYP")));
                }
            }
            ParsedResource::MapTypes(mt) => {
                for a in &mt.archetypes {
                    let from = add_node(&mut nodes, &mut seen_nodes, "archetype", &a.name, &src);
                    for (target, kind, relation) in [
                        (&a.texture_dictionary, "texture_dictionary", "archetype_texture_dictionary"),
                        (&a.drawable_dictionary, "drawable_dictionary", "archetype_drawable_dictionary"),
                        (&a.physics_dictionary, "physics_dictionary", "archetype_physics_dictionary"),
                    ] {
                        if let Some(t) = target {
                            let to = add_node(&mut nodes, &mut seen_nodes, kind, t, &src);
                            let resolved = known.contains(&t.to_ascii_lowercase());
                            if !resolved {
                                diagnostics.push(Diagnostic::new("dependency_missing",
                                    format!("archetype {} {relation} {t} not in supplied library", a.name)));
                            }
                            edges.push(GraphEdge { from: from.clone(), to, relation: relation.into(), resolved });
                        }
                    }
                }
            }
            ParsedResource::Drawable(d) => {
                add_drawable_edges(d, &src, &known, &mut nodes, &mut seen_nodes, &mut edges, &mut diagnostics, &mut add_node);
            }
            ParsedResource::DrawableDictionary { drawables, .. } => {
                for d in drawables {
                    add_drawable_edges(d, &src, &known, &mut nodes, &mut seen_nodes, &mut edges, &mut diagnostics, &mut add_node);
                }
            }
            ParsedResource::TextureDictionary { textures } => {
                let dict = base_name(&src);
                let from = add_node(&mut nodes, &mut seen_nodes, "texture_dictionary", &dict, &src);
                for t in textures {
                    let to = add_node(&mut nodes, &mut seen_nodes, "texture", &t.name, &src);
                    edges.push(GraphEdge { from: from.clone(), to, relation: "dictionary_texture".into(), resolved: true });
                }
            }
            _ => {}
        }
    }

    // Circular references among resolved edges (e.g. ymap parents).
    let mut adjacency: HashMap<&str, Vec<&str>> = HashMap::new();
    for e in edges.iter().filter(|e| e.resolved) {
        adjacency.entry(e.from.as_str()).or_default().push(e.to.as_str());
    }
    #[derive(PartialEq, Clone, Copy)]
    enum Mark { Visiting, Done }
    let mut marks: HashMap<&str, Mark> = HashMap::new();
    fn dfs<'a>(node: &'a str, adjacency: &HashMap<&'a str, Vec<&'a str>>,
               marks: &mut HashMap<&'a str, Mark>, stack: &mut Vec<&'a str>,
               diagnostics: &mut Vec<Diagnostic>) {
        marks.insert(node, Mark::Visiting);
        stack.push(node);
        if let Some(nexts) = adjacency.get(node) {
            for &next in nexts {
                match marks.get(next) {
                    Some(Mark::Visiting) => diagnostics.push(Diagnostic::new(
                        "dependency_circular",
                        format!("circular dependency: {} -> {next}", stack.join(" -> ")))),
                    Some(Mark::Done) => {}
                    None => dfs(next, adjacency, marks, stack, diagnostics),
                }
            }
        }
        stack.pop();
        marks.insert(node, Mark::Done);
    }
    let starts: Vec<&str> = adjacency.keys().copied().collect();
    for s in starts {
        if !marks.contains_key(s) {
            dfs(s, &adjacency, &mut marks, &mut Vec::new(), &mut diagnostics);
        }
    }

    DependencyGraph { nodes, edges, diagnostics }
}

#[allow(clippy::too_many_arguments)]
fn add_drawable_edges(
    d: &Drawable, src: &str, known: &HashSet<String>,
    nodes: &mut Vec<GraphNode>, seen: &mut HashSet<String>,
    edges: &mut Vec<GraphEdge>, diagnostics: &mut Vec<Diagnostic>,
    add_node: &mut impl FnMut(&mut Vec<GraphNode>, &mut HashSet<String>, &str, &str, &str) -> String,
) {
    let name = d.name.clone().unwrap_or_else(|| base_name(src));
    let from = add_node(nodes, seen, "drawable", &name, src);
    let embedded: HashSet<String> = d.embedded_textures.iter()
        .map(|t| t.name.to_ascii_lowercase()).collect();
    for m in &d.materials {
        for tex in m.texture_names() {
            let to = add_node(nodes, seen, "texture", tex, src);
            // Resolved when embedded in the drawable itself; an
            // external dictionary texture cannot be proven from the
            // drawable alone, so it stays unresolved (not missing).
            let resolved = embedded.contains(&tex.to_ascii_lowercase());
            if !resolved {
                diagnostics.push(Diagnostic::new("dependency_unresolved",
                    format!("drawable {name} material {} texture {tex} not embedded; external dictionary not proven", m.name)));
            }
            let _ = known;
            edges.push(GraphEdge { from: from.clone(), to, relation: "drawable_texture".into(), resolved });
        }
    }
}
