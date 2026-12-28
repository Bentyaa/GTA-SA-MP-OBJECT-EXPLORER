// User-chosen export folder, client-side helpers (Phase 10 P10-13).
//
// Pure module: no DOM, no IPC. The Rust backend is the authority — it
// re-validates, canonicalizes (symlink/junction target), proves the
// folder writable, persists it in app_settings (migration 0020), and
// re-judges the guard at every write. These helpers only give instant
// feedback in the dialog and decide whether the typed path differs
// from the folder currently in effect.

/** Trims whitespace and one pair of surrounding quotes (paste-friendly). */
export function normalizeExportFolderInput(raw: string): string {
  return raw.trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1").trim();
}

function isAbsoluteFolder(text: string): boolean {
  return (
    /^[A-Za-z]:[\\/]/.test(text) || // Windows drive
    text.startsWith("\\\\") || // UNC
    text.startsWith("/") // POSIX
  );
}

/**
 * Instant-feedback problem with a typed folder, or null when it looks
 * acceptable. Mirrors the backend rules (absolute path, no production
 * segment incl. trailing dot/space spellings); the backend verdict is
 * final and may still reject (unwritable, link into production, ...).
 */
export function exportFolderInputProblem(raw: string): string | null {
  const text = normalizeExportFolderInput(raw);
  if (text.length === 0) return "Folder ekspor kosong.";
  if (/[\u0000-\u001f\u007f]/.test(text)) {
    return "Folder ekspor mengandung karakter kontrol.";
  }
  if (!isAbsoluteFolder(text)) {
    return "Folder ekspor harus path absolut (mis. D:\\Exports).";
  }
  for (const part of text.split(/[\\/]/)) {
    if (part.replace(/[. ]+$/, "").toLowerCase() === "server_samp_cef") {
      return "Folder ekspor ditolak library guard (SERVER_SAMP_CEF).";
    }
  }
  return null;
}

/**
 * Whether two folder spellings name the same folder for dialog
 * purposes: separators unified, trailing separator dropped, compared
 * case-insensitively (Windows semantics; harmless elsewhere because
 * the backend canonicalizes on set).
 */
export function isSameExportFolder(a: string, b: string): boolean {
  const norm = (value: string): string =>
    normalizeExportFolderInput(value)
      .replace(/[\\/]+/g, "\\")
      .replace(/\\+$/, "")
      .toLowerCase();
  return norm(a) === norm(b);
}
