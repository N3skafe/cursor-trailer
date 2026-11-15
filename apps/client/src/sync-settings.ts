import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { classifySyncOrigin, type SyncMode } from "./sync-origin.js";

const FILE_NAME = "sync-settings.json";

export interface SyncSettings {
  origin: string;
  mode: SyncMode;
}

export async function saveSyncSettings(directory: string, settings: SyncSettings): Promise<{ ok: true } | { ok: false; reason: string }> {
  const classified = classifySyncOrigin(settings.origin, settings.mode);
  if (!classified.ok) return classified;
  const body = JSON.stringify({ version: 1, origin: classified.origin, mode: settings.mode });
  await writeFile(path.join(directory, FILE_NAME), body, { encoding: "utf8" });
  return { ok: true };
}

export async function loadSyncSettings(directory: string): Promise<{ ok: true; settings: SyncSettings } | { ok: false; reason: string }> {
  let text: string;
  try {
    text = await readFile(path.join(directory, FILE_NAME), "utf8");
  } catch {
    return { ok: false, reason: "sync_origin_missing" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: "sync_origin_invalid" };
  }
  if (parsed === null || typeof parsed !== "object") return { ok: false, reason: "sync_origin_invalid" };
  const record = parsed as { version?: unknown; origin?: unknown; mode?: unknown };
  if (record.version !== 1 || typeof record.origin !== "string") return { ok: false, reason: "sync_origin_invalid" };
  if (record.mode !== "production" && record.mode !== "test") return { ok: false, reason: "sync_origin_invalid" };
  const classified = classifySyncOrigin(record.origin, record.mode);
  if (!classified.ok) return classified;
  return { ok: true, settings: { origin: classified.origin, mode: record.mode } };
}
