import { lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import path from "node:path";
import { eventEnvelopeSchema, type EventEnvelope } from "@noah/protocol";
import { openVaultDatabase } from "./vault-db.js";

export const EVENT_BACKUP_MAX_EVENTS = 1_000;
export const EVENT_BACKUP_MAX_FILE_BYTES = 64 * 1024;
export const EVENT_BACKUP_MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const FILE_NAME = /^[1-9][0-9]{0,5}\.json$/;

interface BackupItem {
  envelope: EventEnvelope;
  serverSeq: number | null;
}

function inside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative.length > 0 && !relative.startsWith("..") && !path.isAbsolute(relative);
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await lstat(target);
    return true;
  } catch {
    return false;
  }
}

export async function exportEventBackup(input: {
  directory: string;
  vaultId: string;
  destination: string;
}): Promise<{ ok: true; eventCount: number } | { ok: false; reason: string }> {
  const opened = openVaultDatabase(input.directory);
  if (!opened.ok) return opened;
  let items: BackupItem[];
  try {
    items = opened.database.listEvents(input.vaultId).map((item) => ({
      envelope: item.envelope,
      serverSeq: item.serverSeq,
    }));
  } finally {
    opened.database.close();
  }
  if (items.length > EVENT_BACKUP_MAX_EVENTS) return { ok: false, reason: "backup_too_many_events" };
  let total = 0;
  const files = items.map((item, index) => {
    const body = JSON.stringify({ server_seq: item.serverSeq, envelope: item.envelope });
    const bytes = new TextEncoder().encode(body).byteLength;
    total += bytes;
    return { name: `${index + 1}.json`, body, bytes };
  });
  if (total > EVENT_BACKUP_MAX_TOTAL_BYTES || files.some((file) => file.bytes > EVENT_BACKUP_MAX_FILE_BYTES)) {
    return { ok: false, reason: "backup_too_large" };
  }
  const manifest = JSON.stringify({
    format: 1,
    kind: "ciphertext_events",
    vault_id: input.vaultId,
    files: files.map((file) => file.name),
    contains_server_token: false,
    contains_data_key: false,
  });
  if (await pathExists(input.destination)) return { ok: false, reason: "backup_destination_exists" };
  let createdDestination = false;
  try {
    await mkdir(input.destination);
    createdDestination = true;
    await mkdir(path.join(input.destination, "events"));
    await writeFile(path.join(input.destination, "manifest.json"), manifest, "utf8");
    for (const file of files) {
      await writeFile(path.join(input.destination, "events", file.name), file.body, "utf8");
    }
  } catch {
    if (createdDestination) {
      await rm(input.destination, { recursive: true, force: true }).catch(() => undefined);
      return { ok: false, reason: "backup_destination_rejected" };
    }
    if (await pathExists(input.destination)) return { ok: false, reason: "backup_destination_exists" };
    return { ok: false, reason: "backup_destination_rejected" };
  }
  return { ok: true, eventCount: files.length };
}

export async function importEventBackup(input: {
  directory: string;
  vaultId: string;
  deviceId: string;
  source: string;
}): Promise<{ ok: true; imported: number; reused: number } | { ok: false; reason: string }> {
  const staged = await stageBackup(input.source, input.vaultId);
  if (!staged.ok) return staged;
  const opened = openVaultDatabase(input.directory);
  if (!opened.ok) return opened;
  try {
    return opened.database.importCiphertextBatch(input.vaultId, staged.items, input.deviceId);
  } finally {
    opened.database.close();
  }
}

async function stageBackup(source: string, vaultId: string): Promise<
  | { ok: true; items: BackupItem[] }
  | { ok: false; reason: string }
> {
  let root: string;
  let eventsDir: string;
  try {
    root = realpathSync(source);
    eventsDir = realpathSync(path.join(root, "events"));
  } catch {
    return { ok: false, reason: "backup_invalid" };
  }
  if (!inside(root, eventsDir)) return { ok: false, reason: "backup_path_rejected" };
  let manifestRaw: string;
  try {
    manifestRaw = await readFile(path.join(root, "manifest.json"), "utf8");
  } catch {
    return { ok: false, reason: "backup_invalid" };
  }
  let manifest: { format?: unknown; kind?: unknown; vault_id?: unknown; files?: unknown; server_token?: unknown; data_key?: unknown };
  try {
    manifest = JSON.parse(manifestRaw) as typeof manifest;
  } catch {
    return { ok: false, reason: "backup_invalid" };
  }
  if (manifest.server_token !== undefined || manifest.data_key !== undefined) return { ok: false, reason: "backup_secret_rejected" };
  if (manifest.format !== 1 || manifest.kind !== "ciphertext_events" || manifest.vault_id !== vaultId) {
    return { ok: false, reason: "backup_invalid" };
  }
  if (!Array.isArray(manifest.files) || manifest.files.length > EVENT_BACKUP_MAX_EVENTS) {
    return { ok: false, reason: "backup_too_many_events" };
  }
  const names = manifest.files.filter((name): name is string => typeof name === "string");
  if (names.length !== manifest.files.length || new Set(names).size !== names.length) return { ok: false, reason: "backup_invalid" };
  if (names.some((name) => !FILE_NAME.test(name))) return { ok: false, reason: "backup_path_rejected" };
  const present = (await readdir(eventsDir)).sort();
  const expected = [...names].sort();
  if (present.length !== expected.length || present.some((name, index) => name !== expected[index])) {
    return { ok: false, reason: "backup_extra_file" };
  }
  const items: BackupItem[] = [];
  let total = 0;
  for (const name of names) {
    const filePath = realpathSync(path.join(eventsDir, name));
    if (!inside(eventsDir, filePath)) return { ok: false, reason: "backup_path_rejected" };
    const bytes = await readFile(filePath);
    total += bytes.byteLength;
    if (bytes.byteLength > EVENT_BACKUP_MAX_FILE_BYTES || total > EVENT_BACKUP_MAX_TOTAL_BYTES) {
      return { ok: false, reason: "backup_too_large" };
    }
    let parsed: { server_seq?: unknown; envelope?: unknown };
    try {
      parsed = JSON.parse(bytes.toString("utf8")) as typeof parsed;
    } catch {
      return { ok: false, reason: "backup_invalid" };
    }
    const envelope = eventEnvelopeSchema.safeParse(parsed.envelope);
    const serverSeq = parsed.server_seq === null ? null : parsed.server_seq;
    if (!envelope.success || envelope.data.vault_id !== vaultId) return { ok: false, reason: "backup_invalid" };
    if (serverSeq !== null && (typeof serverSeq !== "number" || !Number.isSafeInteger(serverSeq) || serverSeq < 1)) {
      return { ok: false, reason: "backup_invalid" };
    }
    if ("server_token" in envelope.data || "data_key" in envelope.data) return { ok: false, reason: "backup_secret_rejected" };
    items.push({ envelope: envelope.data, serverSeq });
  }
  return { ok: true, items };
}
