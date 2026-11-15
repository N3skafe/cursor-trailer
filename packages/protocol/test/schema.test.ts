import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalAadText,
  canonicalEnvelopeJson,
  canonicalPlaintextJson,
  encodeBase64Url,
  eventEnvelopeSchema,
  eventsFollowServerSeq,
  nextServerSeq,
  parseEventsQuery,
  plaintextEventSchema,
} from "@noah/protocol";
import {
  CONVERSATION_ID,
  EVENT_ID,
  KEY_ID,
  PARENT_ID,
  PROJECT_ID,
  REVISION,
  userPrompt,
  VAULT_ID,
} from "../../../test/support.ts";

test("a plaintext user prompt and its envelope parse", () => {
  const event = {
    ...userPrompt("이어갈 작업"),
    parent_event_ids: [PARENT_ID],
    code_context: { revision: REVISION, relative_path: "문서/메모.md" },
  };
  const parsed = plaintextEventSchema.parse(event);
  assert.equal(parsed.event_type, "user_prompt");
  assert.equal(parsed.code_context?.relative_path, "문서/메모.md");
  const canonical = canonicalPlaintextJson(parsed);
  assert.equal(canonical.startsWith('{"schema_version":1,"event_id":'), true);
  assert.equal(canonical.includes('"relative_path":"문서/메모.md"'), true);
  const envelope = eventEnvelopeSchema.parse({
    protocol_version: 1,
    vault_id: VAULT_ID,
    project_id: PROJECT_ID,
    device_id: event.device_id,
    event_id: EVENT_ID,
    key_id: KEY_ID,
    nonce: encodeBase64Url(Uint8Array.from({ length: 12 }, (_, index) => index)),
    ciphertext: encodeBase64Url(Uint8Array.of(1)),
    auth_tag: encodeBase64Url(new Uint8Array(16).fill(7)),
  });
  assert.equal(canonicalEnvelopeJson(envelope).includes('"observed_at"'), false);
});

test("public metadata rejects names, paths, conversation ids, and timestamps", () => {
  const envelope = {
    protocol_version: 1,
    vault_id: VAULT_ID,
    project_id: PROJECT_ID,
    device_id: "33333333-3333-7333-8333-333333333333",
    event_id: EVENT_ID,
    key_id: KEY_ID,
    nonce: encodeBase64Url(Uint8Array.from({ length: 12 }, (_, index) => index)),
    ciphertext: encodeBase64Url(Uint8Array.of(1)),
    auth_tag: encodeBase64Url(new Uint8Array(16).fill(7)),
  };
  assert.equal(eventEnvelopeSchema.safeParse(envelope).success, true);
  assert.equal(eventEnvelopeSchema.safeParse({ ...envelope, project_name: "noah" }).success, false);
  assert.equal(eventEnvelopeSchema.safeParse({ ...envelope, observed_at: "2026-11-15T00:00:00.000Z" }).success, false);
  assert.equal(eventEnvelopeSchema.safeParse({ ...envelope, source_conversation_id: CONVERSATION_ID }).success, false);
  assert.equal(eventEnvelopeSchema.safeParse({
    ...envelope,
    vault_id: "ABCDEFAB-CDEF-7ABC-8DEF-ABCDEFABCDEF",
  }).success, false);
  assert.equal(eventEnvelopeSchema.safeParse({ ...envelope, nonce: `${envelope.nonce}=` }).success, false);
});

test("plaintext rejects absolute paths, bad times, and duplicate parents", () => {
  const absolute = {
    ...userPrompt("본문"),
    code_context: { revision: REVISION, relative_path: "W:\\side_projects\\cursor trailer" },
  };
  assert.equal(plaintextEventSchema.safeParse(absolute).success, false);
  assert.equal(plaintextEventSchema.safeParse({
    ...userPrompt("본문"),
    observed_at: "2026-02-31T00:00:00.000Z",
  }).success, false);
  assert.equal(plaintextEventSchema.safeParse({
    ...userPrompt("본문"),
    observed_at: "2026-11-15T09:00:00.000+09:00",
  }).success, false);
  assert.equal(plaintextEventSchema.safeParse({
    ...userPrompt("본문"),
    parent_event_ids: [PARENT_ID, PARENT_ID],
  }).success, false);
  assert.equal(plaintextEventSchema.safeParse({
    ...userPrompt("본문"),
    project_name: "비밀 이름",
  }).success, false);
});

test("checkpoint and turn_end payloads keep their required fields", () => {
  const checkpoint = plaintextEventSchema.parse({
    ...userPrompt("점검"),
    event_type: "checkpoint",
    payload: {
      collection: { status: "collected", text: "점검" },
      facts: [{ source: "agent_reported", statement: "테스트가 통과했다" }],
    },
  });
  assert.equal(checkpoint.event_type, "checkpoint");
  const turn = plaintextEventSchema.parse({
    ...userPrompt(""),
    event_type: "turn_end",
    payload: {
      turn_status: "completed",
      collection: { status: "omitted", reason: "not_opted_in" },
    },
  });
  assert.equal(turn.event_type, "turn_end");
  if (turn.event_type === "turn_end") {
    assert.equal(turn.payload.collection.status, "omitted");
  }
});

test("canonical AAD binds only public identifiers and versions", () => {
  const text = canonicalAadText({
    protocolVersion: 1,
    schemaVersion: 1,
    vaultId: VAULT_ID,
    projectId: PROJECT_ID,
    deviceId: "33333333-3333-7333-8333-333333333333",
    eventId: EVENT_ID,
    keyId: KEY_ID,
  });
  assert.equal(text, [
    "noah-aad/1",
    "protocol_version:1",
    "schema_version:1",
    `vault_id:${VAULT_ID}`,
    `project_id:${PROJECT_ID}`,
    "device_id:33333333-3333-7333-8333-333333333333",
    `event_id:${EVENT_ID}`,
    `key_id:${KEY_ID}`,
    "",
  ].join("\n"));
  assert.equal(text.includes(CONVERSATION_ID), false);
  assert.equal(text.includes("observed_at"), false);
  assert.equal(text.includes("55555555-5555-7555-8555-555555555555"), false);
});

test("download query and server_seq ranges are rejected instead of clamped", () => {
  assert.deepEqual(parseEventsQuery(new URLSearchParams("after=0&limit=10")), {
    ok: true,
    after: 0,
    limit: 10,
  });
  const tooLarge = parseEventsQuery(new URLSearchParams("after=0&limit=11"));
  assert.equal(tooLarge.ok, false);
  const padded = parseEventsQuery(new URLSearchParams("after=0&limit=010"));
  assert.equal(padded.ok, false);
  const missing = parseEventsQuery(new URLSearchParams("after=0"));
  assert.equal(missing.ok, false);
  assert.equal(nextServerSeq(Number.MAX_SAFE_INTEGER).ok, false);
  assert.equal(eventsFollowServerSeq([{ server_seq: 2 }, { server_seq: 1 }], 0), false);
  assert.equal(eventsFollowServerSeq([{ server_seq: 1 }, { server_seq: 2 }], 0), true);
});
