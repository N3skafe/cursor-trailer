import { z } from "zod";
import { canonicalUuidSchema, base64UrlBoundedSchema, base64UrlByteSchema } from "./bytes.js";
import { GCM_NONCE_BYTES, GCM_TAG_BYTES, PLAINTEXT_MAX_BYTES, PROTOCOL_VERSION } from "./limits.js";

export const eventEnvelopeSchema = z.strictObject({
  protocol_version: z.literal(PROTOCOL_VERSION),
  vault_id: canonicalUuidSchema,
  project_id: canonicalUuidSchema,
  device_id: canonicalUuidSchema,
  event_id: canonicalUuidSchema,
  key_id: canonicalUuidSchema,
  nonce: base64UrlByteSchema(GCM_NONCE_BYTES),
  ciphertext: base64UrlBoundedSchema(1, PLAINTEXT_MAX_BYTES),
  auth_tag: base64UrlByteSchema(GCM_TAG_BYTES),
});

export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;

export function canonicalEnvelopeJson(envelope: EventEnvelope): string {
  return JSON.stringify({
    protocol_version: envelope.protocol_version,
    vault_id: envelope.vault_id,
    project_id: envelope.project_id,
    device_id: envelope.device_id,
    event_id: envelope.event_id,
    key_id: envelope.key_id,
    nonce: envelope.nonce,
    ciphertext: envelope.ciphertext,
    auth_tag: envelope.auth_tag,
  });
}
