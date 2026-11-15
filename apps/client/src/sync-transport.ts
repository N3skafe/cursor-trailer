import { canonicalEnvelopeJson, encodeBase64Url, type EventEnvelope } from "@noah/protocol";
import { classifySyncOrigin, type SyncMode } from "./sync-origin.js";

export const SYNC_RESPONSE_MAX_BYTES = 1024 * 1024;

export type SyncHttpResult =
  | { ok: true; status: number; body: unknown; retryAfter: string | null }
  | { ok: false; reason: "network" | "timeout" | "redirect_rejected" | "response_too_large" };

export interface SyncClient {
  postEvent(envelope: EventEnvelope): Promise<SyncHttpResult>;
  listEvents(after: number, limit: number): Promise<SyncHttpResult>;
  syncState(): Promise<SyncHttpResult>;
}

async function readLimited(response: Response, maxBytes: number): Promise<Uint8Array | "too_large"> {
  const reader = response.body?.getReader();
  if (reader === undefined) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const step = await reader.read();
    if (step.done) break;
    total += step.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return "too_large";
    }
    chunks.push(step.value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export function createHttpSyncClient(input: {
  origin: string;
  mode: SyncMode;
  token: Uint8Array;
  timeoutMs?: number;
  maxResponseBytes?: number;
  fetchImpl?: typeof fetch;
}): { ok: true; client: SyncClient } | { ok: false; reason: string } {
  const classified = classifySyncOrigin(input.origin, input.mode);
  if (!classified.ok) return classified;
  const fetchImpl = input.fetchImpl ?? fetch;
  const timeoutMs = input.timeoutMs ?? 10_000;
  const maxResponseBytes = input.maxResponseBytes ?? SYNC_RESPONSE_MAX_BYTES;
  const authorization = `Bearer ${encodeBase64Url(input.token)}`;
  const origin = classified.origin;

  async function request(method: string, path: string, body?: string): Promise<SyncHttpResult> {
    const url = new URL(path, origin);
    if (url.origin !== origin) return { ok: false, reason: "redirect_rejected" };
    try {
      const response = await fetchImpl(url, {
        method,
        redirect: "error",
        headers: {
          authorization,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const bytes = await readLimited(response, maxResponseBytes);
      if (bytes === "too_large") return { ok: false, reason: "response_too_large" };
      let parsed: unknown = null;
      if (bytes.byteLength > 0) {
        try {
          parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
        } catch {
          return { ok: false, reason: "network" };
        }
      }
      return { ok: true, status: response.status, body: parsed, retryAfter: response.headers.get("retry-after") };
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message.toLowerCase().includes("redirect")) return { ok: false, reason: "redirect_rejected" };
      if (error instanceof Error && error.name === "TimeoutError") return { ok: false, reason: "timeout" };
      return { ok: false, reason: "network" };
    }
  }

  return {
    ok: true,
    client: {
      postEvent(envelope) {
        return request("POST", "/v1/events", canonicalEnvelopeJson(envelope));
      },
      listEvents(after, limit) {
        return request("GET", `/v1/events?after=${after}&limit=${limit}`);
      },
      syncState() {
        return request("GET", "/v1/sync-state");
      },
    },
  };
}
