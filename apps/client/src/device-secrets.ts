import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { AES_256_KEY_BYTES, canonicalUuidSchema, decodeBase64Url, encodeBase64Url } from "@noah/protocol";
import type { SecretStore } from "./secret-store.js";

export interface DeviceSecrets {
  version: 1;
  vaultId: string;
  deviceId: string;
  keyId: string;
  dataKey: Uint8Array;
  serverToken: Uint8Array;
  recoveryExported: boolean;
}

export function createDeviceSecrets(input: {
  vaultId: string;
  keyId: string;
  dataKey: Uint8Array;
}): { ok: true; secrets: DeviceSecrets } | { ok: false; reason: "invalid_data_key" | "invalid_id" } {
  if (input.dataKey.byteLength !== AES_256_KEY_BYTES) return { ok: false, reason: "invalid_data_key" };
  if (!canonicalUuidSchema.safeParse(input.vaultId).success || !canonicalUuidSchema.safeParse(input.keyId).success) {
    return { ok: false, reason: "invalid_id" };
  }
  return {
    ok: true,
    secrets: {
      version: 1,
      vaultId: input.vaultId,
      deviceId: randomUUID(),
      keyId: input.keyId,
      dataKey: new Uint8Array(input.dataKey),
      serverToken: new Uint8Array(randomBytes(AES_256_KEY_BYTES)),
      recoveryExported: false,
    },
  };
}

export function encodeDeviceSecrets(secrets: DeviceSecrets): Uint8Array {
  const json = JSON.stringify({
    version: secrets.version,
    vault_id: secrets.vaultId,
    device_id: secrets.deviceId,
    key_id: secrets.keyId,
    data_key: encodeBase64Url(secrets.dataKey),
    server_token: encodeBase64Url(secrets.serverToken),
    recovery_exported: secrets.recoveryExported,
  });
  return new TextEncoder().encode(json);
}

export function decodeDeviceSecrets(bytes: Uint8Array): { ok: true; secrets: DeviceSecrets } | { ok: false; reason: "device_record_invalid" } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return { ok: false, reason: "device_record_invalid" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, reason: "device_record_invalid" };
  }
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record);
  const expected = ["version", "vault_id", "device_id", "key_id", "data_key", "server_token", "recovery_exported"];
  if (keys.length !== expected.length || expected.some((key) => !keys.includes(key))) {
    return { ok: false, reason: "device_record_invalid" };
  }
  if (record.version !== 1 || typeof record.recovery_exported !== "boolean") {
    return { ok: false, reason: "device_record_invalid" };
  }
  if (typeof record.vault_id !== "string" || typeof record.device_id !== "string" || typeof record.key_id !== "string") {
    return { ok: false, reason: "device_record_invalid" };
  }
  if (!canonicalUuidSchema.safeParse(record.vault_id).success
    || !canonicalUuidSchema.safeParse(record.device_id).success
    || !canonicalUuidSchema.safeParse(record.key_id).success) {
    return { ok: false, reason: "device_record_invalid" };
  }
  if (typeof record.data_key !== "string" || typeof record.server_token !== "string") {
    return { ok: false, reason: "device_record_invalid" };
  }
  const dataKey = decodeBase64Url(record.data_key);
  const serverToken = decodeBase64Url(record.server_token);
  if (dataKey === null || serverToken === null || dataKey.byteLength !== AES_256_KEY_BYTES || serverToken.byteLength !== AES_256_KEY_BYTES) {
    return { ok: false, reason: "device_record_invalid" };
  }
  return {
    ok: true,
    secrets: {
      version: 1,
      vaultId: record.vault_id,
      deviceId: record.device_id,
      keyId: record.key_id,
      dataKey,
      serverToken,
      recoveryExported: record.recovery_exported,
    },
  };
}

export async function saveDeviceSecrets(
  store: SecretStore,
  filePath: string,
  secrets: DeviceSecrets,
  mode: "create" | "replace" = "replace",
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const protectedBytes = await store.protect(encodeDeviceSecrets(secrets));
  if (!protectedBytes.ok) return protectedBytes;
  await mkdir(path.dirname(filePath), { recursive: true });
  if (mode === "replace") {
    await writeFile(filePath, protectedBytes.bytes);
    return { ok: true };
  }
  try {
    await writeFile(filePath, protectedBytes.bytes, { flag: "wx" });
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
    if (code === "EEXIST") return { ok: false, reason: "device_secrets_exist" };
    return { ok: false, reason: "device_record_write_failed" };
  }
  return { ok: true };
}

export async function loadDeviceSecrets(
  store: SecretStore,
  filePath: string,
): Promise<{ ok: true; secrets: DeviceSecrets } | { ok: false; reason: string }> {
  let stored: Uint8Array;
  try {
    stored = new Uint8Array(await readFile(filePath));
  } catch {
    return { ok: false, reason: "device_record_missing" };
  }
  const unprotected = await store.unprotect(stored);
  if (!unprotected.ok) return { ok: false, reason: unprotected.reason };
  return decodeDeviceSecrets(unprotected.bytes);
}
