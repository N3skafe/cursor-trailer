import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { commitSealedEvent, openSealedEvent } from "@noah/client";
import { canonicalEnvelopeJson } from "@noah/protocol";
import { KEY_ID, userPrompt } from "../../../test/support.ts";

const OTHER_EVENT = "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb";

async function workspace(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), "noah secret 한글 "));
}

test("the first local envelope is reused byte for byte on retransmission", async () => {
  const directory = await workspace();
  try {
    const key = new Uint8Array(randomBytes(32));
    const event = userPrompt("재전송 본문");
    const nonce = Uint8Array.from({ length: 12 }, (_, index) => index + 1);
    const first = await commitSealedEvent({ directory, event, key, keyId: KEY_ID, nonce });
    const second = await commitSealedEvent({
      directory,
      event,
      key,
      keyId: KEY_ID,
      nonce: new Uint8Array(12).fill(9),
    });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    if (!first.ok || !second.ok) return;
    assert.equal(first.reused, false);
    assert.equal(second.reused, true);
    assert.equal(canonicalEnvelopeJson(first.envelope), canonicalEnvelopeJson(second.envelope));
    const opened = openSealedEvent(second.envelope, key);
    assert.equal(opened.ok, true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the same nonce and key are rejected for a different plaintext", async () => {
  const directory = await workspace();
  try {
    const key = new Uint8Array(randomBytes(32));
    const nonce = Uint8Array.from({ length: 12 }, (_, index) => index + 3);
    const first = await commitSealedEvent({
      directory,
      event: userPrompt("첫번째"),
      key,
      keyId: KEY_ID,
      nonce,
    });
    assert.equal(first.ok, true);
    const second = await commitSealedEvent({
      directory,
      event: userPrompt("두번째", OTHER_EVENT),
      key,
      keyId: KEY_ID,
      nonce,
    });
    assert.equal(second.ok, false);
    if (!second.ok) assert.equal(second.reason, "nonce_key_reused");
    assert.equal(JSON.stringify(second).includes("두번째"), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
