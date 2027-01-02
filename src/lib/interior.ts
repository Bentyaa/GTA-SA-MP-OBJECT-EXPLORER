// Phase 15 interior state (editor preview only — never mutates the
// Mapping Studio scene). Pure logic so it is unit-testable headless;
// the Three preview in three/mlo-preview.ts consumes the same data.

export type Vec3 = [number, number, number];

export interface MloRoom {
  index: number; name: string | null;
  bb_min: Vec3 | null; bb_max: Vec3 | null;
  timecycle_name: string | null; portal_count: number | null;
  floor_id: number | null; attached_objects: number[];
}
export interface MloPortal {
  index: number; room_from: number | null; room_to: number | null;
  corners: Vec3[]; attached_objects: number[];
}
export interface MloEntity {
  index: number; entity_type: string; archetype_name: string | null;
  position: Vec3 | null; room_index: number | null; portal_index: number | null;
  door: { starts_locked: boolean | null; can_break: boolean | null } | null;
}
export interface MloCollisionRef {
  source: string; name: string; room_index: number | null;
  entity_index: number | null; polygon_count: number;
  primitive_kinds: string[]; vertex_count: number;
  bb_min: Vec3 | null; bb_max: Vec3 | null;
}
export interface MloValidationIssue {
  severity: "error" | "warning" | "info";
  code: string; message: string; target: string;
}
export interface MloInteriorReport {
  archetype: {
    name: string; texture_dictionary: string | null;
    drawable_dictionary: string | null; physics_dictionary: string | null;
    bb_min: Vec3 | null; bb_max: Vec3 | null;
    rooms: MloRoom[]; portals: MloPortal[]; entities: MloEntity[];
  };
  reconstructed: {
    archetype_name: string;
    rooms: { room_index: number; name: string | null; entity_indices: number[];
      door_entity_indices: number[]; portal_indices: number[] }[];
    portal_count: number; door_entity_indices: number[];
    unassigned_entity_indices: number[];
  };
  collision: { refs: MloCollisionRef[]; diagnostics: { code: string; message: string }[] };
  validation: MloValidationIssue[];
}
export interface MloLoadResult {
  status: string; source_path: string;
  interiors: MloInteriorReport[];
  instances: { archetype_name: string | null; num_exit_portals: number | null;
    position: Vec3 | null }[];
  diagnostics: { code: string; message: string }[];
}

export interface InteriorViewState {
  version: 1;
  archetypeName: string;
  hiddenRooms: number[];
  isolatedRoom: number | null;
  selected: string | null; // room:N | portal:N | entity:N
  showPortals: boolean;
  showCollision: boolean;
  showDoors: boolean;
  showEntities: boolean;
}

export function defaultInteriorState(name: string): InteriorViewState {
  return {
    version: 1, archetypeName: name, hiddenRooms: [], isolatedRoom: null,
    selected: null, showPortals: true, showCollision: true,
    showDoors: true, showEntities: true,
  };
}

export function roomVisible(state: InteriorViewState, roomIndex: number): boolean {
  if (state.isolatedRoom !== null) return state.isolatedRoom === roomIndex;
  return !state.hiddenRooms.includes(roomIndex);
}

export function toggleRoom(state: InteriorViewState, roomIndex: number): InteriorViewState {
  const hidden = state.hiddenRooms.includes(roomIndex)
    ? state.hiddenRooms.filter((r) => r !== roomIndex)
    : [...state.hiddenRooms, roomIndex];
  return { ...state, hiddenRooms: hidden };
}

export function isolateRoom(state: InteriorViewState, roomIndex: number | null): InteriorViewState {
  return { ...state, isolatedRoom: roomIndex };
}

/** Serializable save/load (JSON round-trip; no DB migration needed). */
export function serializeInteriorState(state: InteriorViewState): string {
  return JSON.stringify(state);
}

export function parseInteriorState(json: string): InteriorViewState {
  const raw = JSON.parse(json) as Partial<InteriorViewState>;
  if (raw.version !== 1 || typeof raw.archetypeName !== "string") {
    throw new Error("format state interior tidak dikenal");
  }
  return {
    ...defaultInteriorState(raw.archetypeName),
    hiddenRooms: Array.isArray(raw.hiddenRooms)
      ? raw.hiddenRooms.filter((n) => Number.isInteger(n)) : [],
    isolatedRoom: Number.isInteger(raw.isolatedRoom) ? raw.isolatedRoom! : null,
    selected: typeof raw.selected === "string" ? raw.selected : null,
    showPortals: raw.showPortals !== false,
    showCollision: raw.showCollision !== false,
    showDoors: raw.showDoors !== false,
    showEntities: raw.showEntities !== false,
  };
}

export interface HierarchyNode {
  id: string; label: string; children: HierarchyNode[];
}

/** Interior > Room > Entities/Doors, Portals, Unassigned. */
export function buildHierarchy(report: MloInteriorReport): HierarchyNode {
  const arch = report.archetype;
  const entityLabel = (i: number) => {
    const e = arch.entities[i];
    return `entity ${i} · ${e?.archetype_name ?? "?"}${e?.door ? " (door)" : ""}`;
  };
  return {
    id: "interior",
    label: `Interior ${arch.name} (${arch.rooms.length} room, ${arch.portals.length} portal, ${arch.entities.length} entity)`,
    children: [
      ...report.reconstructed.rooms.map((room) => ({
        id: `room:${room.room_index}`,
        label: `Room ${room.room_index}${room.name ? ` · ${room.name}` : ""}`,
        children: [
          ...room.entity_indices.map((i) => ({
            id: `entity:${i}`, label: entityLabel(i), children: [],
          })),
          ...room.portal_indices.map((i) => ({
            id: `portal:${i}`,
            label: `portal ${i} · ${arch.portals[i]?.room_from ?? "?"} → ${arch.portals[i]?.room_to ?? "?"}`,
            children: [],
          })),
        ],
      })),
      {
        id: "portals", label: `Portals (${arch.portals.length})`,
        children: arch.portals.map((p) => ({
          id: `portal:${p.index}`,
          label: `portal ${p.index} · ${p.room_from ?? "?"} → ${p.room_to ?? "?"}`,
          children: [],
        })),
      },
      {
        id: "doors", label: `Doors (${report.reconstructed.door_entity_indices.length})`,
        children: report.reconstructed.door_entity_indices.map((i) => ({
          id: `entity:${i}`, label: entityLabel(i), children: [],
        })),
      },
      {
        id: "unassigned",
        label: `Unassigned entities (${report.reconstructed.unassigned_entity_indices.length})`,
        children: report.reconstructed.unassigned_entity_indices.map((i) => ({
          id: `entity:${i}`, label: entityLabel(i), children: [],
        })),
      },
    ],
  };
}

// ---- Phase 16 interior conversion (serde snake_case from Rust) ----
export interface InteriorExportOptions {
  scale: number; selectedRooms: number[] | null; includeUnassigned: boolean;
  writePawn: boolean; origin: Vec3; firstNewId: number; baseModelId: number;
  overwrite: { fileName: string; existingSize: number | null;
    existingModifiedMs: number | null }[];
  // _v14: exterior archetypes excluded from YMAP inclusion
  // (placed + unplaced); absent/empty = exclude nothing.
  excludeExteriorArchetypes?: string[];
}
export interface InteriorConversion {
  interior_name: string; overall_status: string;
  rooms: { room_index: number; name: string | null; editor_group: string;
    entity_indices: number[]; door_entity_indices: number[] }[];
  portals: { portal_index: number; room_from: number | null;
    room_to: number | null; representation: string }[];
  doors: { entity_index: number; archetype_name: string | null;
    position: Vec3 | null; source_room: number | null;
    destination_room: number | null; portal_index: number | null;
    starts_locked: boolean | null; can_break: boolean | null;
    valid: boolean; problems: string[]; representation: string }[];
  entities: { entity_index: number; archetype_name: string | null;
    room_index: number | null; is_door: boolean; asset_resolved: boolean;
    vertex_count: number; triangle_count: number; texture_names: string[];
    status: string }[];
  unassigned_entity_indices: number[];
  txd_groups: { group_name: string; texture_names: string[];
    missing_pixels: string[] }[];
  budget: { room_count: number; portal_count: number; door_count: number;
    entity_count: number; object_count: number; unresolved_entities: number;
    total_vertices: number; total_triangles: number; unique_textures: number;
    txd_group_count: number; collision_faces: number;
    per_room_objects: [number, number][]; warnings: string[] };
  compatibility: { property: string; status: string; strategy: string;
    reason: string }[];
  diagnostics: { code: string; message: string }[];
}
export interface InteriorExportResult {
  source: string; folder: string; interiorName: string;
  overallStatus: string;
  files: { file_name: string; status: string; bytes: number;
    existing_size: number | null; existing_modified_ms: number | null;
    diagnostics: { code: string; message: string }[] }[];
  manifest: { entityIndex: number; archetypeName: string | null;
    roomIndex: number | null; status: string;
    modelBasename: string | null; newModelId: number | null;
    dff: string | null; txd: string | null; col: string | null;
    parts: { partIndex: number; modelBasename: string; newModelId: number;
      dff: string; txd: string; col: string | null; vertices: number }[] }[];
  roundTrip: { dff_triangles: number; dff_vertices: number;
    txd_textures: number; txd_decoded: number; col_faces: number;
    diagnostics: { code: string; message: string }[] };
  roundTripOk: boolean; pawnFile: string | null; cancelled: boolean;
  diagnostics: { code: string; message: string }[];
}
export interface InteriorBatchResult {
  items: { source: string; status: string; interiorName: string | null;
    overallStatus: string | null; filesWritten: number;
    filesConflict: number; filesBlocked: number; roundTripOk: boolean;
    diagnostics: { code: string; message: string }[] }[];
  converted: number; failed: number; cancelled: number; elapsedMs: number;
}
export interface InteriorBenchmarkRow {
  rooms: number; entities: number; convertMs: number; exportMs: number;
  totalMs: number; objects: number; vertices: number; triangles: number;
  collisionFaces: number; outputBytes: number; failures: number;
}
