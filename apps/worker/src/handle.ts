import {
  eventEnvelopeSchema,
  eventsFollowServerSeq,
  listEventsResponseSchema,
  parseEventsQuery,
  postEventResponseSchema,
  publicIssues,
  syncStateResponseSchema,
} from "@noah/protocol";
import { error, isJsonContentType, json, readLimitedBody } from "./http.js";
import type { VaultStore } from "./store.js";

export async function handleVaultRequest(request: Request, store: VaultStore): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "DELETE") return error(405, { error: "method_not_allowed" });

  if (url.pathname === "/v1/sync-state") {
    if (request.method !== "GET") return error(405, { error: "method_not_allowed" });
    const body = await readLimitedBody(request);
    if (!body.ok) return body.response;
    if (body.bytes.byteLength > 0) return error(400, { error: "unexpected_body" });
    return json(200, syncStateResponseSchema.parse({
      vault_id: store.vaultId,
      latest_server_seq: await store.latestServerSeq(),
    }));
  }

  if (url.pathname !== "/v1/events") return error(404, { error: "not_found" });
  if (request.method === "GET") return listEvents(request, store);
  if (request.method === "POST") return postEvent(request, store);
  return error(405, { error: "method_not_allowed" });
}

async function listEvents(request: Request, store: VaultStore): Promise<Response> {
  const body = await readLimitedBody(request);
  if (!body.ok) return body.response;
  if (body.bytes.byteLength > 0) return error(400, { error: "unexpected_body" });
  const query = parseEventsQuery(new URL(request.url).searchParams);
  if (!query.ok) return error(400, { error: "validation_failed", issues: query.issues });
  const events = await store.listAfter(query.after, query.limit);
  if (!eventsFollowServerSeq(events, query.after)) {
    return error(500, { error: "response_order_invalid" });
  }
  return json(200, listEventsResponseSchema.parse({ events }));
}

async function postEvent(request: Request, store: VaultStore): Promise<Response> {
  if (!isJsonContentType(request.headers.get("content-type"))) {
    return error(415, { error: "unsupported_media_type" });
  }
  const body = await readLimitedBody(request);
  if (!body.ok) return body.response;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(body.bytes));
  } catch {
    return error(400, { error: "invalid_json" });
  }
  const envelope = eventEnvelopeSchema.safeParse(parsed);
  if (!envelope.success) {
    const issues = publicIssues(envelope.error);
    return error(400, { error: "validation_failed", ...issues });
  }
  const appended = await store.append(envelope.data);
  if (!appended.ok) return error(statusForAppend(appended.error), { error: appended.error });
  return json(appended.replay ? 200 : 201, postEventResponseSchema.parse({
    event_id: envelope.data.event_id,
    server_seq: appended.server_seq,
  }));
}

function statusForAppend(code: "vault_mismatch" | "device_mismatch" | "event_id_conflict" | "nonce_reused" | "quota_exceeded" | "server_seq_exhausted" | "store_failed"): number {
  if (code === "event_id_conflict" || code === "nonce_reused") return 409;
  if (code === "quota_exceeded") return 429;
  if (code === "server_seq_exhausted" || code === "store_failed") return 500;
  return 400;
}
