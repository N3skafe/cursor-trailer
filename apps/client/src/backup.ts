import { hkdfSync, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  AES_256_KEY_BYTES,
  AES_GCM,
  canonicalUuidSchema,
  decodeBase64Url,
  encodeBase64Url,
} from "@noah/protocol";
import { decryptAesGcm, encryptAesGcm } from "./seal.js";

export const BACKUP_VERSION = 1;
export const BACKUP_SALT_VERSION = "noah-backup-salt/1";
export const BACKUP_CONTEXT_VERSION = "noah-backup-context/1";
export const BACKUP_KDF = "HKDF-SHA256";
export const RECOVERY_SECRET_BYTES = 32;
const BACKUP_PLAINTEXT_MAX = 1024;

export interface BackupPayload {
  vaultId: string;
  keyId: string;
  dataKey: Uint8Array;
}

function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function versionedSalt(randomSalt: Uint8Array): Uint8Array {
  const prefix = utf8(`${BACKUP_SALT_VERSION}\n`);
  const combined = new Uint8Array(prefix.byteLength + randomSalt.byteLength);
  combined.set(prefix, 0);
  combined.set(randomSalt, prefix.byteLength);
  return combined;
}

export function deriveBackupKey(recoverySecret: Uint8Array, randomSalt: Uint8Array):
  { ok: true; key: Uint8Array } | { ok: false; reason: "invalid_recovery_secret" | "invalid_backup_salt" } {
  if (recoverySecret.byteLength !== RECOVERY_SECRET_BYTES) return { ok: false, reason: "invalid_recovery_secret" };
  if (randomSalt.byteLength !== 32) return { ok: false, reason: "invalid_backup_salt" };
  const derived = hkdfSync(
    "sha256",
    recoverySecret,
    versionedSalt(randomSalt),
    utf8(BACKUP_CONTEXT_VERSION),
    AES_256_KEY_BYTES,
  );
  return { ok: true, key: new Uint8Array(derived) };
}

function backupAad(input: { salt: string; vaultId: string; keyId: string }): Uint8Array {
  const text = [
    "noah-backup-aad/1",
    `backup_version:${BACKUP_VERSION}`,
    `kdf:${BACKUP_KDF}`,
    `salt_version:${BACKUP_SALT_VERSION}`,
    `context_version:${BACKUP_CONTEXT_VERSION}`,
    `salt:${input.salt}`,
    `vault_id:${input.vaultId}`,
    `key_id:${input.keyId}`,
    "",
  ].join("\n");
  return utf8(text);
}

function payloadJson(payload: BackupPayload): string {
  return JSON.stringify({
    backup_payload_version: 1,
    vault_id: payload.vaultId,
    key_id: payload.keyId,
    data_key: encodeBase64Url(payload.dataKey),
  });
}

export async function createBackupFile(input: {
  filePath: string;
  recoverySecret: Uint8Array;
  payload: BackupPayload;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (input.payload.dataKey.byteLength !== AES_256_KEY_BYTES) return { ok: false, reason: "invalid_data_key" };
  if (!canonicalUuidSchema.safeParse(input.payload.vaultId).success || !canonicalUuidSchema.safeParse(input.payload.keyId).success) {
    return { ok: false, reason: "invalid_id" };
  }
  const salt = new Uint8Array(randomBytes(32));
  const derived = deriveBackupKey(input.recoverySecret, salt);
  if (!derived.ok) return derived;
  const plaintext = utf8(payloadJson(input.payload));
  if (plaintext.byteLength > BACKUP_PLAINTEXT_MAX) return { ok: false, reason: "backup_too_large" };
  const nonce = new Uint8Array(randomBytes(AES_GCM.nonceBytes));
  const saltText = encodeBase64Url(salt);
  const encrypted = encryptAesGcm({
    plaintext,
    key: derived.key,
    nonce,
    aad: backupAad({ salt: saltText, vaultId: input.payload.vaultId, keyId: input.payload.keyId }),
  });
  if ("error" in encrypted) return { ok: false, reason: encrypted.error };
  const document = JSON.stringify({
    backup_version: BACKUP_VERSION,
    kdf: BACKUP_KDF,
    salt_version: BACKUP_SALT_VERSION,
    context_version: BACKUP_CONTEXT_VERSION,
    salt: saltText,
    vault_id: input.payload.vaultId,
    key_id: input.payload.keyId,
    nonce: encodeBase64Url(nonce),
    ciphertext: encodeBase64Url(encrypted.ciphertext),
    auth_tag: encodeBase64Url(encrypted.authTag),
  });
  await mkdir(path.dirname(input.filePath), { recursive: true });
  await writeFile(input.filePath, document, { encoding: "utf8", flag: "wx" });
  return { ok: true };
}

export async function restoreBackupFile(input: {
  filePath: string;
  recoverySecret: Uint8Array;
}): Promise<{ ok: true; payload: BackupPayload } | { ok: false; reason: string }> {
  let text: string;
  try {
    text = await readFile(input.filePath, "utf8");
  } catch {
    return { ok: false, reason: "backup_missing" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: "backup_invalid" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, reason: "backup_invalid" };
  const record = parsed as Record<string, unknown>;
  if ("server_token" in record) return { ok: false, reason: "backup_invalid" };
  if (record.backup_version !== BACKUP_VERSION || record.kdf !== BACKUP_KDF) return { ok: false, reason: "backup_version_unsupported" };
  if (record.salt_version !== BACKUP_SALT_VERSION || record.context_version !== BACKUP_CONTEXT_VERSION) {
    return { ok: false, reason: "backup_version_unsupported" };
  }
  if (typeof record.salt !== "string" || typeof record.vault_id !== "string" || typeof record.key_id !== "string") {
    return { ok: false, reason: "backup_invalid" };
  }
  if (typeof record.nonce !== "string" || typeof record.ciphertext !== "string" || typeof record.auth_tag !== "string") {
    return { ok: false, reason: "backup_invalid" };
  }
  const salt = decodeBase64Url(record.salt);
  const nonce = decodeBase64Url(record.nonce);
  const ciphertext = decodeBase64Url(record.ciphertext);
  const authTag = decodeBase64Url(record.auth_tag);
  if (salt === null || nonce === null || ciphertext === null || authTag === null) return { ok: false, reason: "backup_invalid" };
  if (ciphertext.byteLength > BACKUP_PLAINTEXT_MAX) return { ok: false, reason: "backup_too_large" };
  const derived = deriveBackupKey(input.recoverySecret, salt);
  if (!derived.ok) return derived;
  const decrypted = decryptAesGcm({
    ciphertext,
    authTag,
    key: derived.key,
    nonce,
    aad: backupAad({ salt: record.salt, vaultId: record.vault_id, keyId: record.key_id }),
  });
  if (!decrypted.ok) return { ok: false, reason: decrypted.error === "plaintext_too_large" ? "backup_too_large" : "authentication_failed" };
  let payloadJsonText: unknown;
  try {
    payloadJsonText = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decrypted.plaintext));
  } catch {
    return { ok: false, reason: "backup_invalid" };
  }
  if (payloadJsonText === null || typeof payloadJsonText !== "object" || Array.isArray(payloadJsonText)) {
    return { ok: false, reason: "backup_invalid" };
  }
  const payload = payloadJsonText as Record<string, unknown>;
  if ("server_token" in payload) return { ok: false, reason: "backup_invalid" };
  if (payload.backup_payload_version !== 1 || payload.vault_id !== record.vault_id || payload.key_id !== record.key_id) {
    return { ok: false, reason: "backup_invalid" };
  }
  if (typeof payload.data_key !== "string") return { ok: false, reason: "backup_invalid" };
  const dataKey = decodeBase64Url(payload.data_key);
  if (dataKey === null || dataKey.byteLength !== AES_256_KEY_BYTES) return { ok: false, reason: "backup_invalid" };
  return { ok: true, payload: { vaultId: record.vault_id, keyId: record.key_id, dataKey } };
}
