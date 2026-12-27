// P7-6 — shared production-path guard + own-temp-dir handling for every
// validation/report script that accepts a filesystem path (flag, env, or
// a path derived from one of those / returned by discovery).
//
// Safety fence (Bent): D:\SERVER_SAMP_CEF (production) is never touched —
// not read, not executed from, not stat'ed by the script's own logic.
// Every path a script is about to use is checked here BEFORE anything
// runs; a refusal is exit 2 (prerequisite), never a partial run.
//
// Canonicalisation rules:
//   * separators and case are normalised (`\` and `/` alike, any case);
//   * only an exact path segment `SERVER_SAMP_CEF` is forbidden — a
//     different name that merely contains it (`SERVER_SAMP_CEF_BACKUP`,
//     `MY_SERVER_SAMP_CEF`) is a different folder and stays allowed;
//   * `.` / `..` are resolved lexically, so `D:\x\..\SERVER_SAMP_CEF`
//     is caught and `D:\SERVER_SAMP_CEF\..\x` (which does not point into
//     production) is not a false positive;
//   * Windows spellings are folded: `\\?\D:\...`, `\\?\UNC\...`, UNC
//     shares, drive-relative `D:SERVER_SAMP_CEF`, and trailing dots /
//     spaces per segment (Windows strips those, so `SERVER_SAMP_CEF.`
//     is the production folder);
//   * when the path (or its nearest existing ancestor) exists on this
//     machine, realpath is checked too, so a junction/symlink into
//     production is refused even when the spelled path looks innocent,
//     including a not-yet-existing tail below such a link;
//   * a path that does not exist at all is still checked lexically.
// The refusal message always names the canonical path (and the realpath
// when a link is what leads into production).

import { existsSync, lstatSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

export const FORBIDDEN_SEGMENT = "SERVER_SAMP_CEF";

/** Refusal error: exitCode 2 so runMain treats it as a prerequisite. */
export class ForbiddenPathError extends Error {
  constructor(message) {
    super(message);
    this.name = "ForbiddenPathError";
    this.exitCode = 2;
  }
}

/**
 * Lexically canonicalise a path spelling (either separator, any OS):
 * fold `.`/`..`, drop duplicate separators and Windows trailing
 * dots/spaces per segment. Returns { canonical, segments, absolute }
 * where segments are the canonical segments (drive/UNC root included
 * as leading segments) in their original case.
 */
export function canonicalGuardPath(rawPath) {
  let s = String(rawPath).trim();
  if (
    s.length >= 2 &&
    ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))
  ) {
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/\\/g, "/");
  // Extended-length prefixes: \\?\D:\... and \\?\UNC\host\share\...
  s = s.replace(/^\/\/\?\/UNC\//i, "//").replace(/^\/\/\?\//, "");

  let prefix = "";
  let rest = s;
  let absolute = false;
  let rootSegments = 0; // segments `..` may not pop (UNC host+share)
  const drive = /^([a-zA-Z]):(\/)?/.exec(s);
  if (s.startsWith("//")) {
    prefix = "//";
    rest = s.slice(2);
    absolute = true;
    rootSegments = 2;
  } else if (drive) {
    // `D:/...` absolute; `D:...` drive-relative — either way the
    // segments after the drive are what matters, and `..` cannot pop
    // the drive itself.
    prefix = `${drive[1].toUpperCase()}:/`;
    rest = s.slice(drive[0].length);
    absolute = true;
    rootSegments = 0;
  } else if (s.startsWith("/")) {
    prefix = "/";
    rest = s.slice(1);
    absolute = true;
  }

  const segments = [];
  for (const part of rest.split("/")) {
    if (part === "") continue;
    // Windows strips trailing spaces, then trailing dots, from each
    // segment — but `.`/`..` themselves are traversal, checked first.
    const trimmed = part.replace(/ +$/, "");
    if (trimmed === ".") continue;
    const seg = trimmed === ".." ? ".." : trimmed.replace(/[. ]+$/, "");
    if (seg === "") continue;
    if (seg === "..") {
      const last = segments[segments.length - 1];
      if (last !== undefined && last !== ".." && segments.length > rootSegments) {
        segments.pop();
      } else if (!absolute) {
        segments.push("..");
      }
      // Absolute paths clamp at the root, like the OS does.
      continue;
    }
    segments.push(seg);
  }

  const canonical = prefix + segments.join("/") || (absolute ? prefix : ".");
  return { canonical, segments, absolute };
}

function hasForbiddenSegment(segments) {
  return segments.some((seg) => seg.toUpperCase() === FORBIDDEN_SEGMENT);
}

/**
 * Realpath-based canonical form when the path or an ancestor exists on
 * this machine; null when nothing exists to resolve (pure lexical check
 * applies) or the spelling is foreign to this OS (a Windows drive/UNC
 * path on POSIX cannot be stat'ed here and must not be resolved against
 * the local cwd).
 */
function realCanonicalGuardPath(rawPath) {
  const spelled = String(rawPath).trim().replace(/^["']|["']$/g, "");
  const windowsSpelling = /^[a-zA-Z]:/.test(spelled) || spelled.startsWith("\\\\");
  if (windowsSpelling && process.platform !== "win32") return null;

  let ancestor = spelled;
  const tail = [];
  for (;;) {
    if (existsSync(ancestor)) break;
    const parent = dirname(ancestor);
    if (parent === ancestor) return null;
    tail.unshift(basename(ancestor));
    ancestor = parent;
  }
  let real;
  try {
    real = realpathSync(ancestor);
  } catch {
    return null;
  }
  const joined = tail.length > 0 ? join(real, ...tail) : real;
  return canonicalGuardPath(joined);
}

/**
 * Forbidden-path refusal for ANY supplied path. Returns an error message
 * string when the path points into production, null when it is allowed
 * (or empty/absent, for optional flags).
 */
export function forbiddenPathError(label, path) {
  if (path === undefined || path === null || String(path).trim() === "") return null;
  const lexical = canonicalGuardPath(path);
  const real = realCanonicalGuardPath(path);
  const lexicalBad = hasForbiddenSegment(lexical.segments);
  const realBad = real !== null && hasForbiddenSegment(real.segments);
  if (!lexicalBad && !realBad) return null;
  const shown = lexicalBad ? lexical.canonical : real.canonical;
  let message =
    `${label} menunjuk ${FORBIDDEN_SEGMENT} (produksi) — ditolak sebelum apa pun ` +
    `dijalankan/dibaca/dieksekusi. Path kanonik: ${shown}`;
  if (realBad && real.canonical !== shown) {
    message += ` (hasil realpath: ${real.canonical})`;
  }
  if (String(path) !== shown) message += ` (diberikan: ${path})`;
  message += ". Pakai folder lain, mis. D:\\Projects\\GM_MAPPING.";
  return message;
}

/** Check a {label: path} map; returns the first refusal message or null. */
export function firstForbiddenPath(pathsByLabel) {
  for (const [label, path] of Object.entries(pathsByLabel)) {
    const error = forbiddenPathError(label, path);
    if (error) return error;
  }
  return null;
}

/**
 * Throw ForbiddenPathError (exit 2) on the first production path in the
 * map. Call as the very first step of a script's main, before CDP,
 * existence checks, reads, or spawns.
 */
export function assertNoForbiddenPaths(pathsByLabel) {
  const error = firstForbiddenPath(pathsByLabel);
  if (error) throw new ForbiddenPathError(error);
}

/** For scripts without runMain: refuse with exit 2 before anything runs. */
export function assertNoForbiddenPathsOrExit(scriptLabel, pathsByLabel) {
  try {
    assertNoForbiddenPaths(pathsByLabel);
  } catch (error) {
    console.error(`[${scriptLabel}] PRASYARAT TIDAK TERPENUHI (exit 2): ${error.message}`);
    process.exit(2);
  }
}

/** Single-path form of assertNoForbiddenPaths (discovery/DB-derived). */
export function assertNoForbiddenPath(label, path) {
  assertNoForbiddenPaths({ [label]: path });
}

// ------------------------------------------------------------------ temp
//
// Runtime temp dirs are created with mkdtempSync (random suffix, never a
// predictable `gtoe-runtime-<pid>` name a planted junction could squat)
// and removed recursively ONLY when this process created them: the
// registry below plus prefix + parent + not-a-symlink verification.
// A foreign directory that merely matches the prefix is refused, loudly,
// instead of being deleted.

const ownTempDirs = new Map(); // resolve(dir) -> prefix

/** Create a random temp dir under os.tmpdir() and register ownership. */
export function makeOwnTempDir(prefix) {
  if (!/^[a-z0-9][a-z0-9-]*-$/.test(prefix)) {
    throw new Error(`prefix temp tidak valid: ${prefix}`);
  }
  const dir = mkdtempSync(join(tmpdir(), prefix));
  ownTempDirs.set(resolve(dir), prefix);
  return dir;
}

/**
 * Recursively remove a temp dir this process created with
 * makeOwnTempDir. Verifies registry ownership, parent === os.tmpdir(),
 * basename prefix, and that the path is a real directory (not a
 * symlink/junction) before deleting. Throws instead of deleting when
 * any check fails. Returns true when removed, false when already gone.
 */
export function removeOwnTempDir(dir) {
  const resolved = resolve(String(dir));
  const prefix = ownTempDirs.get(resolved);
  if (prefix === undefined) {
    throw new Error(
      `menolak menghapus rekursif ${resolved}: bukan direktori temp yang dibuat proses ini`,
    );
  }
  if (dirname(resolved) !== resolve(tmpdir()) || !basename(resolved).startsWith(prefix)) {
    throw new Error(
      `menolak menghapus rekursif ${resolved}: parent/prefix tidak cocok dengan temp buatan sendiri (${prefix}* di ${tmpdir()})`,
    );
  }
  let stat;
  try {
    stat = lstatSync(resolved);
  } catch {
    ownTempDirs.delete(resolved);
    return false;
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error(
      `menolak menghapus rekursif ${resolved}: bukan direktori asli (symlink/junction atau file)`,
    );
  }
  rmSync(resolved, { recursive: true, force: true });
  ownTempDirs.delete(resolved);
  return true;
}
