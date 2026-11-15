import assert from "node:assert/strict";
import test from "node:test";
import { handleVaultRequest, handleWorkerFetch, MemoryVaultStore } from "@noah/worker";
import { encodeBase64Url, listEventsResponseSchema, postEventResponseSchema } from "@noah/protocol";
import { EVENT_ID, KEY_ID, OTHER_PROJECT_ID, PROJECT_ID, VAULT_ID } from "../../../test/support.ts";

const NONCE = encodeBase64Url(Uint8Array.from({ length: 12 }, (_, index) => index));
const TAG = encodeBase64Url(new Uint8Array(16).fill(7));

function envelope(eventId: string, projectId = PROJECT_ID, vaultId = VAULT_ID, nonce = NONCE) {
  return {
    protocol_version: 1,
    vault_id: vaultId,
    project_id: projectId,
    device_id: "33333333-3333-7333-8333-333333333333",
    event_id: eventId,
    key_id: KEY_ID,
    nonce,
    ciphertext: "YQ",
    auth_tag: TAG,
  };
}

function request(method: string, path: string, body?: string, contentType = "application/json"): Request {
  return new Request(`https://vault.local${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": contentType },
    body,
  });
}

test("post, duplicate, vault mismatch, and vault-wide download use server_seq", async () => {
  const store = new MemoryVaultStore(VAULT_ID);
  const first = await handleVaultRequest(request("POST", "/v1/events", JSON.stringify(envelope(EVENT_ID))), store);
  assert.equal(first.status, 201);
  const created = postEventResponseSchema.parse(await first.json());
  assert.equal(created.server_seq, 1);

  const duplicate = await handleVaultRequest(request("POST", "/v1/events", JSON.stringify(envelope(EVENT_ID, OTHER_PROJECT_ID))), store);
  assert.equal(duplicate.status, 409);

  const otherVault = await handleVaultRequest(
    request("POST", "/v1/events", JSON.stringify(envelope("cccccccc-cccc-7ccc-8ccc-cccccccccccc", PROJECT_ID, "dddddddd-dddd-7ddd-8ddd-dddddddddddd"))),
    store,
  );
  assert.equal(otherVault.status, 400);

  const secondId = "eeeeeeee-eeee-7eee-8eee-eeeeeeeeeeee";
  const secondNonce = encodeBase64Url(Uint8Array.from({ length: 12 }, (_, index) => index + 1));
  const second = await handleVaultRequest(
    request("POST", "/v1/events", JSON.stringify(envelope(secondId, OTHER_PROJECT_ID, VAULT_ID, secondNonce))),
    store,
  );
  assert.equal(second.status, 201);

  const listed = await handleVaultRequest(request("GET", "/v1/events?after=0&limit=10"), store);
  assert.equal(listed.status, 200);
  const page = listEventsResponseSchema.parse(await listed.json());
  assert.deepEqual(page.events.map((event) => event.server_seq), [1, 2]);
  assert.deepEqual(page.events.map((event) => event.envelope.project_id), [PROJECT_ID, OTHER_PROJECT_ID]);

  const tooMany = await handleVaultRequest(request("GET", "/v1/events?after=0&limit=11"), store);
  assert.equal(tooMany.status, 400);
  const state = await handleVaultRequest(request("GET", "/v1/sync-state"), store);
  assert.equal(state.status, 200);
  const sync = await state.json() as { latest_server_seq: number; vault_id: string };
  assert.equal(sync.latest_server_seq, 2);
  assert.equal(sync.vault_id, VAULT_ID);
});

test("delete is absent, oversize bodies are not stored, and the remote binding is not used", async () => {
  const store = new MemoryVaultStore(VAULT_ID);
  const deleted = await handleVaultRequest(request("DELETE", "/v1/events"), store);
  assert.equal(deleted.status, 405);
  const exact = await handleVaultRequest(request("POST", "/v1/events", "x".repeat(65536)), store);
  assert.equal(exact.status, 400);
  const oversize = await handleVaultRequest(
    request("POST", "/v1/events", "x".repeat(65537)),
    store,
  );
  assert.equal(oversize.status, 413);
  assert.equal(await store.latestServerSeq(), 0);
  const remote = await handleWorkerFetch(request("GET", "/v1/sync-state"), {});
  assert.equal(remote.status, 503);
  const remoteBody = await remote.json() as { error: string };
  assert.equal(remoteBody.error, "remote_store_not_configured");
});
