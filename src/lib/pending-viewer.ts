// Cross-view hand-off to the 3D viewer (Phase 6 P6-2): another view queues
// a DFF entry name, navigates to "viewer", and the viewer consumes the
// queue once on boot and selects that model. Same pattern as the Mapping
// Studio pending entry.

const PENDING_KEY = "object-explorer.viewer-pending";

export function queueViewerEntry(entryName: string): void {
  try {
    localStorage.setItem(PENDING_KEY, entryName);
  } catch {
    // best effort; navigation still happens
  }
}

export function takeQueuedViewerEntry(): string | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    localStorage.removeItem(PENDING_KEY);
    return raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}
