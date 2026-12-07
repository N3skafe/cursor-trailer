import { eventEnvelopeSchema, eventsFollowServerSeq, listEventsResponseSchema, parseEventsQuery, postEventResponseSchema, publicIssues, syncStateResponseSchema } from "@noah/protocol";
import type { D1Database } from "@cloudflare/workers-types";
import { enforceAccountGate, type AccountGateNamespace } from "./account-gate.js";
import { bearerTokenBytes, tokenHash } from "./auth.js";
import { D1VaultStore } from "./d1-store.js";
import { error, isJsonContentType, json, readLimitedBody } from "./http.js";
import { authFailureIsLimited } from "./isolate-limit.js";

const DEVICE_EVENT_QUOTA = 1000;
const DATABASE_BYTE_QUOTA = 32 * 1024 * 1024;
const AUTH_FAILURE_LIMIT = 8;

export interface WorkerEnv {
  DB?: D1Database;
  REQUEST_GATE?: AccountGateNamespace;
  NOAH_DEVICE_EVENT_QUOTA?: string;
  NOAH_DATABASE_BYTE_QUOTA?: string;
  NOAH_AUTH_FAILURE_LIMIT?: string;
}

interface DeviceAuth {
  deviceId: string;
  vaultId: string;
}

function positiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || !/^[1-9][0-9]*$/.test(value)) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}

async function authenticate(request: Request, db: D1Database, failureLimit: number): Promise<
  | { ok: true; auth: DeviceAuth }
  | { ok: false; response: Response }
> {
  const token = bearerTokenBytes(request.headers.get("authorization"));
  const presented = token === null ? "absent" : await tokenHash(token);
  if (token === null) {
    if (authFailureIsLimited(presented, failureLimit)) return { ok: false, response: error(429, { error: "rate_limited" }) };
    return { ok: false, response: error(401, { error: "unauthorized" }) };
  }
  let row: { device_id: string; vault_id: string; revoked_at: string | null } | null;
  try {
    row = await db.prepare(
      "SELECT device_id, vault_id, revoked_at FROM devices WHERE token_hash = ?",
    ).bind(presented).first<{ device_id: string; vault_id: string; revoked_at: string | null }>();
  } catch {
    return { ok: false, response: error(500, { error: "store_failed" }) };
  }
  if (row === null || (row.revoked_at !== null && row.revoked_at !== undefined)) {
    if (authFailureIsLimited(presented, failureLimit)) return { ok: false, response: error(429, { error: "rate_limited" }) };
    return { ok: false, response: error(401, { error: "unauthorized" }) };
  }
  return { ok: true, auth: { deviceId: row.device_id, vaultId: row.vault_id } };
}

export async function handleWorkerFetch(request: Request, env: WorkerEnv): Promise<Response> {
  try {
    if (env.REQUEST_GATE !== undefined) {
      const gated = await enforceAccountGate(env.REQUEST_GATE);
      if (!gated.ok) return gated.response;
    }
    const body = await readLimitedBody(request);
    if (!body.ok) return body.response;
    if (env.DB === undefined) return error(503, { error: "remote_store_not_configured" });
    const auth = await authenticate(request, env.DB, positiveInt(env.NOAH_AUTH_FAILURE_LIMIT, AUTH_FAILURE_LIMIT));
    if (!auth.ok) return auth.response;
    const store = new D1VaultStore(env.DB, {
      deviceEvents: positiveInt(env.NOAH_DEVICE_EVENT_QUOTA, DEVICE_EVENT_QUOTA),
      databaseBytes: positiveInt(env.NOAH_DATABASE_BYTE_QUOTA, DATABASE_BYTE_QUOTA),
    });
    const url = new URL(request.url);
    if (url.pathname === "/v1/sync-state") return syncState(request, body.bytes, store, auth.auth);
    if (url.pathname !== "/v1/events") return error(404, { error: "not_found" });
    if (request.method === "GET") return listEvents(request, body.bytes, store, auth.auth.vaultId);
    if (request.method === "POST") return postEvent(request, body.bytes, store, auth.auth);
    return error(405, { error: "method_not_allowed" });
  } catch {
    return error(500, { error: "store_failed" });
  }
}

async function syncState(request: Request, bytes: Uint8Array, store: D1VaultStore, auth: DeviceAuth): Promise<Response> {
  if (request.method !== "GET") return error(405, { error: "method_not_allowed" });
  if (bytes.byteLength > 0) return error(400, { error: "unexpected_body" });
  const latest = await store.latestServerSeq(auth.vaultId);
  return json(200, syncStateResponseSchema.parse({ vault_id: auth.vaultId, latest_server_seq: latest }));
}

async function listEvents(request: Request, bytes: Uint8Array, store: D1VaultStore, vaultId: string): Promise<Response> {
  if (bytes.byteLength > 0) return error(400, { error: "unexpected_body" });
  const query = parseEventsQuery(new URL(request.url).searchParams);
  if (!query.ok) return error(400, { error: "validation_failed", issues: query.issues });
  const events = await store.listAfter(vaultId, query.after, query.limit);
  if (!eventsFollowServerSeq(events, query.after)) return error(500, { error: "response_order_invalid" });
  return json(200, listEventsResponseSchema.parse({ events }));
}

async function postEvent(request: Request, bytes: Uint8Array, store: D1VaultStore, auth: DeviceAuth): Promise<Response> {
  if (!isJsonContentType(request.headers.get("content-type"))) return error(415, { error: "unsupported_media_type" });
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
  } catch {
    return error(400, { error: "invalid_json" });
  }
  const envelope = eventEnvelopeSchema.safeParse(parsed);
  if (!envelope.success) return error(400, { error: "validation_failed", ...publicIssues(envelope.error) });
  if (envelope.data.vault_id !== auth.vaultId) return error(400, { error: "vault_mismatch" });
  if (envelope.data.device_id !== auth.deviceId) return error(400, { error: "device_mismatch" });
  const appended = await store.append(envelope.data);
  if (!appended.ok) {
    const status = appended.error === "event_id_conflict" || appended.error === "nonce_reused" ? 409
      : appended.error === "quota_exceeded" ? 429
        : appended.error === "store_failed" || appended.error === "server_seq_exhausted" ? 500
          : 400;
    return error(status, { error: appended.error });
  }
  return json(appended.replay ? 200 : 201, postEventResponseSchema.parse({
    event_id: envelope.data.event_id,
    server_seq: appended.server_seq,
  }));
}
