import {
  GCM_NONCE_BYTES,
  GCM_TAG_BYTES,
  PLAINTEXT_MAX_BYTES,
  PROTOCOL_VERSION,
  SCHEMA_VERSION,
  schemaVersionForProtocol,
} from "./limits.js";

export interface AadFields {
  protocolVersion: typeof PROTOCOL_VERSION;
  schemaVersion: typeof SCHEMA_VERSION;
  vaultId: string;
  projectId: string;
  deviceId: string;
  eventId: string;
  keyId: string;
}

export function canonicalAadText(fields: AadFields): string {
  return [
    "noah-aad/1",
    `protocol_version:${fields.protocolVersion}`,
    `schema_version:${fields.schemaVersion}`,
    `vault_id:${fields.vaultId}`,
    `project_id:${fields.projectId}`,
    `device_id:${fields.deviceId}`,
    `event_id:${fields.eventId}`,
    `key_id:${fields.keyId}`,
    "",
  ].join("\n");
}

export function canonicalAadBytes(fields: AadFields): Uint8Array {
  return new TextEncoder().encode(canonicalAadText(fields));
}

export function aadFieldsForEnvelope(envelope: {
  protocol_version: number;
  vault_id: string;
  project_id: string;
  device_id: string;
  event_id: string;
  key_id: string;
}): AadFields | null {
  if (envelope.protocol_version !== PROTOCOL_VERSION) return null;
  const schemaVersion = schemaVersionForProtocol(envelope.protocol_version);
  if (schemaVersion !== SCHEMA_VERSION) return null;
  return {
    protocolVersion: PROTOCOL_VERSION,
    schemaVersion,
    vaultId: envelope.vault_id,
    projectId: envelope.project_id,
    deviceId: envelope.device_id,
    eventId: envelope.event_id,
    keyId: envelope.key_id,
  };
}

export const AES_GCM = {
  algorithm: "aes-256-gcm",
  nonceBytes: GCM_NONCE_BYTES,
  tagBytes: GCM_TAG_BYTES,
  plaintextMaxBytes: PLAINTEXT_MAX_BYTES,
} as const;
