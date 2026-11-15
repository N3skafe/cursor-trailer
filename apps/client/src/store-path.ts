import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const STORE_DIR_NAME = "CursorMemoryBridge";

export interface StorePathContext {
  repoRoot: string | null;
  cloudRoots: readonly string[];
  localAppData: string | undefined;
}

export function sourceRepoRoot(): string | null {
  let current = path.dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 8; depth += 1) {
    const manifest = path.join(current, "package.json");
    if (existsSync(manifest) && existsSync(path.join(current, "apps")) && existsSync(path.join(current, "packages"))) {
      try {
        const parsed = JSON.parse(readFileSync(manifest, "utf8")) as { name?: string };
        if (parsed.name === "noah-memory-bridge") return current;
      } catch {
        return null;
      }
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

export function cloudSyncRoots(): string[] {
  const home = process.env.USERPROFILE;
  const candidates = [
    process.env.OneDrive,
    process.env.OneDriveConsumer,
    process.env.OneDriveCommercial,
    home === undefined ? undefined : path.join(home, "OneDrive"),
    home === undefined ? undefined : path.join(home, "Dropbox"),
    home === undefined ? undefined : path.join(home, "iCloudDrive"),
    home === undefined ? undefined : path.join(home, "Google Drive"),
  ];
  return candidates.filter((candidate): candidate is string => candidate !== undefined && candidate.length > 0 && existsSync(candidate));
}

export function currentStorePathContext(): StorePathContext {
  return {
    repoRoot: sourceRepoRoot(),
    cloudRoots: cloudSyncRoots(),
    localAppData: process.env.LOCALAPPDATA,
  };
}

function isInside(candidate: string, root: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function classifyStoreDirectory(directory: string, context: StorePathContext):
  | { ok: true; directory: string }
  | { ok: false; reason: "store_path_in_source_repo" | "store_path_in_cloud_sync" } {
  const resolved = path.resolve(directory);
  if (context.repoRoot !== null && isInside(resolved, context.repoRoot)) {
    return { ok: false, reason: "store_path_in_source_repo" };
  }
  for (const root of context.cloudRoots) {
    if (isInside(resolved, root)) return { ok: false, reason: "store_path_in_cloud_sync" };
  }
  return { ok: true, directory: resolved };
}

export function defaultVaultDirectory(context = currentStorePathContext()):
  | { ok: true; directory: string }
  | { ok: false; reason: "localappdata_missing" | "store_path_in_source_repo" | "store_path_in_cloud_sync" } {
  if (context.localAppData === undefined || context.localAppData.length === 0) {
    return { ok: false, reason: "localappdata_missing" };
  }
  return classifyStoreDirectory(path.join(context.localAppData, STORE_DIR_NAME), context);
}
