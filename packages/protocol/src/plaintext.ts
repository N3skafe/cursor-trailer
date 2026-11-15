import { z } from "zod";
import { canonicalUuidSchema } from "./bytes.js";
import {
  CHECKPOINT_FACT_MAX,
  EVENT_TYPES,
  FACT_SOURCES,
  FAILURE_REASONS,
  OMISSION_REASONS,
  PARENT_EVENT_MAX,
  PLAINTEXT_MAX_BYTES,
  RELATIVE_PATH_MAX,
  SCHEMA_VERSION,
  TURN_STATUSES,
} from "./limits.js";
import { isRelativeCodePath, observedAtSchema } from "./time.js";

const collectedSchema = z.strictObject({
  status: z.literal("collected"),
  text: z.string(),
});

const omittedSchema = z.strictObject({
  status: z.literal("omitted"),
  reason: z.enum(OMISSION_REASONS),
});

const failedSchema = z.strictObject({
  status: z.literal("failed"),
  reason: z.enum(FAILURE_REASONS),
});

export const collectionSchema = z.discriminatedUnion("status", [
  collectedSchema,
  omittedSchema,
  failedSchema,
]);

export const checkpointFactSchema = z.strictObject({
  source: z.enum(FACT_SOURCES),
  statement: z.string().min(1).max(PLAINTEXT_MAX_BYTES),
});

const codeContextSchema = z.strictObject({
  revision: z.string().regex(/^[0-9a-f]{40}$/),
  relative_path: z.string().max(RELATIVE_PATH_MAX).refine(isRelativeCodePath).optional(),
});

const parentEventIdsSchema = z.array(canonicalUuidSchema).max(PARENT_EVENT_MAX).refine(
  (ids) => new Set(ids).size === ids.length,
);

const identityFields = {
  schema_version: z.literal(SCHEMA_VERSION),
  event_id: canonicalUuidSchema,
  vault_id: canonicalUuidSchema,
  project_id: canonicalUuidSchema,
  task_id: canonicalUuidSchema,
  device_id: canonicalUuidSchema,
  source_conversation_id: canonicalUuidSchema,
  source_generation_id: canonicalUuidSchema,
  observed_at: observedAtSchema,
  parent_event_ids: parentEventIdsSchema,
  code_context: codeContextSchema.optional(),
};

const textPayload = z.strictObject({
  collection: collectionSchema,
});

const turnEndPayload = z.strictObject({
  turn_status: z.enum(TURN_STATUSES),
  collection: collectionSchema,
});

const checkpointPayload = z.strictObject({
  collection: collectionSchema,
  facts: z.array(checkpointFactSchema).max(CHECKPOINT_FACT_MAX),
});

export const plaintextEventSchema = z.discriminatedUnion("event_type", [
  z.strictObject({
    ...identityFields,
    event_type: z.literal("user_prompt"),
    payload: textPayload,
  }),
  z.strictObject({
    ...identityFields,
    event_type: z.literal("assistant_response"),
    payload: textPayload,
  }),
  z.strictObject({
    ...identityFields,
    event_type: z.literal("turn_end"),
    payload: turnEndPayload,
  }),
  z.strictObject({
    ...identityFields,
    event_type: z.literal("checkpoint"),
    payload: checkpointPayload,
  }),
  z.strictObject({
    ...identityFields,
    event_type: z.literal("decision"),
    payload: textPayload,
  }),
]);

export type Collection = z.infer<typeof collectionSchema>;
export type CheckpointFact = z.infer<typeof checkpointFactSchema>;
export type PlaintextEvent = z.infer<typeof plaintextEventSchema>;
export type EventType = (typeof EVENT_TYPES)[number];

function canonicalCollection(collection: Collection): Collection {
  if (collection.status === "collected") {
    return { status: "collected", text: collection.text };
  }
  if (collection.status === "omitted") {
    return { status: "omitted", reason: collection.reason };
  }
  return { status: "failed", reason: collection.reason };
}

function canonicalPayload(event: PlaintextEvent): PlaintextEvent["payload"] {
  if (event.event_type === "turn_end") {
    return {
      turn_status: event.payload.turn_status,
      collection: canonicalCollection(event.payload.collection),
    };
  }
  if (event.event_type === "checkpoint") {
    return {
      collection: canonicalCollection(event.payload.collection),
      facts: event.payload.facts.map((fact) => ({
        source: fact.source,
        statement: fact.statement,
      })),
    };
  }
  return { collection: canonicalCollection(event.payload.collection) };
}

export function canonicalPlaintextJson(event: PlaintextEvent): string {
  const document: Record<string, unknown> = {
    schema_version: event.schema_version,
    event_id: event.event_id,
    vault_id: event.vault_id,
    project_id: event.project_id,
    task_id: event.task_id,
    device_id: event.device_id,
    source_conversation_id: event.source_conversation_id,
    source_generation_id: event.source_generation_id,
    event_type: event.event_type,
    observed_at: event.observed_at,
    parent_event_ids: [...event.parent_event_ids],
    payload: canonicalPayload(event),
  };
  if (event.code_context !== undefined) {
    document.code_context = event.code_context.relative_path === undefined
      ? { revision: event.code_context.revision }
      : {
          revision: event.code_context.revision,
          relative_path: event.code_context.relative_path,
        };
  }
  return JSON.stringify(document);
}

export function plaintextUtf8ByteLength(event: PlaintextEvent): number {
  return new TextEncoder().encode(canonicalPlaintextJson(event)).byteLength;
}
