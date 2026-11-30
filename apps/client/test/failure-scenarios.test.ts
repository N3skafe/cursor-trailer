import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { canonicalEnvelopeJson, type EventEnvelope } from "@noah/protocol";
import {
  createBackupFile,
  commitSealedEvent,
  createHttpSyncClient,
  exportEventBackup,
  importEventBackup,
  linkProject,
  openSealedEvent,
  openVaultDatabase,
  publicSyncStatus,
  recallMemory,
  restoreBackupFile,
  runHookEntry,
  syncOnce,
  type DeviceSecrets,
  type SecretStore,
  type SyncClient,
} from "@noah/client";
import { DEVICE_ID, KEY_ID, PROJECT_ID, VAULT_ID, userPrompt } from "../../../test/support.ts";

const MARKER = "SCENARIO_SECRET_MARKER_한글_0123456789abcdef";

function device(key: Uint8Array, deviceId = DEVICE_ID): DeviceSecrets {
  return {
    version: 1,
    vaultId: VAULT_ID,
    deviceId,
    keyId: KEY_ID,
    dataKey: key,
    serverToken: new Uint8Array(randomBytes(32)),
    recoveryExported: false,
  };
}

function memoryStore(): SecretStore {
  let stored: Uint8Array | null = null;
  return {
    async protect(plaintext) {
      stored = new Uint8Array(plaintext);
      return { ok: true, bytes: stored };
    },
    async unprotect() {
      if (stored === null) return { ok: false, reason: "path_map_missing" };
      return { ok: true, bytes: stored };
    },
  };
}

async function tempDir(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), "noah 실패 한글 "));
}

async function removeDir(directory: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      await rm(directory, { recursive: true, force: true });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

async function queue(directory: string, key: Uint8Array, text: string, deviceId = DEVICE_ID) {
  const committed = await commitSealedEvent({
    directory,
    key,
    keyId: KEY_ID,
    event: { ...userPrompt(text, randomUUID()), device_id: deviceId },
  });
  assert.equal(committed.ok, true);
  if (!committed.ok || !("envelope" in committed)) throw new Error("queue_failed");
  return committed.envelope;
}

test("two device handoff, missing upload, ack loss, tamper, and backup stay bounded", async () => {
  const directoryA = await tempDir();
  const directoryB = await tempDir();
  const key = new Uint8Array(randomBytes(32));
  const token = new Uint8Array(randomBytes(32));
  const events: { envelope: EventEnvelope; serverSeq: number }[] = [];
  let mode: "ok" | "drop" | "fail" = "ok";
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (mode === "fail") {
      response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "store_failed" }));
      return;
    }
    if (request.method === "GET" && url.pathname === "/v1/sync-state") {
      response.end(JSON.stringify({ vault_id: VAULT_ID, latest_server_seq: events.at(-1)?.serverSeq ?? 0 }));
      return;
    }
    if (request.method === "GET" && url.pathname === "/v1/events") {
      const after = Number(url.searchParams.get("after"));
      const page = events.filter((event) => event.serverSeq > after).slice(0, 10);
      response.end(JSON.stringify({ events: page.map((event) => ({ server_seq: event.serverSeq, envelope: event.envelope })) }));
      return;
    }
    const envelope = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const existing = events.find((event) => event.envelope.event_id === envelope.event_id);
    if (existing !== undefined && canonicalEnvelopeJson(existing.envelope) === canonicalEnvelopeJson(envelope)) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ event_id: existing.envelope.event_id, server_seq: existing.serverSeq }));
      return;
    }
    const stored = { envelope, serverSeq: events.length + 1 };
    events.push(stored);
    if (mode === "drop") {
      mode = "ok";
      request.socket.destroy();
      return;
    }
    response.writeHead(201, { "content-type": "application/json" });
    response.end(JSON.stringify({ event_id: stored.envelope.event_id, server_seq: stored.serverSeq }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("port");
  const closers: Array<{ close(): void }> = [];
  const origin = `http://127.0.0.1:${address.port}`;
  const client = createHttpSyncClient({ origin, mode: "test", token, timeoutMs: 2_000 });
  assert.equal(client.ok, true);
  if (!client.ok) return;
  try {
    const envelope = await queue(directoryA, key, "A에서 올린 기록");
    const uploaded = await syncOnce({
      directory: directoryA,
      client: client.client,
      secrets: device(key),
      sleep: async () => {},
      maxAttempts: 2,
    });
    assert.equal(uploaded.ok && uploaded.status.unsent, 0);
    const openedA = openVaultDatabase(directoryA);
    assert.equal(openedA.ok, true);
    if (openedA.ok) closers.push(openedA.database);
    const downloaded = await syncOnce({
      directory: directoryB,
      client: client.client,
      secrets: device(key, "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb"),
      sleep: async () => {},
      maxAttempts: 2,
    });
    assert.equal(downloaded.ok, true);
    const openedB = openVaultDatabase(directoryB);
    assert.equal(openedB.ok, true);
    if (!openedB.ok) return;
    closers.push(openedB.database);
    const found = openedB.database.findEvent(envelope.event_id);
    assert.ok(found);
    const restored = openSealedEvent(found.envelope, key);
    assert.equal(restored.ok, true);
    if (restored.ok && restored.event.event_type === "user_prompt" && restored.event.payload.collection.status === "collected") {
      assert.equal(restored.event.payload.collection.text, "A에서 올린 기록");
    }
    await queue(directoryA, key, "A에만 있는 기록");
    const before = events.length;
    const statusB = await syncOnce({
      directory: directoryB,
      client: client.client,
      secrets: device(key, "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb"),
      sleep: async () => {},
      maxAttempts: 2,
    });
    assert.equal(statusB.ok, true);
    if (statusB.ok) assert.equal(statusB.status.other_device_local_only_events, "not_observable");
    assert.equal(events.length, before);
    const missing = openVaultDatabase(directoryB);
    if (missing.ok) {
      const texts = missing.database.listEvents(VAULT_ID).flatMap((item) => {
        const opened = openSealedEvent(item.envelope, key);
        return opened.ok && opened.event.event_type === "user_prompt" && opened.event.payload.collection.status === "collected"
          ? [opened.event.payload.collection.text]
          : [];
      });
      assert.equal(texts.includes("A에만 있는 기록"), false);
      missing.database.close();
    }

    mode = "drop";
    const lost = await queue(directoryA, key, "ACK 유실");
    let posts = 0;
    const counting: SyncClient = {
      async postEvent(event) {
        posts += 1;
        return client.client.postEvent(event);
      },
      listEvents: (after, limit) => client.client.listEvents(after, limit),
      syncState: () => client.client.syncState(),
    };
    const retried = await syncOnce({
      directory: directoryA,
      client: counting,
      secrets: device(key),
      sleep: async () => {},
      maxAttempts: 3,
    });
    assert.equal(retried.ok && retried.status.unsent, 0);
    assert.equal(events.filter((event) => event.envelope.event_id === lost.event_id).length, 1);
    assert.equal(posts <= 3, true);

    const fresh = await queue(directoryA, key, "변조 대상");
    const replacement = fresh.auth_tag.endsWith("A") ? "B" : "A";
    const tampered = { ...fresh, auth_tag: `${fresh.auth_tag.slice(0, -1)}${replacement}` };
    const quarantineDb = openVaultDatabase(directoryB);
    assert.equal(quarantineDb.ok, true);
    if (!quarantineDb.ok) return;
    closers.push(quarantineDb.database);
    const applied = quarantineDb.database.applyDownloadPage({
      vaultId: VAULT_ID,
      items: [{ serverSeq: quarantineDb.database.cursor(VAULT_ID) + 1, envelope: tampered }],
      classify: (item) => openSealedEvent(item, key).ok ? "stored" : "decryption_failed",
    });
    assert.equal(applied.ok, true);
    assert.equal(quarantineDb.database.readSyncSnapshot(VAULT_ID).quarantined >= 1, true);
    assert.equal(quarantineDb.database.markRestoreComplete(VAULT_ID).ok, false);
    mode = "fail";
    await queue(directoryA, key, MARKER);
    const failed = await syncOnce({
      directory: directoryA,
      client: client.client,
      secrets: device(key),
      sleep: async () => {},
      maxAttempts: 2,
    });
    assert.equal(failed.ok && failed.outcome, "retry_exhausted");
    const kept = openVaultDatabase(directoryA);
    if (kept.ok) {
      closers.push(kept.database);
      assert.equal(kept.database.outboxCount(VAULT_ID) >= 1, true);
      const raw = await readFile(path.join(directoryA, "vault.sqlite"));
      assert.equal(raw.includes(Buffer.from(MARKER)), false);
    }
    assert.equal(JSON.stringify(events).includes(MARKER), false);
  } finally {
    for (const closer of closers) closer.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await removeDir(directoryA);
    await removeDir(directoryB);
  }
});

test("backup export excludes the server token and import is atomic", async () => {
  const directory = await tempDir();
  const other = await tempDir();
  const backup = path.join(await tempDir(), "backup");
  const key = new Uint8Array(randomBytes(32));
  const token = new Uint8Array(randomBytes(32));
  const recovery = new Uint8Array(randomBytes(32));
  try {
    await queue(directory, key, "백업 본문");
    const exported = await exportEventBackup({ directory, vaultId: VAULT_ID, destination: backup });
    assert.equal(exported.ok, true);
    const manifest = await readFile(path.join(backup, "manifest.json"), "utf8");
    const eventFile = await readFile(path.join(backup, "events", "1.json"));
    assert.equal(manifest.includes("server_token"), true);
    assert.equal(manifest.includes("\"contains_server_token\":false"), true);
    assert.equal(eventFile.includes(Buffer.from(token)), false);
    assert.equal(eventFile.includes(Buffer.from(key)), false);
    assert.equal(eventFile.includes(Buffer.from("백업 본문")), false);
    const imported = await importEventBackup({ directory: other, vaultId: VAULT_ID, deviceId: DEVICE_ID, source: backup });
    assert.equal(imported.ok, true);
    const opened = openVaultDatabase(other);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    const decoded = opened.database.listEvents(VAULT_ID).flatMap((item) => {
      const result = openSealedEvent(item.envelope, key);
      return result.ok ? [result.event] : [];
    });
    assert.equal(decoded.length, 1);
    opened.database.close();
    await writeFile(path.join(backup, "events", "evil.json"), "{\"envelope\":1}");
    const rejected = await importEventBackup({ directory: other, vaultId: VAULT_ID, deviceId: DEVICE_ID, source: backup });
    assert.equal(rejected.ok, false);
    const keyFile = path.join(directory, "key-backup.json");
    const keyBackup = await createBackupFile({
      filePath: keyFile,
      recoverySecret: recovery,
      payload: { vaultId: VAULT_ID, keyId: KEY_ID, dataKey: key },
    });
    assert.equal(keyBackup.ok, true);
    const wrong = await restoreBackupFile({ filePath: keyFile, recoverySecret: new Uint8Array(randomBytes(32)) });
    assert.equal(wrong.ok, false);
    if (!wrong.ok) assert.equal(wrong.reason, "authentication_failed");
    assert.equal(JSON.stringify(wrong).includes(Buffer.from(key).toString("base64url")), false);
  } finally {
    await removeDir(directory);
    await removeDir(other);
    await removeDir(path.dirname(backup));
  }
});

test("event import on another device keeps ciphertext and does not queue that device id", async () => {
  const directory = await tempDir();
  const other = await tempDir();
  const same = await tempDir();
  const backup = path.join(await tempDir(), "backup");
  const key = new Uint8Array(randomBytes(32));
  const otherDevice = "44444444-4444-7444-8444-444444444444";
  try {
    const saved = await queue(directory, key, "다른 기기 본문");
    const exported = await exportEventBackup({ directory, vaultId: VAULT_ID, destination: backup });
    assert.equal(exported.ok, true);
    const imported = await importEventBackup({
      directory: other,
      vaultId: VAULT_ID,
      deviceId: otherDevice,
      source: backup,
    });
    assert.equal(imported.ok, true);
    const opened = openVaultDatabase(other);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    assert.equal(opened.database.outboxCount(VAULT_ID), 0);
    const decoded = opened.database.listEvents(VAULT_ID).flatMap((item) => {
      const result = openSealedEvent(item.envelope, key);
      return result.ok ? [result.event] : [];
    });
    assert.equal(decoded.length, 1);
    assert.equal(decoded[0]?.event_id, saved.event_id);
    opened.database.close();
    const sameImport = await importEventBackup({
      directory: same,
      vaultId: VAULT_ID,
      deviceId: DEVICE_ID,
      source: backup,
    });
    assert.equal(sameImport.ok, true);
    const sameDb = openVaultDatabase(same);
    assert.equal(sameDb.ok, true);
    if (sameDb.ok) {
      assert.equal(sameDb.database.outboxCount(VAULT_ID), 1);
      sameDb.database.close();
    }
  } finally {
    await removeDir(directory);
    await removeDir(other);
    await removeDir(same);
    await removeDir(path.dirname(backup));
  }
});

test("event backup export leaves a pre-existing destination in place", async () => {
  const directory = await tempDir();
  const parent = await tempDir();
  const destination = path.join(parent, "backup");
  const marker = path.join(destination, "marker.txt");
  const key = new Uint8Array(randomBytes(32));
  try {
    await mkdir(destination);
    await writeFile(marker, "keep-me");
    await queue(directory, key, "백업 본문");
    const exported = await exportEventBackup({ directory, vaultId: VAULT_ID, destination });
    assert.equal(exported.ok, false);
    if (!exported.ok) assert.equal(exported.reason, "backup_destination_exists");
    assert.equal(await readFile(marker, "utf8"), "keep-me");
    assert.deepEqual(await readdir(destination), ["marker.txt"]);
  } finally {
    await removeDir(directory);
    await removeDir(parent);
  }
});

test("project link conflicts, hook failure, pending key, and request cap stay visible", async () => {
  const directory = await tempDir();
  const first = path.join(directory, "하나");
  const second = path.join(directory, "둘");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(first);
  mkdirSync(second);
  const store = memoryStore();
  const key = new Uint8Array(randomBytes(32));
  try {
    const registered = await linkProject({ store, directory, projectId: PROJECT_ID, projectPath: first });
    assert.equal(registered.ok, true);
    const secondLink = await linkProject({
      store,
      directory,
      projectId: "cccccccc-cccc-7ccc-8ccc-cccccccccccc",
      projectPath: second,
    });
    assert.equal(secondLink.ok, true);
    const conflict = await linkProject({
      store,
      directory,
      projectId: "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb",
      projectPath: first,
    });
    assert.equal(conflict.ok, false);
    if (!conflict.ok) assert.equal(conflict.reason, "path_already_linked");

    const hook = await runHookEntry(Buffer.from(JSON.stringify({
      hook_event_name: "beforeSubmitPrompt",
      prompt: MARKER,
    })), null);
    assert.deepEqual(hook.response, { continue: true });
    assert.equal(hook.warning, "record_failed");
    assert.equal(JSON.stringify(hook).includes(MARKER), false);

    const [left, right] = await Promise.all([
      queue(directory, key, "동시 목표 A", DEVICE_ID),
      queue(directory, key, "동시 목표 B", "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb"),
    ]);
    assert.notEqual(left.event_id, right.event_id);
    const recalled = await recallMemory({
      directory,
      secrets: device(key),
      entry: { projectId: PROJECT_ID, absolutePath: first, optedIn: true },
    });
    assert.equal(recalled.includes("동시 목표 A"), true);
    assert.equal(recalled.includes("동시 목표 B"), true);
    const opened = openVaultDatabase(directory);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    const status = publicSyncStatus(opened.database.readSyncSnapshot(VAULT_ID));
    assert.equal(status.aligned_with_last_check, false);
    assert.equal(status.other_device_local_only_events, "not_observable");
    const otherKey = new Uint8Array(randomBytes(32));
    const pending = await commitSealedEvent({
      directory,
      key: otherKey,
      keyId: "99999999-9999-7999-8999-999999999999",
      event: userPrompt("없는 키 기록", randomUUID()),
    });
    assert.equal(pending.ok, true);
    if (!pending.ok || !("envelope" in pending)) return;
    const marked = opened.database.applyDownloadPage({
      vaultId: VAULT_ID,
      items: [{ serverSeq: opened.database.cursor(VAULT_ID) + 1, envelope: pending.envelope }],
      classify: () => "pending_key",
    });
    assert.equal(marked.ok, true);
    assert.equal(opened.database.markRestoreComplete(VAULT_ID).ok, false);
    opened.database.close();

    let calls = 0;
    const limited: SyncClient = {
      async postEvent() {
        calls += 1;
        return { ok: true, status: 429, body: { error: "rate_limited" }, retryAfter: "86400" };
      },
      async listEvents() {
        return { ok: true, status: 200, body: { events: [] }, retryAfter: null };
      },
      async syncState() {
        return { ok: true, status: 200, body: { vault_id: VAULT_ID, latest_server_seq: 0 }, retryAfter: null };
      },
    };
    const sleeps: number[] = [];
    const capped = await syncOnce({
      directory,
      client: limited,
      secrets: device(key),
      sleep: async (ms) => { sleeps.push(ms); },
      maxAttempts: 3,
    });
    assert.equal(calls, 3);
    assert.equal(sleeps.every((ms) => ms <= 30_000), true);
    assert.equal(capped.ok && capped.outcome, "retry_exhausted");
    const recall = await recallMemory({
      directory,
      secrets: device(key),
      entry: { projectId: PROJECT_ID, absolutePath: first, optedIn: true },
    });
    assert.equal(recall.includes("other_device_local_only_events"), true);
  } finally {
    await removeDir(directory);
  }
});

test("a redirect response is not followed to another origin", async () => {
  let stolen = 0;
  const other = createServer((request, response) => {
    stolen += 1;
    assert.equal(request.headers.authorization, undefined);
    response.end("no");
  });
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", () => resolve()));
  const otherAddress = other.address();
  if (otherAddress === null || typeof otherAddress === "string") throw new Error("port");
  const first = createServer((_request, response) => {
    response.writeHead(302, { location: `http://127.0.0.1:${otherAddress.port}/take` });
    response.end();
  });
  await new Promise<void>((resolve) => first.listen(0, "127.0.0.1", () => resolve()));
  const firstAddress = first.address();
  if (firstAddress === null || typeof firstAddress === "string") throw new Error("port");
  const directory = await tempDir();
  const key = new Uint8Array(randomBytes(32));
  try {
    await queue(directory, key, "redirect");
    const client = createHttpSyncClient({
      origin: `http://127.0.0.1:${firstAddress.port}`,
      mode: "test",
      token: new Uint8Array(randomBytes(32)),
      timeoutMs: 2_000,
    });
    assert.equal(client.ok, true);
    if (!client.ok) return;
    await syncOnce({ directory, client: client.client, secrets: device(key), sleep: async () => {}, maxAttempts: 1 });
    assert.equal(stolen, 0);
  } finally {
    first.close();
    other.close();
    await removeDir(directory);
  }
});
