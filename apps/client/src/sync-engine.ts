import {
  eventsFollowServerSeq,
  listEventsResponseSchema,
  PAGE_MAX_EVENTS,
  postEventResponseSchema,
  syncStateResponseSchema,
  type EventEnvelope,
} from "@noah/protocol";
import type { DeviceSecrets } from "./device-secrets.js";
import { openSealedEvent } from "./seal.js";
import { isTransientStatus, responseErrorCode, retryDelayMs } from "./sync-retry.js";
import type { SyncClient, SyncHttpResult } from "./sync-transport.js";
import { openVaultDatabase, type DownloadClass, type SyncSnapshot } from "./vault-db.js";

export interface PublicSyncStatus {
  local_saved: true;
  unsent: number;
  last_upload_ack: { event_id: string; server_seq: number; at: string } | null;
  last_server_check_at: string | null;
  server_latest_seq_at_last_check: number | null;
  local_cursor: number;
  quarantined: number;
  pending_key: number;
  user_action: string | null;
  warning: string | null;
  aligned_with_last_check: boolean;
  other_device_local_only_events: "not_observable";
  malicious_omission_detection: "not_guaranteed";
}

export function publicSyncStatus(snapshot: SyncSnapshot): PublicSyncStatus {
  const aligned = snapshot.unsent === 0
    && snapshot.quarantined === 0
    && snapshot.pendingKey === 0
    && snapshot.userAction === null
    && snapshot.warningCode === null
    && snapshot.lastServerCheckAtMs !== null
    && snapshot.serverLatestSeq !== null
    && snapshot.localCursor === snapshot.serverLatestSeq;
  return {
    local_saved: true,
    unsent: snapshot.unsent,
    last_upload_ack: snapshot.lastAckEventId !== null && snapshot.lastAckServerSeq !== null && snapshot.lastAckAtMs !== null
      ? { event_id: snapshot.lastAckEventId, server_seq: snapshot.lastAckServerSeq, at: new Date(snapshot.lastAckAtMs).toISOString() }
      : null,
    last_server_check_at: snapshot.lastServerCheckAtMs === null ? null : new Date(snapshot.lastServerCheckAtMs).toISOString(),
    server_latest_seq_at_last_check: snapshot.serverLatestSeq,
    local_cursor: snapshot.localCursor,
    quarantined: snapshot.quarantined,
    pending_key: snapshot.pendingKey,
    user_action: snapshot.userAction,
    warning: snapshot.warningCode,
    aligned_with_last_check: aligned,
    other_device_local_only_events: "not_observable",
    malicious_omission_detection: "not_guaranteed",
  };
}

type AttemptResult =
  | { ok: true; status: number; body: unknown }
  | { ok: false; reason: "needs_user"; action: "unauthorized" | "forbidden" | "conflict" | "quota_exceeded" }
  | { ok: false; reason: "retry_exhausted" | "response_invalid" };

async function attempt(
  run: () => Promise<SyncHttpResult>,
  sleep: (ms: number) => Promise<void>,
  random: () => number,
  maxAttempts: number,
): Promise<AttemptResult> {
  for (let attemptIndex = 0; attemptIndex < maxAttempts; attemptIndex += 1) {
    const result = await run();
    if (result.ok && result.status === 429 && responseErrorCode(result.body) === "quota_exceeded") {
      return { ok: false, reason: "needs_user", action: "quota_exceeded" };
    }
    if (!result.ok || isTransientStatus(result.status)) {
      if (attemptIndex === maxAttempts - 1) return { ok: false, reason: "retry_exhausted" };
      await sleep(retryDelayMs(attemptIndex, result.ok ? result.retryAfter : null, Date.now(), random));
      continue;
    }
    if (result.status === 401) return { ok: false, reason: "needs_user", action: "unauthorized" };
    if (result.status === 403) return { ok: false, reason: "needs_user", action: "forbidden" };
    if (result.status === 409) return { ok: false, reason: "needs_user", action: "conflict" };
    if (result.status < 200 || result.status >= 300) return { ok: false, reason: "response_invalid" };
    return { ok: true, status: result.status, body: result.body };
  }
  return { ok: false, reason: "retry_exhausted" };
}

function classifyDownloaded(envelope: EventEnvelope, secrets: DeviceSecrets): DownloadClass {
  if (envelope.key_id !== secrets.keyId) return "pending_key";
  const opened = openSealedEvent(envelope, secrets.dataKey);
  return opened.ok ? "stored" : "decryption_failed";
}

export async function syncOnce(input: {
  directory: string;
  client: SyncClient;
  secrets: DeviceSecrets;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  maxAttempts?: number;
}): Promise<{ ok: true; status: PublicSyncStatus; outcome: "checked" | "needs_user" | "retry_exhausted" } | { ok: false; reason: string }> {
  const sleep = input.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const random = input.random ?? Math.random;
  const maxAttempts = input.maxAttempts ?? 5;
  const opened = openVaultDatabase(input.directory);
  if (!opened.ok) return opened;
  const database = opened.database;
  try {
    const vaultId = input.secrets.vaultId;
    let quotaExceeded = false;
    for (const envelope of database.listOutbox(vaultId)) {
      const uploaded = await attempt(() => input.client.postEvent(envelope), sleep, random, maxAttempts);
      if (!uploaded.ok) {
        if (uploaded.reason === "needs_user") database.noteUserAction(vaultId, uploaded.action);
        if (uploaded.reason === "needs_user" && uploaded.action === "quota_exceeded") {
          quotaExceeded = true;
          break;
        }
        return { ok: true, outcome: uploaded.reason === "needs_user" ? "needs_user" : "retry_exhausted", status: publicSyncStatus(database.readSyncSnapshot(vaultId)) };
      }
      const parsed = postEventResponseSchema.safeParse(uploaded.body);
      if (!parsed.success || parsed.data.event_id !== envelope.event_id) {
        database.noteUserAction(vaultId, "conflict");
        return { ok: true, outcome: "needs_user", status: publicSyncStatus(database.readSyncSnapshot(vaultId)) };
      }
      const acked = database.acknowledgeUpload(vaultId, envelope.event_id, parsed.data.server_seq);
      if (!acked.ok) return { ok: false, reason: acked.reason };
    }
    const state = await attempt(() => input.client.syncState(), sleep, random, maxAttempts);
    if (!state.ok) {
      if (state.reason === "needs_user") database.noteUserAction(vaultId, state.action);
      return { ok: true, outcome: state.reason === "needs_user" ? "needs_user" : "retry_exhausted", status: publicSyncStatus(database.readSyncSnapshot(vaultId)) };
    }
    const parsedState = syncStateResponseSchema.safeParse(state.body);
    if (!parsedState.success || parsedState.data.vault_id !== vaultId) {
      database.noteUserAction(vaultId, "conflict");
      return { ok: true, outcome: "needs_user", status: publicSyncStatus(database.readSyncSnapshot(vaultId)) };
    }
    const cursor = database.cursor(vaultId);
    if (parsedState.data.latest_server_seq < cursor) {
      database.noteServerCheck(vaultId, parsedState.data.latest_server_seq, "server_seq_regressed");
      return { ok: true, outcome: "checked", status: publicSyncStatus(database.readSyncSnapshot(vaultId)) };
    }
    let after = cursor;
    let warning: string | null = null;
    while (after < parsedState.data.latest_server_seq) {
      const page = await attempt(() => input.client.listEvents(after, PAGE_MAX_EVENTS), sleep, random, maxAttempts);
      if (!page.ok) {
        if (page.reason === "needs_user") database.noteUserAction(vaultId, page.action);
        return { ok: true, outcome: page.reason === "needs_user" ? "needs_user" : "retry_exhausted", status: publicSyncStatus(database.readSyncSnapshot(vaultId)) };
      }
      const parsedPage = listEventsResponseSchema.safeParse(page.body);
      if (!parsedPage.success || !eventsFollowServerSeq(parsedPage.data.events, after)) {
        warning = "server_seq_regressed";
        break;
      }
      if (parsedPage.data.events.length === 0) break;
      const applied = database.applyDownloadPage({
        vaultId,
        items: parsedPage.data.events.map((event) => ({ serverSeq: event.server_seq, envelope: event.envelope })),
        classify: (envelope) => classifyDownloaded(envelope, input.secrets),
      });
      if (!applied.ok) {
        warning = applied.reason;
        break;
      }
      const last = parsedPage.data.events.at(-1)?.server_seq ?? after;
      if (last <= after) {
        warning = "server_seq_regressed";
        break;
      }
      after = last;
    }
    if (!quotaExceeded) database.noteUserAction(vaultId, null);
    database.noteServerCheck(vaultId, parsedState.data.latest_server_seq, warning);
    return {
      ok: true,
      outcome: quotaExceeded ? "needs_user" : "checked",
      status: publicSyncStatus(database.readSyncSnapshot(vaultId)),
    };
  } finally {
    database.close();
  }
}
