import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import {
  AES_256_KEY_BYTES,
  AES_GCM,
  aadFieldsForEnvelope,
  canonicalAadBytes,
  canonicalUuidSchema,
  decodeBase64Url,
  encodeBase64Url,
  eventEnvelopeSchema,
  plaintextEventSchema,
  publicIssues,
  type EventEnvelope,
  type PlaintextEvent,
} from "@noah/protocol";
import { plaintextMatchesEnvelope, preparePlaintextEvent, type PrepareResult } from "@noah/core";

export interface SealInput {
  event: unknown;
  key: Uint8Array;
  keyId: string;
  nonce?: Uint8Array;
}

export type SealResult =
  | { ok: true; envelope: EventEnvelope }
  | Extract<PrepareResult, { ok: false }>
  | { ok: false; status: "failed"; reason: "invalid_key_length" | "invalid_nonce" | "invalid_key_id" };

export function encryptAesGcm(input: {
  plaintext: Uint8Array;
  key: Uint8Array;
  nonce: Uint8Array;
  aad: Uint8Array;
}): { ciphertext: Uint8Array; authTag: Uint8Array } | { error: "invalid_key_length" | "invalid_nonce" } {
  if (input.key.byteLength !== AES_256_KEY_BYTES) return { error: "invalid_key_length" };
  if (input.nonce.byteLength !== AES_GCM.nonceBytes) return { error: "invalid_nonce" };
  const cipher = createCipheriv(AES_GCM.algorithm, input.key, input.nonce, {
    authTagLength: AES_GCM.tagBytes,
  });
  cipher.setAAD(input.aad);
  const ciphertext = Buffer.concat([cipher.update(input.plaintext), cipher.final()]);
  return { ciphertext: new Uint8Array(ciphertext), authTag: new Uint8Array(cipher.getAuthTag()) };
}

export function decryptAesGcm(input: {
  ciphertext: Uint8Array;
  authTag: Uint8Array;
  key: Uint8Array;
  nonce: Uint8Array;
  aad: Uint8Array;
}): { ok: true; plaintext: Uint8Array } | { ok: false; error: "invalid_key_length" | "invalid_nonce" | "authentication_failed" | "plaintext_too_large" } {
  if (input.key.byteLength !== AES_256_KEY_BYTES) return { ok: false, error: "invalid_key_length" };
  if (input.nonce.byteLength !== AES_GCM.nonceBytes) return { ok: false, error: "invalid_nonce" };
  if (input.authTag.byteLength !== AES_GCM.tagBytes) return { ok: false, error: "authentication_failed" };
  let plaintext: Uint8Array;
  try {
    const decipher = createDecipheriv(AES_GCM.algorithm, input.key, input.nonce, {
      authTagLength: AES_GCM.tagBytes,
    });
    decipher.setAAD(input.aad);
    decipher.setAuthTag(input.authTag);
    plaintext = new Uint8Array(Buffer.concat([decipher.update(input.ciphertext), decipher.final()]));
  } catch {
    return { ok: false, error: "authentication_failed" };
  }
  if (plaintext.byteLength > AES_GCM.plaintextMaxBytes) {
    plaintext.fill(0);
    return { ok: false, error: "plaintext_too_large" };
  }
  return { ok: true, plaintext };
}

export function sealPlaintextEvent(input: SealInput): SealResult {
  const prepared = preparePlaintextEvent(input.event);
  if (!prepared.ok) return prepared;
  if (!canonicalUuidSchema.safeParse(input.keyId).success) {
    return { ok: false, status: "failed", reason: "invalid_key_id" };
  }
  const nonce = input.nonce ?? new Uint8Array(randomBytes(AES_GCM.nonceBytes));
  const fields = aadFieldsForEnvelope({
    protocol_version: 1,
    vault_id: prepared.event.vault_id,
    project_id: prepared.event.project_id,
    device_id: prepared.event.device_id,
    event_id: prepared.event.event_id,
    key_id: input.keyId,
  });
  if (fields === null) return { ok: false, status: "failed", reason: "invalid_plaintext", issues: [] };
  const encrypted = encryptAesGcm({
    plaintext: new TextEncoder().encode(prepared.canonicalJson),
    key: input.key,
    nonce,
    aad: canonicalAadBytes(fields),
  });
  if ("error" in encrypted) return { ok: false, status: "failed", reason: encrypted.error };
  const envelope = eventEnvelopeSchema.safeParse({
    protocol_version: 1,
    vault_id: prepared.event.vault_id,
    project_id: prepared.event.project_id,
    device_id: prepared.event.device_id,
    event_id: prepared.event.event_id,
    key_id: input.keyId,
    nonce: encodeBase64Url(nonce),
    ciphertext: encodeBase64Url(encrypted.ciphertext),
    auth_tag: encodeBase64Url(encrypted.authTag),
  });
  if (!envelope.success) {
    return {
      ok: false,
      status: "failed",
      reason: "invalid_plaintext",
      issues: publicIssues(envelope.error).issues,
    };
  }
  return { ok: true, envelope: envelope.data };
}

export type OpenResult =
  | { ok: true; event: PlaintextEvent }
  | { ok: false; status: "failed"; reason: "invalid_key_length" | "invalid_envelope" | "authentication_failed" | "plaintext_invalid" | "plaintext_identity_mismatch" | "plaintext_too_large" };

export function openSealedEvent(envelope: unknown, key: Uint8Array): OpenResult {
  if (key.byteLength !== AES_256_KEY_BYTES) {
    return { ok: false, status: "failed", reason: "invalid_key_length" };
  }
  const parsed = eventEnvelopeSchema.safeParse(envelope);
  if (!parsed.success) return { ok: false, status: "failed", reason: "invalid_envelope" };
  const fields = aadFieldsForEnvelope(parsed.data);
  const nonce = decodeBase64Url(parsed.data.nonce);
  const ciphertext = decodeBase64Url(parsed.data.ciphertext);
  const authTag = decodeBase64Url(parsed.data.auth_tag);
  if (fields === null || nonce === null || ciphertext === null || authTag === null) {
    return { ok: false, status: "failed", reason: "invalid_envelope" };
  }
  const decrypted = decryptAesGcm({
    ciphertext,
    authTag,
    key,
    nonce,
    aad: canonicalAadBytes(fields),
  });
  if (!decrypted.ok) {
    if (decrypted.error === "plaintext_too_large") {
      return { ok: false, status: "failed", reason: "plaintext_too_large" };
    }
    return { ok: false, status: "failed", reason: "authentication_failed" };
  }
  const plaintext = decrypted.plaintext;
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plaintext));
  } catch {
    return { ok: false, status: "failed", reason: "plaintext_invalid" };
  }
  const event = plaintextEventSchema.safeParse(json);
  if (!event.success) return { ok: false, status: "failed", reason: "plaintext_invalid" };
  if (!plaintextMatchesEnvelope(event.data, parsed.data)) {
    return { ok: false, status: "failed", reason: "plaintext_identity_mismatch" };
  }
  return { ok: true, event: event.data };
}
