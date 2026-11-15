import { canonicalUuidSchema, decodeBase64Url } from "@noah/protocol";
import type { D1Database } from "@cloudflare/workers-types";
import { tokenHash } from "./auth.js";
import { applyLocalSchema } from "./schema.js";

export async function provisionLocalDevice(db: D1Database, input: {
  vaultId: string;
  deviceId: string;
  token: Uint8Array;
}): Promise<{ ok: true } | { ok: false; reason: "provision_invalid" | "provision_failed" }> {
  if (!canonicalUuidSchema.safeParse(input.vaultId).success || !canonicalUuidSchema.safeParse(input.deviceId).success) {
    return { ok: false, reason: "provision_invalid" };
  }
  if (input.token.byteLength < 32) return { ok: false, reason: "provision_invalid" };
  const hash = await tokenHash(input.token);
  const createdAt = new Date().toISOString();
  try {
    await applyLocalSchema(db);
    await db.batch([
      db.prepare("INSERT INTO vaults (vault_id, created_at) VALUES (?, ?) ON CONFLICT (vault_id) DO NOTHING").bind(input.vaultId, createdAt),
      db.prepare(
        "INSERT INTO devices (device_id, vault_id, token_hash, revoked_at, created_at) VALUES (?, ?, ?, NULL, ?)",
      ).bind(input.deviceId, input.vaultId, hash, createdAt),
    ]);
    return { ok: true };
  } catch {
    return { ok: false, reason: "provision_failed" };
  }
}

export async function revokeLocalDevice(db: D1Database, deviceId: string): Promise<{ ok: true } | { ok: false; reason: "provision_invalid" | "provision_failed" }> {
  if (!canonicalUuidSchema.safeParse(deviceId).success) return { ok: false, reason: "provision_invalid" };
  try {
    await db.prepare("UPDATE devices SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL").bind(new Date().toISOString(), deviceId).run();
    return { ok: true };
  } catch {
    return { ok: false, reason: "provision_failed" };
  }
}

export function tokenFromLocalInput(text: string): Uint8Array | null {
  const trimmed = text.trim();
  const bytes = decodeBase64Url(trimmed);
  if (bytes === null || bytes.byteLength < 32) return null;
  return bytes;
}
