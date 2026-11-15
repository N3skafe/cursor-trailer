import { realpathSync, statSync } from "node:fs";
import path from "node:path";

export function canonicalizeProjectPath(input: string):
  | { ok: true; path: string }
  | { ok: false; reason: "path_not_found" | "path_not_directory" } {
  const trimmed = input.trim();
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
