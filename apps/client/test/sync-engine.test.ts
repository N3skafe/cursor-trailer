import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import {
  canonicalEnvelopeJson,
  encodeBase64Url,
  type EventEnvelope,
} from "@noah/protocol";
import {
  classifySyncOrigin,
  commitSealedEvent,
  createHttpSyncClient,
  openVaultDatabase,
  planSyncAutostart,
  retryDelayMs,
  RETRY_DELAY_CAP_MS,
  runCli,
  saveSyncSettings,
  sealPlaintextEvent,
  syncOnce,
  watchSync,
  windowsPowerShellExe,
  type DeviceSecrets,
  type SyncClient,
} from "@noah/client";
import { DEVICE_ID, KEY_ID, VAULT_ID, userPrompt } from "../../../test/support.ts";

function secrets(token: Uint8Array, key: Uint8Array): DeviceSecrets {
  return {
    version: 1,
    vaultId: VAULT_ID,
    deviceId: DEVICE_ID,
    keyId: KEY_ID,
    dataKey: key,
    serverToken: token,
    recoveryExported: false,
  };
}

async function tempDir(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), "noah sync 한글 "));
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

interface Stored {
  envelope: EventEnvelope;
  serverSeq: number;
}

async function startVaultServer(token: string): Promise<{
  origin: string;
  close: () => Promise<void>;
  events: Stored[];
  setLatest: (value: number | null) => void;
  setMode: (mode: "ok" | "drop" | "destroy" | "unauthorized" | "conflict" | "huge" | "delay") => void;
}> {
  const events: Stored[] = [];
  let latestOverride: number | null = null;
  let mode: "ok" | "drop" | "destroy" | "unauthorized" | "conflict" | "huge" | "delay" = "ok";
  let tail = Promise.resolve();
  const server = createServer((request, response) => {
    const run = tail.then(() => handle(request, response), () => handle(request, response));
    tail = run.then(() => undefined, () => undefined);
  });
  server.on("clientError", () => {});
  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    if (mode === "unauthorized") {
      response.writeHead(401, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    if (mode === "huge") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(Buffer.alloc(1_200_000, 97));
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    if (request.method === "GET" && url.pathname === "/v1/sync-state") {
      const latest = latestOverride ?? events.at(-1)?.serverSeq ?? 0;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ vault_id: VAULT_ID, latest_server_seq: latest }));
      return;
    }
    if (request.method === "GET" && url.pathname === "/v1/events") {
      const after = Number(url.searchParams.get("after"));
      const limit = Number(url.searchParams.get("limit"));
      const page = events.filter((event) => event.serverSeq > after).slice(0, limit);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        events: page.map((event) => ({ server_seq: event.serverSeq, envelope: event.envelope })),
      }));
      return;
    }
    if (request.method !== "POST") {
      response.writeHead(405, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "method_not_allowed" }));
      return;
    }
    const envelope = JSON.parse(raw) as EventEnvelope;
    const existing = events.find((event) => event.envelope.event_id === envelope.event_id);
    if (mode === "conflict" || (existing !== undefined && canonicalEnvelopeJson(existing.envelope) !== canonicalEnvelopeJson(envelope))) {
      response.writeHead(409, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "event_id_conflict" }));
      return;
    }
    const stored = existing ?? { envelope, serverSeq: events.length + 1 };
    if (existing === undefined) events.push(stored);
    if (mode === "drop") {
      mode = "ok";
      request.socket.destroy();
      return;
    }
    if (mode === "destroy") {
      mode = "ok";
      response.writeHead(201, { "content-type": "application/json" });
      response.write("{");
      request.socket.destroy();
      return;
    }
    if (mode === "delay") {
      mode = "ok";
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    const status = existing === undefined ? 201 : 200;
    response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify({ event_id: stored.envelope.event_id, server_seq: stored.serverSeq }));
  }
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("port");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    events,
    setLatest: (value) => {
      latestOverride = value;
    },
    setMode: (value) => {
      mode = value;
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

async function queueEvent(directory: string, key: Uint8Array, text: string): Promise<EventEnvelope> {
  const committed = await commitSealedEvent({
    directory,
    event: userPrompt(text, randomUUID()),
    key,
    keyId: KEY_ID,
  });
  if (!committed.ok || !("envelope" in committed)) throw new Error("queue_failed");
  return committed.envelope;
}

test("sync origin, retry cap, and task plan stay explicit", () => {
  assert.equal(classifySyncOrigin("http://127.0.0.1:9", "production").ok, false);
  assert.equal(classifySyncOrigin("http://127.0.0.1:9", "test").ok, true);
  assert.equal(classifySyncOrigin("http://example.com", "test").ok, false);
  assert.equal(classifySyncOrigin("https://user:secret@example.com", "production").ok, false);
  assert.equal(retryDelayMs(0, "86400", 0, () => 0), RETRY_DELAY_CAP_MS);
  const plan = planSyncAutostart({
    executable: "C:\\Program Files\\nodejs\\node.exe",
    cliPath: "D:\\작업\\cursor trailer\\apps\\client\\dist\\cli.js",
    store: "D:\\작업\\cursor trailer\\data",
  });
  assert.equal(plan.argument.includes("\"D:\\작업\\cursor trailer\\data\""), true);
  assert.equal(plan.requiresApproval, true);
  assert.equal(plan.runLevel, "Limited");
  assert.equal(plan.rollback, "remove");
});

test("upload recovers from a lost ack, a closed socket, duplicates, and offline", async () => {
  const directory = await tempDir();
  const key = new Uint8Array(randomBytes(32));
  const tokenBytes = new Uint8Array(randomBytes(32));
  const token = encodeBase64Url(tokenBytes);
  const server = await startVaultServer(token);
  const client = createHttpSyncClient({ origin: server.origin, mode: "test", token: tokenBytes, timeoutMs: 2_000 });
  assert.equal(client.ok, true);
  if (!client.ok) return;
  const device = secrets(tokenBytes, key);
  const sleeps: number[] = [];
  try {
    const marker = "SYNC_MARKER_한글_본문_123456789";
    const envelope = await queueEvent(directory, key, marker);
    server.setMode("drop");
    const dropped = await syncOnce({
      directory,
      client: client.client,
      secrets: device,
      sleep: async (ms) => { sleeps.push(ms); },
      maxAttempts: 3,
    });
    assert.equal(dropped.ok, true);
    if (!dropped.ok) return;
    assert.equal(dropped.status.unsent, 0);
    assert.equal(dropped.status.malicious_omission_detection, "not_guaranteed");
    assert.equal(server.events.length, 1);
    assert.equal(server.events[0]?.envelope.event_id, envelope.event_id);
    const database = await readFile(path.join(directory, "vault.sqlite"));
    assert.equal(database.includes(Buffer.from(marker)), false);
    assert.equal(database.includes(Buffer.from(tokenBytes)), false);

    const again = await queueEvent(directory, key, "두 번째 요청");
    server.setMode("destroy");
    const closed = await syncOnce({
      directory,
      client: client.client,
      secrets: device,
      sleep: async () => {},
      maxAttempts: 3,
    });
    assert.equal(closed.ok, true);
    if (!closed.ok) return;
    assert.equal(closed.status.unsent, 0);
    assert.equal(server.events.filter((event) => event.envelope.event_id === again.event_id).length, 1);

    const repeated = await syncOnce({
      directory,
      client: client.client,
      secrets: device,
      sleep: async () => {},
      maxAttempts: 2,
    });
    assert.equal(repeated.ok, true);
    const opened = openVaultDatabase(directory);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    assert.equal(opened.database.listEvents(VAULT_ID).length, 2);
    opened.database.close();

    const queued = await queueEvent(directory, key, "오프라인");
    const offlineClient: SyncClient = {
      async postEvent() { return { ok: false, reason: "network" }; },
      async listEvents() { return { ok: false, reason: "network" }; },
      async syncState() { return { ok: false, reason: "network" }; },
    };
    const offline = await syncOnce({
      directory,
      client: offlineClient,
      secrets: device,
      sleep: async () => {},
      maxAttempts: 2,
    });
    assert.equal(offline.ok, true);
    if (!offline.ok) return;
    assert.equal(offline.outcome, "retry_exhausted");
    assert.equal(offline.status.unsent, 1);
    assert.equal(offline.status.aligned_with_last_check, false);
    assert.equal(JSON.stringify(offline.status).includes(token), false);
    const saved = openVaultDatabase(directory);
    if (saved.ok) {
      assert.equal(saved.database.outboxCount(VAULT_ID), 1);
      assert.equal(saved.database.findEvent(queued.event_id)?.serverSeq ?? null, null);
      saved.database.close();
    }
  } finally {
    await server.close();
    await removeDir(directory);
  }
});

test("auth and conflict stop retrying, and a regressed server cursor is a warning", async () => {
  const directory = await tempDir();
  const key = new Uint8Array(randomBytes(32));
  const tokenBytes = new Uint8Array(randomBytes(32));
  const server = await startVaultServer(encodeBase64Url(tokenBytes));
  const client = createHttpSyncClient({ origin: server.origin, mode: "test", token: tokenBytes });
  assert.equal(client.ok, true);
  if (!client.ok) return;
  const device = secrets(tokenBytes, key);
  let sleeps = 0;
  try {
    await queueEvent(directory, key, "인증 실패");
    server.setMode("unauthorized");
    const denied = await syncOnce({
      directory,
      client: client.client,
      secrets: device,
      sleep: async () => { sleeps += 1; },
      maxAttempts: 5,
    });
    assert.equal(denied.ok, true);
    if (!denied.ok) return;
    assert.equal(denied.outcome, "needs_user");
    assert.equal(denied.status.user_action, "unauthorized");
    assert.equal(denied.status.unsent, 1);
    assert.equal(sleeps, 0);
    server.setMode("conflict");
    const conflicted = await syncOnce({
      directory,
      client: client.client,
      secrets: device,
      sleep: async () => { sleeps += 1; },
      maxAttempts: 4,
    });
    assert.equal(conflicted.ok, true);
    if (!conflicted.ok) return;
    assert.equal(conflicted.status.user_action, "conflict");
    assert.equal(sleeps, 0);
    server.setMode("ok");
    const recovered = await syncOnce({
      directory,
      client: client.client,
      secrets: device,
      sleep: async () => {},
      maxAttempts: 2,
    });
    assert.equal(recovered.ok, true);
    if (!recovered.ok) return;
    assert.equal(recovered.status.unsent, 0);
    server.setLatest(0);
    const regressed = await syncOnce({
      directory,
      client: client.client,
      secrets: device,
      sleep: async () => {},
      maxAttempts: 2,
    });
    assert.equal(regressed.ok, true);
    if (!regressed.ok) return;
    assert.equal(regressed.status.warning, "server_seq_regressed");
    assert.equal(regressed.status.local_cursor > (regressed.status.server_latest_seq_at_last_check ?? 0), true);
    assert.equal(regressed.status.last_server_check_at !== null, true);
    assert.equal(regressed.status.aligned_with_last_check, false);
  } finally {
    await server.close();
    await removeDir(directory);
  }
});

test("quota_exceeded is a user action and rate_limited still retries", async () => {
  const directory = await tempDir();
  const key = new Uint8Array(randomBytes(32));
  const device = secrets(new Uint8Array(randomBytes(32)), key);
  try {
    const queued = await queueEvent(directory, key, "할당량 대기");
    let limitedPosts = 0;
    let limitedSleeps = 0;
    const limited = await syncOnce({
      directory,
      secrets: device,
      sleep: async () => { limitedSleeps += 1; },
      maxAttempts: 3,
      client: {
        async postEvent() {
          limitedPosts += 1;
          if (limitedPosts === 1) return { ok: true, status: 429, body: { error: "rate_limited" }, retryAfter: "0" };
          return { ok: true, status: 201, body: { event_id: queued.event_id, server_seq: 1 }, retryAfter: null };
        },
        async syncState() {
          return { ok: true, status: 200, body: { vault_id: VAULT_ID, latest_server_seq: 0 }, retryAfter: null };
        },
        async listEvents() {
          return { ok: true, status: 200, body: { events: [] }, retryAfter: null };
        },
      },
    });
    assert.equal(limited.ok, true);
    if (!limited.ok) return;
    assert.equal(limited.outcome, "checked");
    assert.equal(limited.status.unsent, 0);
    assert.equal(limitedPosts, 2);
    assert.equal(limitedSleeps, 1);

    const again = await queueEvent(directory, key, "할당량 초과");
    const remote = sealPlaintextEvent({
      event: userPrompt("다운로드 본문", randomUUID()),
      key,
      keyId: KEY_ID,
    });
    assert.equal(remote.ok, true);
    if (!remote.ok) return;
    let quotaPosts = 0;
    let lists = 0;
    let quotaSleeps = 0;
    const blocked = await syncOnce({
      directory,
      secrets: device,
      sleep: async () => { quotaSleeps += 1; },
      maxAttempts: 5,
      client: {
        async postEvent() {
          quotaPosts += 1;
          return { ok: true, status: 429, body: { error: "quota_exceeded" }, retryAfter: "30" };
        },
        async syncState() {
          return { ok: true, status: 200, body: { vault_id: VAULT_ID, latest_server_seq: 4 }, retryAfter: null };
        },
        async listEvents() {
          lists += 1;
          return {
            ok: true,
            status: 200,
            body: { events: [{ server_seq: 4, envelope: remote.envelope }] },
            retryAfter: null,
          };
        },
      },
    });
    assert.equal(blocked.ok, true);
    if (!blocked.ok) return;
    assert.equal(blocked.outcome, "needs_user");
    assert.equal(blocked.status.user_action, "quota_exceeded");
    assert.equal(blocked.status.unsent, 1);
    assert.equal(quotaPosts, 1);
    assert.equal(quotaSleeps, 0);
    assert.equal(lists, 1);
    const opened = openVaultDatabase(directory);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    assert.equal(opened.database.outboxCount(VAULT_ID), 1);
    assert.equal(opened.database.findEvent(again.event_id)?.serverSeq ?? null, null);
    assert.equal(opened.database.cursor(VAULT_ID), 4);
    assert.equal(opened.database.findEvent(remote.envelope.event_id) !== undefined, true);
    opened.database.close();
  } finally {
    await removeDir(directory);
  }
});

test("redirects are not followed and oversized responses are not acknowledgements", async () => {
  const tokenBytes = new Uint8Array(randomBytes(32));
  const token = encodeBase64Url(tokenBytes);
  let secondHits = 0;
  const second = createServer((_request, response) => {
    secondHits += 1;
    response.end("no");
  });
  await new Promise<void>((resolve) => second.listen(0, "127.0.0.1", () => resolve()));
  const secondAddress = second.address();
  if (secondAddress === null || typeof secondAddress === "string") throw new Error("port");
  const first = createServer((request: IncomingMessage, response: ServerResponse) => {
    response.writeHead(302, { location: `http://127.0.0.1:${secondAddress.port}/stolen` });
    response.end();
    void request;
  });
  await new Promise<void>((resolve) => first.listen(0, "127.0.0.1", () => resolve()));
  const firstAddress = first.address();
  if (firstAddress === null || typeof firstAddress === "string") throw new Error("port");
  const directory = await tempDir();
  const key = new Uint8Array(randomBytes(32));
  try {
    const client = createHttpSyncClient({
      origin: `http://127.0.0.1:${firstAddress.port}`,
      mode: "test",
      token: tokenBytes,
      timeoutMs: 2_000,
    });
    assert.equal(client.ok, true);
    if (!client.ok) return;
    await queueEvent(directory, key, "리다이렉트");
    const redirected = await syncOnce({
      directory,
      client: client.client,
      secrets: secrets(tokenBytes, key),
      sleep: async () => {},
      maxAttempts: 1,
    });
    assert.equal(redirected.ok, true);
    if (!redirected.ok) return;
    assert.equal(redirected.status.unsent, 1);
    assert.equal(secondHits, 0);
    const huge = await startVaultServer(token);
    huge.setMode("huge");
    const hugeClient = createHttpSyncClient({ origin: huge.origin, mode: "test", token: tokenBytes, maxResponseBytes: 1024 });
    assert.equal(hugeClient.ok, true);
    if (!hugeClient.ok) return;
    const oversized = await syncOnce({
      directory,
      client: hugeClient.client,
      secrets: secrets(tokenBytes, key),
      sleep: async () => {},
      maxAttempts: 1,
    });
    assert.equal(oversized.ok, true);
    if (!oversized.ok) return;
    assert.notEqual(oversized.outcome, "checked");
    assert.equal(oversized.status.unsent, 1);
    await huge.close();
  } finally {
    first.close();
    second.close();
    await removeDir(directory);
  }
});

test("a killed sync leaves the outbox, and a second run finishes one server event", async () => {
  const directory = await tempDir();
  const key = new Uint8Array(randomBytes(32));
  const tokenBytes = new Uint8Array(randomBytes(32));
  const server = await startVaultServer(encodeBase64Url(tokenBytes));
  server.setMode("delay");
  try {
    await queueEvent(directory, key, "중단 후 재시도");
    const childPath = fileURLToPath(new URL("./sync-child.ts", import.meta.url));
    const child = spawn(process.execPath, [childPath], {
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin.end(JSON.stringify({
      directory,
      origin: server.origin,
      token: encodeBase64Url(tokenBytes),
      dataKey: encodeBase64Url(key),
      vaultId: VAULT_ID,
      deviceId: DEVICE_ID,
      keyId: KEY_ID,
    }));
    const started = Date.now();
    while (server.events.length === 0 && Date.now() - started < 8_000) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(server.events.length, 1);
    child.kill();
    await once(child, "exit");
    const during = openVaultDatabase(directory);
    assert.equal(during.ok, true);
    if (!during.ok) return;
    assert.equal(during.database.outboxCount(VAULT_ID), 1);
    during.database.close();
    const client = createHttpSyncClient({ origin: server.origin, mode: "test", token: tokenBytes });
    assert.equal(client.ok, true);
    if (!client.ok) return;
    const finished = await syncOnce({
      directory,
      client: client.client,
      secrets: secrets(tokenBytes, key),
      sleep: async () => {},
      maxAttempts: 2,
    });
    assert.equal(finished.ok, true);
    if (!finished.ok) return;
    assert.equal(finished.status.unsent, 0);
    assert.equal(server.events.length, 1);
    assert.equal(finished.status.last_upload_ack !== null, true);
  } finally {
    await server.close();
    await removeDir(directory);
  }
});

test("two sync processes can upload one event without duplicating it", async () => {
  const directory = await tempDir();
  const key = new Uint8Array(randomBytes(32));
  const tokenBytes = new Uint8Array(randomBytes(32));
  const server = await startVaultServer(encodeBase64Url(tokenBytes));
  try {
    await queueEvent(directory, key, "동시 업로드");
    const childPath = fileURLToPath(new URL("./sync-child.ts", import.meta.url));
    const payload = JSON.stringify({
      directory,
      origin: server.origin,
      token: encodeBase64Url(tokenBytes),
      dataKey: encodeBase64Url(key),
      vaultId: VAULT_ID,
      deviceId: DEVICE_ID,
      keyId: KEY_ID,
    });
    const children = [0, 1].map(() => spawn(process.execPath, [childPath], {
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    }));
    for (const child of children) child.stdin.end(payload);
    const codes = await Promise.all(children.map(async (child) => {
      const [code] = await once(child, "exit");
      return code;
    }));
    assert.deepEqual(codes, [0, 0]);
    assert.equal(server.events.length, 1);
    const opened = openVaultDatabase(directory);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    assert.equal(opened.database.outboxCount(VAULT_ID), 0);
    opened.database.close();
  } finally {
    await server.close();
    await removeDir(directory);
  }
});

test("one Windows mutex blocks a second sync process", async () => {
  const childPath = fileURLToPath(new URL("./sync-lock-child.ts", import.meta.url));
  const first = spawn(process.execPath, [childPath], { shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let text = "";
  first.stdout.on("data", (chunk: Buffer) => { text += chunk.toString("utf8"); });
  const started = Date.now();
  while (!text.includes("acquired") && Date.now() - started < 8_000) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(text.includes("acquired"), true);
  const second = spawn(process.execPath, [childPath], { shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let secondText = "";
  second.stdout.on("data", (chunk: Buffer) => { secondText += chunk.toString("utf8"); });
  const [secondCode] = await once(second, "exit");
  assert.equal(secondCode, 2);
  assert.equal(secondText.includes("sync_already_running"), true);
  first.stdin.end();
  await once(first, "exit");
});

test("watch sees a local change, and autostart is not registered", async () => {
  const directory = await tempDir();
  const powershell = windowsPowerShellExe();
  assert.equal(powershell !== null, true);
  if (powershell === null) return;
  const script = fileURLToPath(new URL("../scripts/sync-task.ps1", import.meta.url));
  const query = () => new Promise<string>((resolve) => {
    const child = spawn(powershell, ["-NoProfile", "-NonInteractive", "-Command", "schtasks /Query /TN NoahMemoryBridgeSync"], {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("exit", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
  const before = await query();
  try {
    let runs = 0;
    const controller = new AbortController();
    const watching = watchSync({
      directory,
      signal: controller.signal,
      pollIntervalMs: 30_000,
      debounceMs: 30,
      run: async () => {
        runs += 1;
        if (runs >= 2) controller.abort();
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await writeFile(path.join(directory, "local-change.txt"), "changed");
    await watching;
    assert.equal(runs >= 2, true);
    const token = encodeBase64Url(new Uint8Array(randomBytes(32)));
    const saved = await saveSyncSettings(directory, { origin: "https://memory.example", mode: "production" });
    assert.equal(saved.ok, true);
    const settings = await readFile(path.join(directory, "sync-settings.json"), "utf8");
    assert.equal(settings.includes(token), false);
    const planned = await runCli([
      "sync", "autostart", "--store", directory,
      "--executable", powershell,
      "--cli", path.join(directory, "cli.js"),
    ]);
    assert.equal(planned.exitCode, 0);
    const plan = JSON.parse(planned.stdout) as { argument: string; requiresApproval: boolean };
    assert.equal(plan.argument.includes(directory), true);
    assert.equal(plan.requiresApproval, true);
    const refused = await runCli(["sync", "autostart", "register", "--store", directory, "--executable", powershell, "--cli", "cli.js"]);
    assert.equal(refused.exitCode, 2);
    assert.equal(refused.stderr.includes("approval_required"), true);
    const gated = spawn(powershell, ["-NoProfile", "-NonInteractive", "-File", script, "-Action", "register", "-Executable", powershell, "-Argument", "sync"], {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const [gateCode] = await once(gated, "exit");
    assert.equal(gateCode, 2);
    assert.equal(await query(), before);
  } finally {
    await removeDir(directory);
  }
});
