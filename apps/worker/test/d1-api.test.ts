import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { encodeBase64Url } from "@noah/protocol";
import {
  applyLocalSchema,
  handleWorkerFetch,
  provisionLocalDevice,
  resetIsolateLimits,
  revokeLocalDevice,
  type AccountGateNamespace,
  type WorkerEnv,
} from "@noah/worker";
import { getPlatformProxy } from "wrangler";
import type { D1Database } from "@cloudflare/workers-types";
import { DEVICE_ID, KEY_ID, PROJECT_ID, VAULT_ID } from "../../../test/support.ts";

const TAG = encodeBase64Url(new Uint8Array(16).fill(7));
const OTHER_VAULT = "dddddddd-dddd-7ddd-8ddd-dddddddddddd";
const OTHER_DEVICE = "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb";
const root = fileURLToPath(new URL("../../../", import.meta.url));

function token(): { bytes: Uint8Array; encoded: string } {
  const bytes = new Uint8Array(randomBytes(32));
  return { bytes, encoded: encodeBase64Url(bytes) };
}

function envelope(input: {
  vaultId: string;
  deviceId: string;
  eventId?: string;
  nonce?: Uint8Array;
  ciphertext?: string;
  projectId?: string;
}) {
  return {
    protocol_version: 1,
    vault_id: input.vaultId,
    project_id: input.projectId ?? PROJECT_ID,
    device_id: input.deviceId,
    event_id: input.eventId ?? randomUUID(),
    key_id: KEY_ID,
    nonce: encodeBase64Url(input.nonce ?? new Uint8Array(randomBytes(12))),
    ciphertext: input.ciphertext ?? "YQ",
    auth_tag: TAG,
  };
}

const openGate: AccountGateNamespace = {
  getByName() {
    return { check: () => Promise.resolve({ allow: true }) };
  },
};

function call(env: WorkerEnv, method: string, target: string, encoded: string | null, body?: string): Promise<Response> {
  const headers = new Headers();
  if (encoded !== null) headers.set("authorization", `Bearer ${encoded}`);
  if (body !== undefined) headers.set("content-type", "application/json");
  return handleWorkerFetch(new Request(`https://vault.local${target}`, { method, headers, body }), env);
}

async function countEvents(db: D1Database, eventId: string): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS count FROM events WHERE event_id = ?").bind(eventId).first<{ count: number }>();
  return Number(row?.count ?? 0);
}

test("local D1 binding enforces vault auth, conflicts, and quotas", async (t) => {
  const persistPath = await mkdtemp(path.join(tmpdir(), "noah d1 한글 "));
  const configPath = path.join(root, "apps", "worker", "wrangler.jsonc");
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath,
    persist: { path: persistPath },
    remoteBindings: false,
    envFiles: [],
  });
  const db = proxy.env.DB;
  const env: WorkerEnv = { DB: db, REQUEST_GATE: openGate };
  const first = token();
  const second = token();
  t.after(async () => {
    await proxy.dispose();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try {
        await rm(persistPath, { recursive: true, force: true });
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
  });

  await applyLocalSchema(db);
  const probe = await db.prepare("SELECT 1 AS ok").run();
  assert.equal(String(probe.meta.served_by).includes("miniflare"), true);
  assert.equal((await provisionLocalDevice(db, { vaultId: VAULT_ID, deviceId: DEVICE_ID, token: first.bytes })).ok, true);
  assert.equal((await provisionLocalDevice(db, { vaultId: OTHER_VAULT, deviceId: OTHER_DEVICE, token: second.bytes })).ok, true);

  await t.test("round trip stays inside the authenticated vault", async () => {
    const event = envelope({ vaultId: VAULT_ID, deviceId: DEVICE_ID });
    const created = await call(env, "POST", "/v1/events", first.encoded, JSON.stringify(event));
    assert.equal(created.status, 201);
    assert.equal(created.headers.get("cache-control"), "no-store");
    assert.equal(created.headers.get("access-control-allow-origin"), null);
    const createdBody = await created.json() as { server_seq: number };
    assert.equal(typeof createdBody.server_seq, "number");
    const replay = await call(env, "POST", "/v1/events", first.encoded, JSON.stringify(event));
    assert.equal(replay.status, 200);
    assert.equal((await replay.json() as { server_seq: number }).server_seq, createdBody.server_seq);
    assert.equal(await countEvents(db, event.event_id), 1);
    const listed = await call(env, "GET", `/v1/events?after=${createdBody.server_seq - 1}&limit=10`, first.encoded);
    assert.equal(listed.status, 200);
    const page = await listed.json() as { events: Array<{ server_seq: number; envelope: { event_id: string } }> };
    assert.equal(page.events.at(-1)?.server_seq, createdBody.server_seq);
    const state = await call(env, "GET", "/v1/sync-state", first.encoded);
    const sync = await state.json() as Record<string, unknown>;
    assert.deepEqual(Object.keys(sync).sort(), ["latest_server_seq", "vault_id"]);
    assert.equal(sync.vault_id, VAULT_ID);
    const removed = await call(env, "PUT", "/v1/events", first.encoded);
    assert.equal(removed.status, 405);
    const admin = await call(env, "POST", "/v1/admin/revoke", first.encoded, "{}");
    assert.equal(admin.status, 404);
  });

  await t.test("another vault and a forged device are rejected", async () => {
    const foreign = envelope({ vaultId: OTHER_VAULT, deviceId: OTHER_DEVICE });
    const hidden = await call(env, "POST", "/v1/events", second.encoded, JSON.stringify(foreign));
    assert.equal(hidden.status, 201);
    const listed = await call(env, "GET", "/v1/events?after=0&limit=10", first.encoded);
    const page = await listed.json() as { events: Array<{ envelope: { vault_id: string } }> };
    assert.equal(page.events.some((event) => event.envelope.vault_id === OTHER_VAULT), false);
    const crossed = envelope({ vaultId: OTHER_VAULT, deviceId: DEVICE_ID });
    const denied = await call(env, "POST", "/v1/events", first.encoded, JSON.stringify(crossed));
    assert.equal(denied.status, 400);
    assert.equal(await denied.text(), JSON.stringify({ error: "vault_mismatch" }));
    const forged = envelope({ vaultId: VAULT_ID, deviceId: OTHER_DEVICE });
    const forgedResponse = await call(env, "POST", "/v1/events", first.encoded, JSON.stringify(forged));
    assert.equal(forgedResponse.status, 400);
    assert.equal(await countEvents(db, forged.event_id), 0);
  });

  await t.test("revoke blocks reads and writes with the same response as a bad token", async () => {
    const owned = token();
    const deviceId = randomUUID();
    assert.equal((await provisionLocalDevice(db, { vaultId: VAULT_ID, deviceId, token: owned.bytes })).ok, true);
    const event = envelope({ vaultId: VAULT_ID, deviceId });
    assert.equal((await call(env, "POST", "/v1/events", owned.encoded, JSON.stringify(event))).status, 201);
    assert.equal((await revokeLocalDevice(db, deviceId)).ok, true);
    const revoked = await call(env, "GET", "/v1/events?after=0&limit=1", owned.encoded);
    const unknown = await call(env, "POST", "/v1/events", token().encoded, JSON.stringify(event));
    assert.equal(revoked.status, 401);
    assert.equal(unknown.status, 401);
    assert.equal(await revoked.text(), await unknown.text());
    const again = await call(env, "POST", "/v1/events", owned.encoded, JSON.stringify(envelope({ vaultId: VAULT_ID, deviceId })));
    assert.equal(again.status, 401);
  });

  await t.test("duplicate, conflict, and nonce reuse do not overwrite", async () => {
    const event = envelope({ vaultId: VAULT_ID, deviceId: DEVICE_ID, ciphertext: "Yg" });
    const created = await call(env, "POST", "/v1/events", first.encoded, JSON.stringify(event));
    assert.equal(created.status, 201);
    const changed = { ...event, ciphertext: "Yw" };
    const conflict = await call(env, "POST", "/v1/events", first.encoded, JSON.stringify(changed));
    assert.equal(conflict.status, 409);
    assert.equal(await conflict.text(), JSON.stringify({ error: "event_id_conflict" }));
    const nonce = new Uint8Array(randomBytes(12));
    const original = envelope({ vaultId: VAULT_ID, deviceId: DEVICE_ID, nonce });
    assert.equal((await call(env, "POST", "/v1/events", first.encoded, JSON.stringify(original))).status, 201);
    const reused = envelope({ vaultId: VAULT_ID, deviceId: DEVICE_ID, nonce, ciphertext: "ZA" });
    const nonceResponse = await call(env, "POST", "/v1/events", first.encoded, JSON.stringify(reused));
    assert.equal(nonceResponse.status, 409);
    assert.equal(await nonceResponse.text(), JSON.stringify({ error: "nonce_reused" }));
    assert.equal(await countEvents(db, reused.event_id), 0);
    const stored = await db.prepare("SELECT ciphertext FROM events WHERE event_id = ?").bind(event.event_id).first<{ ciphertext: string }>();
    assert.equal(stored?.ciphertext, "Yg");
  });

  await t.test("parallel uploads keep one row per event and one row for a replay", async () => {
    const distinct = Array.from({ length: 8 }, () => envelope({ vaultId: VAULT_ID, deviceId: DEVICE_ID }));
    const uploaded = await Promise.all(distinct.map((event) => call(env, "POST", "/v1/events", first.encoded, JSON.stringify(event))));
    assert.deepEqual(uploaded.map((response) => response.status), Array.from({ length: 8 }, () => 201));
    const shared = envelope({ vaultId: VAULT_ID, deviceId: DEVICE_ID });
    const raced = await Promise.all(Array.from({ length: 6 }, () => call(env, "POST", "/v1/events", first.encoded, JSON.stringify(shared))));
    const bodies = await Promise.all(raced.map(async (response) => await response.json() as { server_seq: number }));
    assert.equal(raced.every((response) => response.status === 200 || response.status === 201), true);
    assert.equal(new Set(bodies.map((body) => body.server_seq)).size, 1);
    assert.equal(await countEvents(db, shared.event_id), 1);
  });

  await t.test("pages follow server_seq and stop at ten", async () => {
    const before = await call(env, "GET", "/v1/sync-state", first.encoded);
    const cursor = (await before.json() as { latest_server_seq: number }).latest_server_seq;
    for (let index = 0; index < 11; index += 1) {
      const response = await call(env, "POST", "/v1/events", first.encoded, JSON.stringify(envelope({ vaultId: VAULT_ID, deviceId: DEVICE_ID })));
      assert.equal(response.status, 201);
    }
    const firstPage = await call(env, "GET", `/v1/events?after=${cursor}&limit=10`, first.encoded);
    const events = (await firstPage.json() as { events: Array<{ server_seq: number }> }).events;
    assert.equal(events.length, 10);
    const nextCursor = events.at(-1)?.server_seq;
    assert.equal(typeof nextCursor, "number");
    const secondPage = await call(env, "GET", `/v1/events?after=${String(nextCursor)}&limit=10`, first.encoded);
    const rest = (await secondPage.json() as { events: Array<{ server_seq: number }> }).events;
    assert.equal(rest.length >= 1, true);
    assert.equal(rest[0]?.server_seq, (nextCursor ?? 0) + 1);
    const tooMany = await call(env, "GET", "/v1/events?after=0&limit=11", first.encoded);
    assert.equal(tooMany.status, 400);
  });

  await t.test("sql fragments and oversized bodies do not become events", async () => {
    const before = await db.prepare("SELECT COUNT(*) AS count FROM events").first<{ count: number }>();
    const injected = await call(env, "GET", "/v1/events?after=0%20OR%201%3D1&limit=10", first.encoded);
    assert.equal(injected.status, 400);
    const dropped = await call(env, "GET", "/v1/events?after=0;DROP%20TABLE%20events&limit=1", first.encoded);
    assert.equal(dropped.status, 400);
    assert.equal((await dropped.text()).includes("DROP"), false);
    const marker = "SQL_MARKER_SHOULD_NOT_ECHO";
    const hugeHeader = await call(env, "POST", "/v1/events", first.encoded, marker + "x".repeat(70_000));
    assert.equal(hugeHeader.status, 413);
    assert.equal((await hugeHeader.text()).includes(marker), false);
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(marker));
        controller.enqueue(new Uint8Array(70_000));
        controller.close();
      },
    });
    const unmetered = new Request("https://vault.local/v1/events", {
      method: "POST",
      headers: { authorization: `Bearer ${first.encoded}`, "content-type": "application/json" },
      body: stream,
      duplex: "half",
    });
    const unmeteredResponse = await handleWorkerFetch(unmetered, env);
    assert.equal(unmeteredResponse.status, 413);
    assert.equal((await unmeteredResponse.text()).includes(marker), false);
    const after = await db.prepare("SELECT COUNT(*) AS count FROM events").first<{ count: number }>();
    assert.equal(after?.count, before?.count);
  });

  await t.test("a device quota and a database byte guard refuse extra rows", async () => {
    const owned = token();
    const deviceId = randomUUID();
    assert.equal((await provisionLocalDevice(db, { vaultId: VAULT_ID, deviceId, token: owned.bytes })).ok, true);
    const limited: WorkerEnv = { DB: db, REQUEST_GATE: openGate, NOAH_DEVICE_EVENT_QUOTA: "1" };
    const event = envelope({ vaultId: VAULT_ID, deviceId });
    assert.equal((await call(limited, "POST", "/v1/events", owned.encoded, JSON.stringify(event))).status, 201);
    const extra = await call(limited, "POST", "/v1/events", owned.encoded, JSON.stringify(envelope({ vaultId: VAULT_ID, deviceId })));
    assert.equal(extra.status, 429);
    assert.equal(await extra.text(), JSON.stringify({ error: "quota_exceeded" }));
    const replay = await call(limited, "POST", "/v1/events", owned.encoded, JSON.stringify(event));
    assert.equal(replay.status, 200);
    const bytesLimited: WorkerEnv = { DB: db, REQUEST_GATE: openGate, NOAH_DATABASE_BYTE_QUOTA: "1" };
    const blocked = envelope({ vaultId: VAULT_ID, deviceId: DEVICE_ID });
    const blockedResponse = await call(bytesLimited, "POST", "/v1/events", first.encoded, JSON.stringify(blocked));
    assert.equal(blockedResponse.status, 429);
    assert.equal(await countEvents(db, blocked.event_id), 0);
  });

  await t.test("auth failures are limited inside this isolate only", async () => {
    resetIsolateLimits();
    const limited: WorkerEnv = { DB: db, REQUEST_GATE: openGate, NOAH_AUTH_FAILURE_LIMIT: "2" };
    const bad = token().encoded;
    const firstTry = await call(limited, "GET", "/v1/sync-state", bad);
    const secondTry = await call(limited, "GET", "/v1/sync-state", bad);
    const thirdTry = await call(limited, "GET", "/v1/sync-state", bad);
    assert.equal(firstTry.status, 401);
    assert.equal(secondTry.status, 401);
    assert.equal(thirdTry.status, 429);
    const body = await thirdTry.text();
    assert.equal(body, JSON.stringify({ error: "rate_limited" }));
    assert.equal(body.includes(bad), false);
  });

  await t.test("a database error does not acknowledge an upload", async () => {
    await db.batch([
      db.prepare("DROP TABLE IF EXISTS events"),
      db.prepare("DROP TABLE IF EXISTS devices"),
      db.prepare("DROP TABLE IF EXISTS vaults"),
    ]);
    const event = envelope({ vaultId: VAULT_ID, deviceId: DEVICE_ID, ciphertext: "ERRORMARKER" });
    const failed = await call(env, "POST", "/v1/events", first.encoded, JSON.stringify(event));
    const body = await failed.text();
    assert.equal(failed.status, 500);
    assert.equal(body.includes("server_seq"), false);
    assert.equal(body.includes("ERRORMARKER"), false);
    assert.equal(body.includes("no such table"), false);
    await applyLocalSchema(db);
    assert.equal(await countEvents(db, event.event_id), 0);
  });

  await t.test("the local config and worker source do not add a remote or admin route", async () => {
    const config = await readFile(configPath, "utf8");
    assert.equal(config.includes("read_replication"), false);
    assert.equal(config.includes("\"remote\": true"), false);
    assert.equal(config.includes("ratelimits"), false);
    assert.equal(config.includes("AccountRequestGate"), true);
    assert.equal(config.includes("\"storage\": \"sqlite\""), true);
    const source = await readFile(path.join(root, "apps", "worker", "src", "worker.ts"), "utf8");
    const store = await readFile(path.join(root, "apps", "worker", "src", "d1-store.ts"), "utf8");
    assert.equal(source.includes("await fetch"), false);
    assert.equal(source.includes("fetch(\"http"), false);
    assert.equal(store.includes("INSERT OR REPLACE"), false);
    assert.equal(store.includes("BEGIN"), false);
    const script = await readFile(path.join(root, "apps", "worker", "scripts", "provision-local.ts"), "utf8");
    assert.equal(script.includes("remoteBindings: false"), true);
    assert.equal(script.includes("remote_provision_refused"), true);
  });
});
