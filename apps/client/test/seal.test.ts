import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { openSealedEvent, sealPlaintextEvent, encryptAesGcm } from "@noah/client";
import { preparePlaintextEvent } from "@noah/core";
import {
  aadFieldsForEnvelope,
  canonicalAadBytes,
  decodeBase64Url,
  encodeBase64Url,
  eventEnvelopeSchema,
} from "@noah/protocol";
import { EVENT_ID, KEY_ID, userPrompt, VAULT_ID } from "../../../test/support.ts";

test("sealing round-trips plaintext without putting the key in the envelope", () => {
  const key = new Uint8Array(randomBytes(32));
  const sealed = sealPlaintextEvent({ event: userPrompt("한글 본문"), key, keyId: KEY_ID });
  assert.equal(sealed.ok, true);
  if (!sealed.ok) return;
  assert.equal(eventEnvelopeSchema.safeParse(sealed.envelope).success, true);
  assert.equal(JSON.stringify(sealed.envelope).includes("한글 본문"), false);
  assert.equal(JSON.stringify(sealed.envelope).includes(Buffer.from(key).toString("base64url")), false);
  const opened = openSealedEvent(sealed.envelope, key);
  assert.equal(opened.ok, true);
  if (opened.ok && opened.event.event_type === "user_prompt" && opened.event.payload.collection.status === "collected") {
    assert.equal(opened.event.payload.collection.text, "한글 본문");
  } else {
    assert.fail("opened event did not preserve the collected prompt");
  }
});

test("changing a public identifier fails authentication", () => {
  const key = new Uint8Array(randomBytes(32));
  const sealed = sealPlaintextEvent({ event: userPrompt("본문"), key, keyId: KEY_ID });
  assert.equal(sealed.ok, true);
  if (!sealed.ok) return;
  const tampered = {
    ...sealed.envelope,
    event_id: "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb",
  };
  const opened = openSealedEvent(tampered, key);
  assert.equal(opened.ok, false);
  if (!opened.ok) assert.equal(opened.reason, "authentication_failed");
});

test("plaintext identifiers that differ from the envelope are rejected after decryption", () => {
  const key = new Uint8Array(randomBytes(32));
  const nonce = new Uint8Array(12);
  const sealed = sealPlaintextEvent({ event: userPrompt("본문"), key, keyId: KEY_ID, nonce });
  assert.equal(sealed.ok, true);
  if (!sealed.ok) return;
  const altered = userPrompt("다른 보관소");
  altered.vault_id = "abcdefab-cdef-7abc-8def-abcdefabcdef";
  const prepared = preparePlaintextEvent(altered);
  assert.equal(prepared.ok, true);
  if (!prepared.ok) return;
  const fields = aadFieldsForEnvelope(sealed.envelope);
  const decodedNonce = decodeBase64Url(sealed.envelope.nonce);
  assert.ok(fields !== null && decodedNonce !== null);
  if (fields === null || decodedNonce === null) return;
  const encrypted = encryptAesGcm({
    plaintext: new TextEncoder().encode(prepared.canonicalJson),
    key,
    nonce: decodedNonce,
    aad: canonicalAadBytes(fields),
  });
  assert.ok(!("error" in encrypted));
  if ("error" in encrypted) return;
  const opened = openSealedEvent({
    ...sealed.envelope,
    ciphertext: encodeBase64Url(encrypted.ciphertext),
    auth_tag: encodeBase64Url(encrypted.authTag),
  }, key);
  assert.equal(opened.ok, false);
  if (!opened.ok) assert.equal(opened.reason, "plaintext_identity_mismatch");
  assert.equal(JSON.stringify(opened).includes("다른 보관소"), false);
});

test("a short key is rejected and an oversized body is omitted", () => {
  const short = sealPlaintextEvent({
    event: userPrompt("본문"),
    key: new Uint8Array(16),
    keyId: KEY_ID,
  });
  assert.equal(short.ok, false);
  if (!short.ok) assert.equal(short.status, "failed");
  const marker = "ORIGINAL_BODY_MARKER";
  const oversized = sealPlaintextEvent({
    event: userPrompt(marker + "x".repeat(40000)),
    key: new Uint8Array(randomBytes(32)),
    keyId: KEY_ID,
  });
  assert.equal(oversized.ok, false);
  assert.equal(JSON.stringify(oversized).includes(marker), false);
  assert.equal(JSON.stringify(oversized).includes(EVENT_ID) || JSON.stringify(oversized).includes(VAULT_ID), false);
});
