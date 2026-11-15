import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { openSealedEvent, sealPlaintextEvent } from "@noah/client";
import { eventEnvelopeSchema, listEventsResponseSchema } from "@noah/protocol";
import { handleVaultRequest, MemoryVaultStore } from "@noah/worker";
import { KEY_ID, OTHER_PROJECT_ID, VAULT_ID, userPrompt } from "./support.ts";

test("the worker accepts a client envelope and downloads by server_seq", async () => {
  const key = new Uint8Array(randomBytes(32));
  const later = sealPlaintextEvent({
    event: userPrompt("나중 시각", "44444444-4444-7444-8444-444444444444", "2026-11-15T02:00:00.000Z"),
    key,
    keyId: KEY_ID,
  });
  const earlier = sealPlaintextEvent({
    event: {
      ...userPrompt("이른 시각", "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb", "2026-11-15T01:00:00.000Z"),
      project_id: OTHER_PROJECT_ID,
    },
    key,
    keyId: KEY_ID,
  });
  assert.equal(later.ok, true);
  assert.equal(earlier.ok, true);
  if (!later.ok || !earlier.ok) return;
  assert.equal(eventEnvelopeSchema.safeParse(later.envelope).success, true);

  const store = new MemoryVaultStore(VAULT_ID);
  const postLater = await handleVaultRequest(new Request("https://vault.local/v1/events", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(later.envelope),
  }), store);
  const postEarlier = await handleVaultRequest(new Request("https://vault.local/v1/events", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(earlier.envelope),
  }), store);
  assert.equal(postLater.status, 201);
  assert.equal(postEarlier.status, 201);

  const listed = await handleVaultRequest(new Request("https://vault.local/v1/events?after=0&limit=10"), store);
  const page = listEventsResponseSchema.parse(await listed.json());
  assert.deepEqual(page.events.map((event) => event.server_seq), [1, 2]);
  const opened = page.events.map((event) => openSealedEvent(event.envelope, key));
  assert.equal(opened[0]?.ok, true);
  assert.equal(opened[1]?.ok, true);
  if (opened[0]?.ok && opened[1]?.ok) {
    assert.equal(opened[0].event.observed_at, "2026-11-15T02:00:00.000Z");
    assert.equal(opened[1].event.observed_at, "2026-11-15T01:00:00.000Z");
    assert.equal(opened[0].event.project_id === opened[1].event.project_id, false);
  }
});
