import { createHash, randomUUID } from "node:crypto";
import { canonicalUuidSchema } from "@noah/protocol";
import type { ProjectPathEntry } from "./path-map.js";
import { resolveCollectionTarget } from "./project-link.js";
import { maskSecrets, normalizeCollectedText } from "./redact.js";
import { commitSealedEvent } from "./outbox.js";
import { openVaultDatabase } from "./vault-db.js";
import type { DeviceSecrets } from "./device-secrets.js";

const HOOKS = new Set(["beforeSubmitPrompt", "afterAgentResponse", "stop", "sessionStart"]);

export interface HookCollectionResult {
  response: Record<string, unknown>;
  warning: string | null;
}

function record(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function uuidFrom(name: string): string {
  const bytes = Buffer.from(createHash("sha256").update(name).digest().subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function sourceUuid(raw: unknown, purpose: string, eventId: string): { id: string; unbound: boolean } {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return { id: uuidFrom(`unbound/${purpose}/${eventId}`), unbound: true };
  }
  const trimmed = raw.trim();
  if (canonicalUuidSchema.safeParse(trimmed).success) return { id: trimmed, unbound: false };
  return { id: uuidFrom(`${purpose}/${trimmed}`), unbound: false };
}

function dedupKey(kind: string, conversation: string, generation: string, body: string): string {
  const digest = createHash("sha256").update(normalizeCollectedText(body)).digest("hex");
  return `${kind}\n${conversation}\n${generation}\n${digest}`;
}

function rootsOf(payload: Record<string, unknown>): string[] {
  const roots = payload.workspace_roots;
  if (!Array.isArray(roots)) return [];
  return roots.filter((root): root is string => typeof root === "string");
}

function observedAt(): string {
  return new Date().toISOString();
}

function allowResponse(kind: string, hint: string | null): Record<string, unknown> {
  if (kind === "beforeSubmitPrompt") return { continue: true };
  if (kind === "sessionStart" && hint !== null) return { additional_context: hint };
  return {};
}

function sessionHint(reason: "not_opted_in" | "ambiguous_workspace" | null, taskSelected: boolean, unsent: number | null): string {
  const pending = unsent === null
    ? "Pending upload count was unavailable. Hooks never upload by themselves."
    : `Pending upload (local ciphertext waiting): ${unsent}. Hooks never upload by themselves; pending>0 is normal until sync once or a scheduled sync runs, and it is not a collection failure.`;
  if (reason === "ambiguous_workspace") {
    return `Local memory bridge: multiple opted-in projects match this workspace, so collection is paused. ${pending} Use MCP memory_recall or memory_search for prior text. This hint does not mean memory was injected.`;
  }
  if (reason === "not_opted_in") {
    return `Local memory bridge: this workspace is not opted in, so prompts are not stored. ${pending} This hint does not mean memory was injected.`;
  }
  const task = taskSelected ? "a task is selected" : "no task is selected";
  return `Local memory bridge: opted in and collecting (${task}). ${pending} Use MCP memory_recall or memory_search for prior text. This hint does not mean memory was injected.`;
}

function localUnsent(directory: string, vaultId: string): number | null {
  const opened = openVaultDatabase(directory);
  if (!opened.ok) return null;
  try {
    return opened.database.outboxCount(vaultId);
  } finally {
    opened.database.close();
  }
}

async function warn(directory: string, vaultId: string, code: string): Promise<void> {
  const opened = openVaultDatabase(directory);
  if (!opened.ok) return;
  try {
    opened.database.addWarning(vaultId, code);
  } finally {
    opened.database.close();
  }
}

export async function collectHook(input: {
  payload: unknown;
  directory: string;
  secrets: DeviceSecrets;
  entries: readonly ProjectPathEntry[];
}): Promise<HookCollectionResult> {
  const payload = record(input.payload);
  const kind = payload === null ? "" : text(payload.hook_event_name);
  if (!HOOKS.has(kind)) return { response: {}, warning: "unsupported_hook" };
  const target = payload === null
    ? { ok: false as const, reason: "not_opted_in" as const }
    : resolveCollectionTarget(rootsOf(payload), input.entries);
  if (kind === "sessionStart") {
    if (!target.ok) await warn(input.directory, input.secrets.vaultId, target.reason);
    const unsent = target.ok ? localUnsent(input.directory, input.secrets.vaultId) : null;
    const hint = sessionHint(target.ok ? null : target.reason, target.ok && (target.entry.currentTaskId ?? null) !== null, unsent);
    return { response: allowResponse(kind, hint), warning: target.ok ? null : target.reason };
  }
  if (!target.ok) {
    await warn(input.directory, input.secrets.vaultId, target.reason);
    return { response: allowResponse(kind, null), warning: target.reason };
  }
  const eventId = randomUUID();
  const conversationRaw = payload === null ? "" : text(payload.conversation_id).trim();
  const generationRaw = payload === null ? "" : text(payload.generation_id).trim();
  const conversation = sourceUuid(conversationRaw, "conversation", eventId);
  const generation = sourceUuid(generationRaw, "generation", eventId);
  const taskId = target.entry.currentTaskId ?? uuidFrom(`unselected-task/${target.entry.projectId}`);
  let eventType = "user_prompt";
  let body = "";
  let turnStatus: "completed" | "aborted" | "error" | null = null;
  if (kind === "beforeSubmitPrompt") body = maskSecrets(text(payload?.prompt));
  if (kind === "afterAgentResponse") {
    eventType = "assistant_response";
    body = maskSecrets(text(payload?.text));
  }
  if (kind === "stop") {
    eventType = "turn_end";
    const status = text(payload?.status);
    turnStatus = status === "aborted" || status === "error" ? status : "completed";
    body = turnStatus;
  }
  const normalized = normalizeCollectedText(body);
  const key = dedupKey(kind, conversationRaw, generationRaw, normalized);
  const base = {
    schema_version: 1,
    event_id: eventId,
    vault_id: input.secrets.vaultId,
    project_id: target.entry.projectId,
    task_id: taskId,
    device_id: input.secrets.deviceId,
    source_conversation_id: conversation.id,
    source_generation_id: generation.id,
    observed_at: observedAt(),
    parent_event_ids: [] as string[],
  };
  const event = eventType === "turn_end"
    ? {
      ...base,
      event_type: "turn_end" as const,
      payload: {
        turn_status: turnStatus ?? "completed",
        collection: normalized.length === 0
          ? { status: "omitted" as const, reason: "unsupported_content" as const }
          : { status: "collected" as const, text: normalized },
      },
    }
    : {
      ...base,
      event_type: eventType as "user_prompt" | "assistant_response",
      payload: {
        collection: normalized.length === 0
          ? { status: "omitted" as const, reason: "unsupported_content" as const }
          : { status: "collected" as const, text: normalized },
      },
    };
  try {
    const committed = await commitSealedEvent({
      directory: input.directory,
      event,
      key: input.secrets.dataKey,
      keyId: input.secrets.keyId,
      dedupKey: key,
    });
    if (!committed.ok) {
      const code = "status" in committed && committed.status === "omitted" ? "oversized_omitted" : "record_failed";
      await warn(input.directory, input.secrets.vaultId, code);
      return { response: allowResponse(kind, null), warning: code };
    }
    if (committed.duplicate === true) {
      await warn(input.directory, input.secrets.vaultId, "duplicate_skipped");
      return { response: allowResponse(kind, null), warning: "duplicate_skipped" };
    }
    return { response: allowResponse(kind, null), warning: null };
  } catch {
    await warn(input.directory, input.secrets.vaultId, "record_failed");
    return { response: allowResponse(kind, null), warning: "record_failed" };
  }
}
