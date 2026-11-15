import { createHash, randomUUID } from "node:crypto";
import type { DeviceSecrets } from "./device-secrets.js";
import type { ProjectPathEntry } from "./path-map.js";
import { commitSealedEvent } from "./outbox.js";
import { openSealedEvent } from "./seal.js";
import { openVaultDatabase } from "./vault-db.js";

export interface CheckpointInput {
  goal: string;
  done: string;
  blocked: string;
  next: string;
  decision: string;
  source: "agent_reported" | "machine_observed";
}

function unselectedTaskId(projectId: string): string {
  const bytes = Buffer.from(createHash("sha256").update(`unselected-task/${projectId}`).digest().subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function recordCheckpoint(input: {
  directory: string;
  secrets: DeviceSecrets;
  entry: ProjectPathEntry;
  checkpoint: CheckpointInput;
  revision?: string;
  parentEventIds?: string[];
}): Promise<{ ok: true; eventId: string } | { ok: false; reason: string }> {
  const fields = [
    ["goal", input.checkpoint.goal],
    ["done", input.checkpoint.done],
    ["blocked", input.checkpoint.blocked],
    ["next", input.checkpoint.next],
    ["decision", input.checkpoint.decision],
  ].filter((field): field is [string, string] => {
    const value = field[1];
    return typeof value === "string" && value.trim().length > 0;
  });
  if (fields.length === 0) return { ok: false, reason: "checkpoint_empty" };
  if (input.checkpoint.source !== "agent_reported" && input.checkpoint.source !== "machine_observed") {
    return { ok: false, reason: "checkpoint_source_invalid" };
  }
  if (input.revision !== undefined && !/^[0-9a-f]{40}$/.test(input.revision)) {
    return { ok: false, reason: "checkpoint_revision_invalid" };
  }
  const parents = input.parentEventIds ?? [];
  if (parents.length > 16 || parents.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))) {
    return { ok: false, reason: "checkpoint_parent_invalid" };
  }
  const taskId = input.entry.currentTaskId ?? unselectedTaskId(input.entry.projectId);
  const eventId = randomUUID();
  const committed = await commitSealedEvent({
    directory: input.directory,
    key: input.secrets.dataKey,
    keyId: input.secrets.keyId,
    event: {
      schema_version: 1,
      event_id: eventId,
      vault_id: input.secrets.vaultId,
      project_id: input.entry.projectId,
      task_id: taskId,
      device_id: input.secrets.deviceId,
      source_conversation_id: eventId,
      source_generation_id: eventId,
      event_type: "checkpoint",
      observed_at: new Date().toISOString(),
      parent_event_ids: parents,
      ...(input.revision === undefined ? {} : { code_context: { revision: input.revision } }),
      payload: {
        collection: {
          status: "collected",
          text: fields.map(([name, value]) => `${name}: ${value.trim()}`).join("\n"),
        },
        facts: fields.map(([, value]) => ({ source: input.checkpoint.source, statement: value.trim() })),
      },
    },
  });
  if (!committed.ok) return { ok: false, reason: "record_failed" };
  return { ok: true, eventId };
}

export function restoreFallback(input: {
  directory: string;
  secrets: DeviceSecrets;
  projectId: string;
}): { ok: true; kind: "checkpoint" | "recent_exchange"; text: string } | { ok: false; reason: string } {
  const opened = openVaultDatabase(input.directory);
  if (!opened.ok) return opened;
  try {
    const events = opened.database.listEvents(input.secrets.vaultId)
      .filter((item) => item.envelope.project_id === input.projectId);
    const decoded = events.flatMap((item) => {
      const openedEvent = openSealedEvent(item.envelope, input.secrets.dataKey);
      return openedEvent.ok ? [openedEvent.event] : [];
    });
    const checkpoints = decoded.filter((event) => event.event_type === "checkpoint");
    const latestCheckpoint = checkpoints.sort((left, right) => left.observed_at.localeCompare(right.observed_at)).at(-1);
    if (latestCheckpoint !== undefined && latestCheckpoint.event_type === "checkpoint" && latestCheckpoint.payload.collection.status === "collected") {
      return { ok: true, kind: "checkpoint", text: latestCheckpoint.payload.collection.text };
    }
    const prompts = decoded.filter((event) => event.event_type === "user_prompt" && event.payload.collection.status === "collected");
    const responses = decoded.filter((event) => event.event_type === "assistant_response" && event.payload.collection.status === "collected");
    const prompt = prompts.at(-1);
    const response = responses.at(-1);
    const parts = [];
    if (prompt?.event_type === "user_prompt" && prompt.payload.collection.status === "collected") parts.push(`prompt: ${prompt.payload.collection.text}`);
    if (response?.event_type === "assistant_response" && response.payload.collection.status === "collected") {
      parts.push(`response: ${response.payload.collection.text}`);
    }
    if (parts.length === 0) return { ok: false, reason: "restore_empty" };
    return { ok: true, kind: "recent_exchange", text: parts.join("\n") };
  } finally {
    opened.database.close();
  }
}
