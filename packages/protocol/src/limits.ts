export const PROTOCOL_VERSION = 1;
export const SCHEMA_VERSION = 1;
export const PLAINTEXT_MAX_BYTES = 32 * 1024;
export const HTTP_REQUEST_MAX_BYTES = 64 * 1024;
export const PAGE_MAX_EVENTS = 10;
export const PARENT_EVENT_MAX = 16;
export const CHECKPOINT_FACT_MAX = 20;
export const RELATIVE_PATH_MAX = 256;
export const GCM_NONCE_BYTES = 12;
export const GCM_TAG_BYTES = 16;
export const AES_256_KEY_BYTES = 32;
export const PUBLIC_ISSUE_MAX = 50;

export const EVENT_TYPES = [
  "user_prompt",
  "assistant_response",
  "turn_end",
  "checkpoint",
  "decision",
] as const;

export const OMISSION_REASONS = [
  "plaintext_exceeds_32kib",
  "not_opted_in",
  "unsupported_content",
] as const;

export const FAILURE_REASONS = [
  "collector_error",
  "source_unavailable",
] as const;

export const FACT_SOURCES = ["agent_reported", "machine_observed"] as const;

export const TURN_STATUSES = ["completed", "aborted", "error"] as const;

export function schemaVersionForProtocol(protocolVersion: number): 1 | null {
  return protocolVersion === PROTOCOL_VERSION ? SCHEMA_VERSION : null;
}
