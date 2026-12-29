// Single shortcut registry (Phase 10 P10-7): the keyboard handler and the
// help panel are both generated from SHORTCUTS, so they cannot drift apart.
//
// Every shortcut of the previous hand-written onKeyDown handler in
// src/views/studio.ts is preserved exactly, including its modifier
// tolerance: where the old handler ignored Shift/Alt (e.g. Ctrl+Shift+S
// still saved, Ctrl+W still switched the gizmo mode, Ctrl+Delete still
// deleted), the entry says "any" instead of silently tightening the
// behaviour. Where Shift distinguished two commands (Ctrl+G vs
// Ctrl+Shift+G, Ctrl+V vs the new Ctrl+Shift+V) it is matched exactly.
//
// New in P10-7: Ctrl+Shift+V paste at camera, H toggle visibility of the
// selection, L toggle lock of the selection, ? help panel. Those use the
// clean form (no Ctrl/Meta, no Alt; Shift tolerated so capital H/L and
// layouts where ? needs Shift both work).
//
// Escape and R are several explicit context entries, not one: Escape
// cancels placement, else exits box select / measure mode, else clears
// the selection;
// R rotates the placement ghost while placing and is the gizmo scale mode
// otherwise. Registry order is match priority, so the context entries are
// listed before the general ones they shadow. Those are the only entries
// that can match the same key combination in the same context.
//
// Blender B3 selection/view: A/Alt+A/B/C/H/Alt+H/Shift+H and numpad
// views. Numpad entries carry match.code so top-row digits never
// trigger them. H became shift-exact so Shift+H (hide unselected)
// and Alt+H (unhide all) are distinct; Ctrl+C copy is untouched by
// plain C circle select (mod must be false there).
//
// Blender B5 pie menu: Q / ~ open the radial menu (no prior claim);
// while it is open the view intercepts digit/letter/Esc keys before
// the registry, exactly like the modal transform intercept.
//
// Blender B4 object workflow: Shift+D/X/M/Shift+A/F2/Ctrl+J/P in
// the Edit group. X is shadowed by modal-axis while the modal runs
// (feedModalKey consumes it first); typing guard keeps M/P/X out of
// text fields. Delete/Backspace now confirm before deleting.
//
// Blender B2 modal transform: G/R/S start the modal only in the
// "modal-ready" context (unlocked selection exists, no placement /
// box-select / measure mode), so R keeps gizmo-scale with no selection
// and placement-rotate while placing. While the modal runs
// ("modal" context) Esc/X/Y/Z/digits/Enter belong to it; the view
// intercepts those keys through feedModalKey, the registry entries
// keep the help panel complete and prove no double-claim.

/** Exact modifier requirement, or "any" when the old handler ignored it. */
export type ModifierMatch = boolean | "any";

export interface ShortcutMatch {
  /** Lowercase KeyboardEvent.key value(s), e.g. "s", "escape", "arrowleft". */
  key: string | readonly string[];
  /** Ctrl or Meta. */
  mod: ModifierMatch;
  shift: ModifierMatch;
  alt: ModifierMatch;
}

export interface ShortcutDef {
  id: string;
  /** Display text for the help panel, e.g. "Ctrl+Shift+V". */
  keys: string;
  /** Indonesian action label for the help panel. */
  label: string;
  /** Help-panel group heading. */
  group: string;
  match: ShortcutMatch;
  /** Optional KeyboardEvent.code requirement (numpad views). */
  code?: string;
  /** Entry is only active in this mode; absent = always active. */
  context?: "placement" | "box-select" | "circle-select" | "measure" | "modal-ready" | "modal";
  /** Only Ctrl+S: fires while typing in an input (old handler behaviour). */
  allowWhileTyping?: boolean;
}

export const SHORTCUTS = [
  {
    id: "save",
    keys: "Ctrl+S",
    label: "Simpan scene",
    group: "Scene",
    match: { key: "s", mod: true, shift: "any", alt: "any" },
    allowWhileTyping: true,
  },
  {
    id: "escape-placement",
    keys: "Esc",
    label: "Selesai mode letak",
    group: "Mode letak",
    match: { key: "escape", mod: "any", shift: "any", alt: "any" },
    context: "placement",
  },
  {
    id: "placement-rotate",
    keys: "R / Shift+R",
    label: "Putar objek yang akan diletakkan (Shift: arah sebaliknya)",
    group: "Mode letak",
    match: { key: "r", mod: false, shift: "any", alt: "any" },
    context: "placement",
  },
  {
    id: "undo",
    keys: "Ctrl+Z",
    label: "Urungkan (undo)",
    group: "Riwayat",
    match: { key: "z", mod: true, shift: false, alt: "any" },
  },
  {
    id: "redo",
    keys: "Ctrl+Y",
    label: "Ulangi (redo)",
    group: "Riwayat",
    match: { key: "y", mod: true, shift: "any", alt: "any" },
  },
  {
    id: "redo-alt",
    keys: "Ctrl+Shift+Z",
    label: "Ulangi (redo)",
    group: "Riwayat",
    match: { key: "z", mod: true, shift: true, alt: "any" },
  },
  {
    id: "duplicate",
    keys: "Ctrl+D",
    label: "Duplikat seleksi",
    group: "Edit",
    match: { key: "d", mod: true, shift: "any", alt: "any" },
  },
  {
    id: "copy",
    keys: "Ctrl+C",
    label: "Salin seleksi",
    group: "Edit",
    match: { key: "c", mod: true, shift: false, alt: "any" },
  },
  {
    id: "paste-in-place",
    keys: "Ctrl+V",
    label: "Tempel di tempat asal (paste in place)",
    group: "Edit",
    match: { key: "v", mod: true, shift: false, alt: "any" },
  },
  {
    id: "paste-at-camera",
    keys: "Ctrl+Shift+V",
    label: "Tempel di target kamera (paste at camera)",
    group: "Edit",
    match: { key: "v", mod: true, shift: true, alt: false },
  },
  {
    id: "group",
    keys: "Ctrl+G",
    label: "Jadikan grup seleksi",
    group: "Edit",
    match: { key: "g", mod: true, shift: false, alt: "any" },
  },
  {
    id: "ungroup",
    keys: "Ctrl+Shift+G",
    label: "Bubarkan grup seleksi",
    group: "Edit",
    match: { key: "g", mod: true, shift: true, alt: "any" },
  },
  {
    id: "delete",
    keys: "Delete",
    label: "Hapus seleksi (konfirmasi)",
    group: "Edit",
    match: { key: "delete", mod: "any", shift: "any", alt: "any" },
  },
  {
    id: "delete-backspace",
    keys: "Backspace",
    label: "Hapus seleksi (konfirmasi)",
    group: "Edit",
    match: { key: "backspace", mod: "any", shift: "any", alt: "any" },
  },
  {
    id: "duplicate-grab",
    keys: "Shift+D",
    label: "Duplikat seleksi lalu Grab (Blender; batal Grab mempertahankan duplikat)",
    group: "Edit",
    match: { key: "d", mod: false, shift: true, alt: false },
  },
  {
    id: "delete-x",
    keys: "X",
    label: "Hapus seleksi dengan konfirmasi (Blender; saat modal X = kunci sumbu)",
    group: "Edit",
    match: { key: "x", mod: false, shift: "any", alt: false },
  },
  {
    id: "move-collection",
    keys: "M",
    label: "Pindahkan seleksi ke Collection/grup (Blender)",
    group: "Edit",
    match: { key: "m", mod: false, shift: "any", alt: false },
  },
  {
    id: "add-menu",
    keys: "Shift+A",
    label: "Add Asset (buka panel library, Blender)",
    group: "Edit",
    match: { key: "a", mod: false, shift: true, alt: false },
  },
  {
    id: "rename-f2",
    keys: "F2",
    label: "Rename objek terpilih",
    group: "Edit",
    match: { key: "f2", mod: false, shift: "any", alt: false },
  },
  {
    id: "join-group",
    keys: "Ctrl+J",
    label: "Gabungkan seleksi ke grup/Collection baru (Blender, min. 2 objek)",
    group: "Edit",
    match: { key: "j", mod: true, shift: "any", alt: "any" },
  },
  {
    id: "separate-group",
    keys: "P",
    label: "Pisahkan seleksi dari grup satu tingkat (Blender)",
    group: "Edit",
    match: { key: "p", mod: false, shift: "any", alt: false },
  },
  {
    id: "pie-menu",
    keys: "Q",
    label: "Pie menu objek (radial; angka/huruf memilih, Esc batal)",
    group: "Edit",
    match: { key: "q", mod: false, shift: "any", alt: false },
  },
  {
    id: "pie-menu-tilde",
    keys: "~",
    label: "Pie menu objek (radial; angka/huruf memilih, Esc batal)",
    group: "Edit",
    match: { key: "~", mod: false, shift: "any", alt: false },
  },
  {
    id: "select-all",
    keys: "Ctrl+A",
    label: "Pilih semua objek tidak terkunci",
    group: "Seleksi",
    match: { key: "a", mod: true, shift: "any", alt: "any" },
  },
  {
    id: "escape-box-select",
    keys: "Esc",
    label: "Keluar mode Box Select",
    group: "Seleksi",
    match: { key: "escape", mod: "any", shift: "any", alt: "any" },
    context: "box-select",
  },
  {
    id: "escape-measure",
    keys: "Esc",
    label: "Keluar mode Ukur (hapus garis ukur)",
    group: "Seleksi",
    match: { key: "escape", mod: "any", shift: "any", alt: "any" },
    context: "measure",
  },
  {
    id: "escape-circle-select",
    keys: "Esc",
    label: "Keluar mode Circle Select (seleksi yang sudah dibuat tetap)",
    group: "Seleksi",
    match: { key: "escape", mod: "any", shift: "any", alt: "any" },
    context: "circle-select",
  },
  {
    id: "escape-clear-selection",
    keys: "Esc",
    label: "Batalkan seleksi",
    group: "Seleksi",
    match: { key: "escape", mod: "any", shift: "any", alt: "any" },
  },
  {
    id: "toggle-visibility",
    keys: "H",
    label: "Sembunyi/tampilkan seleksi",
    group: "Seleksi",
    match: { key: "h", mod: false, shift: false, alt: false },
  },
  {
    id: "select-all-blender",
    keys: "A",
    label: "Pilih semua objek tidak terkunci (Blender)",
    group: "Seleksi",
    match: { key: "a", mod: false, shift: false, alt: false },
  },
  {
    id: "deselect-all",
    keys: "Alt+A",
    label: "Batalkan semua seleksi",
    group: "Seleksi",
    match: { key: "a", mod: false, shift: false, alt: true },
  },
  {
    id: "box-select-mode",
    keys: "B",
    label: "Mode Box Select (seret kotak)",
    group: "Seleksi",
    match: { key: "b", mod: false, shift: false, alt: false },
  },
  {
    id: "circle-select-mode",
    keys: "C",
    label: "Mode Circle Select (lingkaran kursor; Shift+seret mengurangi; roda mouse radius)",
    group: "Seleksi",
    match: { key: "c", mod: false, shift: false, alt: false },
  },
  {
    id: "unhide-all",
    keys: "Alt+H",
    label: "Tampilkan semua objek tersembunyi (terkunci tidak diubah)",
    group: "Seleksi",
    match: { key: "h", mod: false, shift: false, alt: true },
  },
  {
    id: "hide-unselected",
    keys: "Shift+H",
    label: "Sembunyikan objek yang tidak dipilih (terkunci tidak diubah)",
    group: "Seleksi",
    match: { key: "h", mod: false, shift: true, alt: false },
  },
  {
    id: "toggle-lock",
    keys: "L",
    label: "Kunci seleksi (buka kunci dari hierarchy)",
    group: "Seleksi",
    match: { key: "l", mod: false, shift: "any", alt: false },
  },
  {
    id: "nudge",
    keys: "← → ↑ ↓ PageUp PageDown",
    label: "Geser seleksi (Shift: kasar ×10, Alt: halus ×0,1)",
    group: "Transformasi",
    match: {
      key: ["arrowleft", "arrowright", "arrowup", "arrowdown", "pageup", "pagedown"],
      mod: false,
      shift: "any",
      alt: "any",
    },
  },
  {
    id: "escape-modal",
    keys: "Esc",
    label: "Batalkan transform modal (kembali persis)",
    group: "Transformasi",
    match: { key: "escape", mod: "any", shift: "any", alt: "any" },
    context: "modal",
  },
  {
    id: "modal-axis",
    keys: "X / Y / Z (Shift: bidang)",
    label: "Kunci sumbu / bidang transform modal",
    group: "Transformasi",
    match: { key: ["x", "y", "z"], mod: false, shift: "any", alt: false },
    context: "modal",
  },
  {
    id: "modal-numeric",
    keys: "0-9 . - Backspace",
    label: "Nilai persis transform modal",
    group: "Transformasi",
    match: {
      key: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", ".", ",", "-", "backspace"],
      mod: false, shift: "any", alt: false,
    },
    context: "modal",
  },
  {
    id: "modal-confirm",
    keys: "Enter / klik kiri",
    label: "Konfirmasi transform modal (Esc / klik kanan batal)",
    group: "Transformasi",
    match: { key: "enter", mod: "any", shift: "any", alt: "any" },
    context: "modal",
  },
  {
    id: "modal-snap",
    keys: "Ctrl (saat modal)",
    label: "Toggle snap grid transform modal (hanya modal ini; nilai POS/ROT/SCL strip)",
    group: "Transformasi",
    match: { key: "control", mod: "any", shift: "any", alt: "any" },
    context: "modal",
  },
  {
    id: "modal-grab",
    keys: "G",
    label: "Grab/geser seleksi (transform modal ala Blender)",
    group: "Transformasi",
    match: { key: "g", mod: false, shift: "any", alt: false },
    context: "modal-ready",
  },
  {
    id: "modal-rotate",
    keys: "R",
    label: "Putar seleksi (transform modal; tanpa seleksi R = gizmo skala)",
    group: "Transformasi",
    match: { key: "r", mod: false, shift: "any", alt: false },
    context: "modal-ready",
  },
  {
    id: "modal-scale",
    keys: "S",
    label: "Skala seleksi (transform modal ala Blender)",
    group: "Transformasi",
    match: { key: "s", mod: false, shift: "any", alt: false },
    context: "modal-ready",
  },
  {
    id: "gizmo-translate",
    keys: "W",
    label: "Mode gizmo geser (translate)",
    group: "Transformasi",
    match: { key: "w", mod: "any", shift: "any", alt: "any" },
  },
  {
    id: "gizmo-rotate",
    keys: "E",
    label: "Mode gizmo putar (rotate)",
    group: "Transformasi",
    match: { key: "e", mod: "any", shift: "any", alt: "any" },
  },
  {
    id: "gizmo-scale",
    keys: "R",
    label: "Mode gizmo skala (scale)",
    group: "Transformasi",
    match: { key: "r", mod: "any", shift: "any", alt: "any" },
  },
  {
    id: "frame-selection",
    keys: "F",
    label: "Fokuskan kamera ke seleksi",
    group: "Tampilan",
    match: { key: "f", mod: "any", shift: "any", alt: "any" },
  },
  {
    id: "view-front",
    keys: "Numpad 1",
    label: "Tampilan depan (Front)",
    group: "Tampilan",
    match: { key: "1", mod: false, shift: false, alt: false },
    code: "Numpad1",
  },
  {
    id: "view-right",
    keys: "Numpad 3",
    label: "Tampilan kanan (Right)",
    group: "Tampilan",
    match: { key: "3", mod: false, shift: false, alt: false },
    code: "Numpad3",
  },
  {
    id: "view-top",
    keys: "Numpad 7",
    label: "Tampilan atas (Top)",
    group: "Tampilan",
    match: { key: "7", mod: false, shift: false, alt: false },
    code: "Numpad7",
  },
  {
    id: "view-ortho-toggle",
    keys: "Numpad 5",
    label: "Toggle ortografik/perspektif",
    group: "Tampilan",
    match: { key: "5", mod: false, shift: false, alt: false },
    code: "Numpad5",
  },
  {
    id: "view-focus-selected",
    keys: "Numpad .",
    label: "Fokuskan kamera ke seleksi (Blender)",
    group: "Tampilan",
    match: { key: ".", mod: false, shift: false, alt: false },
    code: "NumpadDecimal",
  },
  {
    id: "view-frame-all",
    keys: "Home",
    label: "Bingkai semua objek (Frame All)",
    group: "Tampilan",
    match: { key: "home", mod: false, shift: false, alt: false },
  },
  {
    id: "help",
    keys: "?",
    label: "Panel bantuan pintasan",
    group: "Bantuan",
    match: { key: "?", mod: false, shift: "any", alt: false },
  },
] as const satisfies readonly ShortcutDef[];

export type ShortcutId = (typeof SHORTCUTS)[number]["id"];

/** The fields of a KeyboardEvent the matcher needs. */
export interface ShortcutEventLike {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

export interface ShortcutContext {
  /** A modal dialog is open: nothing fires, not even Ctrl+S (old handler). */
  modalOpen?: boolean;
  /** Focus is in an input/textarea/select/contentEditable: only Ctrl+S. */
  typing?: boolean;
  /** Placement (mode letak) is active: its Esc/R entries win. */
  placement?: boolean;
  /** Box select mode is active: its Esc entry beats clearing selection. */
  boxSelect?: boolean;
  /** Circle select mode is active: its Esc entry beats clearing. */
  circleSelect?: boolean;
  /** Measure mode (P10-12) is active: its Esc entry beats clearing. */
  measure?: boolean;
  /** B2: unlocked selection exists and no placement/box/measure mode. */
  modalReady?: boolean;
  /** B2: modal transform is running; its keys beat everything else. */
  modalTransform?: boolean;
}

function modifierMatches(want: ModifierMatch, actual: boolean): boolean {
  return want === "any" || want === actual;
}

/**
 * Pure key-combination match for one entry, ignoring context and the
 * modal/typing guards. Exported so tests (and the panel) can prove no
 * two entries claim the same combination in the same context.
 */
export function matchesShortcut(def: ShortcutDef, event: ShortcutEventLike): boolean {
  const key = event.key.toLowerCase();
  const keys = typeof def.match.key === "string" ? [def.match.key] : def.match.key;
  if (!keys.includes(key)) return false;
  if ("code" in def && def.code && event.code !== def.code) return false;
  return (
    modifierMatches(def.match.mod, Boolean(event.ctrlKey || event.metaKey)) &&
    modifierMatches(def.match.shift, Boolean(event.shiftKey)) &&
    modifierMatches(def.match.alt, Boolean(event.altKey))
  );
}

function contextActive(def: ShortcutDef, context: ShortcutContext): boolean {
  if (def.context === "placement") return Boolean(context.placement);
  if (def.context === "box-select") return Boolean(context.boxSelect);
  if (def.context === "circle-select") return Boolean(context.circleSelect);
  if (def.context === "measure") return Boolean(context.measure);
  if (def.context === "modal-ready") return Boolean(context.modalReady);
  if (def.context === "modal") return Boolean(context.modalTransform);
  return true;
}

/**
 * Resolve a key event to a shortcut id, or null. Guards mirror the old
 * handler exactly: a modal blocks everything (including Ctrl+S); while
 * typing only Ctrl+S fires. Registry order is priority, so placement
 * Esc/R beat box-select Esc, clear-selection Esc and gizmo-scale R.
 * The caller still owns preventDefault and the action itself; direction
 * details (Shift+R reverse, nudge key/step) are read from the event.
 */
export function matchShortcut(
  event: ShortcutEventLike,
  context: ShortcutContext = {},
): ShortcutId | null {
  if (context.modalOpen) return null;
  // B2: while the modal transform runs its keys beat every general
  // entry (Esc must cancel the modal, not clear the selection),
  // regardless of registry position.
  if (context.modalTransform) {
    for (const def of SHORTCUTS) {
      if (!("context" in def) || def.context !== "modal") continue;
      if (context.typing) continue;
      if (matchesShortcut(def, event)) return def.id;
    }
  }
  for (const def of SHORTCUTS) {
    if (!contextActive(def, context)) continue;
    if (context.typing && !("allowWhileTyping" in def && def.allowWhileTyping)) continue;
    if (matchesShortcut(def, event)) return def.id;
  }
  return null;
}

export interface ShortcutGroup {
  group: string;
  shortcuts: ShortcutDef[];
}

/**
 * Registry grouped for the help panel: groups in first-appearance order,
 * entries in registry order within each group. Flattening the result
 * yields exactly SHORTCUTS, so panel and handler cannot differ.
 */
export function shortcutGroups(): ShortcutGroup[] {
  const groups: ShortcutGroup[] = [];
  for (const def of SHORTCUTS) {
    let bucket = groups.find((g) => g.group === def.group);
    if (!bucket) {
      bucket = { group: def.group, shortcuts: [] };
      groups.push(bucket);
    }
    bucket.shortcuts.push(def);
  }
  return groups;
}
