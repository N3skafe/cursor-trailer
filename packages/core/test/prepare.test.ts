import assert from "node:assert/strict";
import test from "node:test";
import { isMachineObserved, plaintextMatchesEnvelope, preparePlaintextEvent } from "@noah/core";
import { PLAINTEXT_MAX_BYTES, canonicalPlaintextJson, plaintextEventSchema, utf8ByteLength } from "@noah/protocol";
import { EVENT_ID, userPrompt, VAULT_ID } from "../../../test/support.ts";

const MARKER = "ORIGINAL_BODY_MARKER";

test("an oversized collected body becomes an omission and is not truncated", () => {
  const prepared = preparePlaintextEvent(userPrompt(`${MARKER}${"가".repeat(20000)}`));
  assert.equal(prepared.ok, false);
  if (prepared.ok) return;
  assert.equal(prepared.status, "omitted");
  if (prepared.status === "omitted") assert.equal(prepared.reason, "plaintext_exceeds_32kib");
  assert.equal(JSON.stringify(prepared).includes(MARKER), false);
});

test("the plaintext byte limit accepts the exact boundary and rejects one extra byte", () => {
  const empty = plaintextEventSchema.parse(userPrompt(""));
  const room = PLAINTEXT_MAX_BYTES - utf8ByteLength(canonicalPlaintextJson(empty));
  assert.ok(room > 0);
  const fitted = preparePlaintextEvent(userPrompt("a".repeat(room)));
  assert.equal(fitted.ok, true);
  if (fitted.ok) assert.equal(utf8ByteLength(fitted.canonicalJson), PLAINTEXT_MAX_BYTES);
  const over = preparePlaintextEvent(userPrompt("a".repeat(room + 1)));
  assert.equal(over.ok, false);
  if (!over.ok) assert.equal(over.status, "omitted");
});

test("agent-reported statements are not machine observations", () => {
  const reported = { source: "agent_reported" as const, statement: "테스트가 통과했다" };
  const observed = { source: "machine_observed" as const, statement: "exit code 0" };
  assert.equal(isMachineObserved(reported), false);
  assert.equal(isMachineObserved(observed), true);
});

test("payload identifiers must match the envelope", () => {
  const event = plaintextEventSchema.parse(userPrompt("본문"));
  const envelope = {
    protocol_version: 1 as const,
    vault_id: VAULT_ID,
    project_id: event.project_id,
    device_id: event.device_id,
    event_id: EVENT_ID,
    key_id: "66666666-6666-7666-8666-666666666666",
    nonce: "MDEyMzQ1Njc4OWFi",
    ciphertext: "YQ",
    auth_tag: "MDEyMzQ1Njc4OWFiY2RlZg",
  };
  assert.equal(plaintextMatchesEnvelope(event, envelope), true);
  assert.equal(plaintextMatchesEnvelope(event, { ...envelope, project_id: "99999999-9999-7999-8999-999999999999" }), false);
});
