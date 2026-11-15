import { z } from "zod";
import { canonicalUuidSchema } from "./bytes.js";
import { eventEnvelopeSchema } from "./envelope.js";
import { HTTP_REQUEST_MAX_BYTES, PAGE_MAX_EVENTS, PUBLIC_ISSUE_MAX } from "./limits.js";

const safeSeq = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const cursorSeq = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const publicIssueSchema = z.strictObject({
  path: z.string().min(1).max(200),
  code: z.string().min(1).max(80),
});

export const apiErrorCodeSchema = z.enum([
  "method_not_allowed",
  "not_found",
  "unsupported_media_type",
  "request_too_large",
  "unexpected_body",
  "invalid_json",
  "validation_failed",
  "unauthorized",
  "device_mismatch",
  "event_id_conflict",
  "nonce_reused",
  "vault_mismatch",
  "quota_exceeded",
  "rate_limited",
  "server_seq_exhausted",
  "response_order_invalid",
  "store_failed",
  "remote_store_not_configured",
]);

export const apiErrorSchema = z.strictObject({
  error: apiErrorCodeSchema,
  issues: z.array(publicIssueSchema).max(PUBLIC_ISSUE_MAX).optional(),
  issues_truncated: z.literal(true).optional(),
});

export const postEventResponseSchema = z.strictObject({
  event_id: canonicalUuidSchema,
  server_seq: safeSeq,
});

export const storedEventSchema = z.strictObject({
  server_seq: safeSeq,
  envelope: eventEnvelopeSchema,
});

export const listEventsResponseSchema = z.strictObject({
  events: z.array(storedEventSchema).max(PAGE_MAX_EVENTS),
});

export const syncStateResponseSchema = z.strictObject({
  vault_id: canonicalUuidSchema,
  latest_server_seq: cursorSeq,
});

export type ApiError = z.infer<typeof apiErrorSchema>;
export type StoredEventRecord = z.infer<typeof storedEventSchema>;

export interface PublicIssue {
  path: string;
  code: string;
}

export function publicIssues(error: {
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; code: string }>;
}): { issues: PublicIssue[]; issues_truncated?: true } {
  const issues = error.issues.slice(0, PUBLIC_ISSUE_MAX).map((issue) => ({
    path: issue.path.length === 0 ? "$" : issue.path.map((part) => String(part)).join("."),
    code: issue.code,
  }));
  if (error.issues.length > PUBLIC_ISSUE_MAX) return { issues, issues_truncated: true };
  return { issues };
}

const DECIMAL = /^(0|[1-9][0-9]*)$/;

function parseDecimal(value: string | null, min: number, max: number): number | null {
  if (value === null || !DECIMAL.test(value)) return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}

export function parseEventsQuery(params: URLSearchParams):
  | { ok: true; after: number; limit: number }
  | { ok: false; issues: PublicIssue[] } {
  const issues: PublicIssue[] = [];
  const after = parseDecimal(params.get("after"), 0, Number.MAX_SAFE_INTEGER);
  const limit = parseDecimal(params.get("limit"), 1, PAGE_MAX_EVENTS);
  if (after === null) issues.push({ path: "after", code: "invalid_server_seq_cursor" });
  if (limit === null) issues.push({ path: "limit", code: "invalid_page_limit" });
  if (after === null || limit === null) return { ok: false, issues };
  return { ok: true, after, limit };
}

export function eventsFollowServerSeq(
  events: ReadonlyArray<{ server_seq: number }>,
  after: number,
): boolean {
  let previous = after;
  for (const event of events) {
    if (!Number.isSafeInteger(event.server_seq) || event.server_seq <= previous) return false;
    previous = event.server_seq;
  }
  return events.length <= PAGE_MAX_EVENTS;
}

export function nextServerSeq(latest: number):
  | { ok: true; value: number }
  | { ok: false; error: "server_seq_exhausted" } {
  if (!Number.isSafeInteger(latest) || latest < 0) return { ok: false, error: "server_seq_exhausted" };
  const value = latest + 1;
  if (!Number.isSafeInteger(value)) return { ok: false, error: "server_seq_exhausted" };
  return { ok: true, value };
}

export function requestByteLengthAllowed(byteLength: number): boolean {
  return Number.isSafeInteger(byteLength) && byteLength >= 0 && byteLength <= HTTP_REQUEST_MAX_BYTES;
}
