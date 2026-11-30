import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Cursor on Windows may send workspace_roots as "/w:/path" or a file:// URL.
 * Those forms fail Node path/fs checks unless normalized first.
 */
export function normalizeWorkspaceRootPath(input: string): string {
  let value = input.trim();
  if (value.length === 0) return value;
  if (/^file:/i.test(value)) {
    try {
      value = fileURLToPath(value);
    } catch {
      return value;
    }
  }
  // Cursor IDE Windows: "/c:/Users/..." or "/W:/side_projects/..."
  if (/^\/[A-Za-z]:[\\/]/.test(value) || /^\/[A-Za-z]:$/.test(value)) {
    value = value.slice(1);
  }
  return value;
}

export function canonicalizeProjectPath(input: string):
  | { ok: true; path: string }
  | { ok: false; reason: "path_not_found" | "path_not_directory" } {
  const trimmed = normalizeWorkspaceRootPath(input);
  if (trimmed.length === 0 || trimmed.includes("\0")) return { ok: false, reason: "path_not_found" };
  const normalized = path.win32.normalize(trimmed);
  let candidate = normalized;
  if (/^[A-Za-z]:$/.test(candidate)) candidate += "\\";
  try {
    const stat = statSync(candidate);
    if (!stat.isDirectory()) return { ok: false, reason: "path_not_directory" };
    let resolved = realpathSync.native(candidate);
    if (!/^[A-Za-z]:\\$/.test(resolved)) resolved = resolved.replace(/[\\/]+$/, "");
    return { ok: true, path: resolved };
  } catch {
    return { ok: false, reason: "path_not_found" };
  }
}

export function sameProjectPath(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}
