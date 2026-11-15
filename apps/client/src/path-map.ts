import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { canonicalUuidSchema } from "@noah/protocol";
import type { SecretStore } from "./secret-store.js";

export interface ProjectPathEntry {
  projectId: string;
  absolutePath: string;
  optedIn?: boolean;
  remoteUrl?: string | null;
  currentTaskId?: string | null;
}

const FILE_NAME = "path-map.dpapi";

function encode(entries: readonly ProjectPathEntry[]): Uint8Array | null {
  for (const entry of entries) {
    if (!canonicalUuidSchema.safeParse(entry.projectId).success) return null;
    if (entry.absolutePath.length === 0 || entry.absolutePath.includes("\0")) return null;
  }
  return new TextEncoder().encode(JSON.stringify({
    version: 2,
    entries: entries.map((entry) => ({
      project_id: entry.projectId,
      absolute_path: entry.absolutePath,
      opted_in: entry.optedIn !== false,
      remote_url: entry.remoteUrl ?? null,
      current_task_id: entry.currentTaskId ?? null,
    })),
  }));
}

export async function saveProjectPathMap(
  store: SecretStore,
  directory: string,
  entries: readonly ProjectPathEntry[],
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const encoded = encode(entries);
  if (encoded === null) return { ok: false, reason: "path_map_invalid" };
  const protectedBytes = await store.protect(encoded);
  if (!protectedBytes.ok) return { ok: false, reason: protectedBytes.reason };
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, FILE_NAME), protectedBytes.bytes);
  return { ok: true };
}

export async function loadProjectPathMap(
  store: SecretStore,
  directory: string,
): Promise<{ ok: true; entries: ProjectPathEntry[] } | { ok: false; reason: string }> {
  let stored: Uint8Array;
  try {
    stored = new Uint8Array(await readFile(path.join(directory, FILE_NAME)));
  } catch {
    return { ok: false, reason: "path_map_missing" };
  }
  const unprotected = await store.unprotect(stored);
  if (!unprotected.ok) return { ok: false, reason: unprotected.reason };
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(unprotected.bytes));
  } catch {
    return { ok: false, reason: "path_map_invalid" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, reason: "path_map_invalid" };
  const record = parsed as { version?: unknown; entries?: unknown };
  if ((record.version !== 1 && record.version !== 2) || !Array.isArray(record.entries)) {
    return { ok: false, reason: "path_map_invalid" };
  }
  const entries: ProjectPathEntry[] = [];
  for (const entry of record.entries) {
    if (entry === null || typeof entry !== "object") return { ok: false, reason: "path_map_invalid" };
    const raw = entry as {
      project_id?: unknown;
      absolute_path?: unknown;
      opted_in?: unknown;
      remote_url?: unknown;
      current_task_id?: unknown;
    };
    if (typeof raw.project_id !== "string" || typeof raw.absolute_path !== "string") {
      return { ok: false, reason: "path_map_invalid" };
    }
    if (!canonicalUuidSchema.safeParse(raw.project_id).success || raw.absolute_path.length === 0) {
      return { ok: false, reason: "path_map_invalid" };
    }
    entries.push({
      projectId: raw.project_id,
      absolutePath: raw.absolute_path,
      optedIn: raw.opted_in === false ? false : true,
      remoteUrl: typeof raw.remote_url === "string" ? raw.remote_url : null,
      currentTaskId: typeof raw.current_task_id === "string" ? raw.current_task_id : null,
    });
  }
  return { ok: true, entries };
}
