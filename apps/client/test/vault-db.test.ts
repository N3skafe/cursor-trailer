import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import {
  classifyStoreDirectory,
  commitSealedEvent,
  createDpapiSecretStore,
  defaultVaultDirectory,
  loadProjectPathMap,
  openVaultDatabase,
  saveProjectPathMap,
  type DownloadClass,
} from "@noah/client";
import { encodeBase64Url, eventEnvelopeSchema, type EventEnvelope } from "@noah/protocol";
import { DEVICE_ID, EVENT_ID, KEY_ID, PROJECT_ID, VAULT_ID } from "../../../test/support.ts";

const childPath = fileURLToPath(new URL("./store-child.ts", import.meta.url));
const MARKER = "SENSITIVE_DB_MARKER_한글_본문";
const PATH_MARKER = "C:\\비밀 경로\\작업 폴더";

function envelope(eventId: string, nonceByte: number, keyId = KEY_ID): EventEnvelope {
  return eventEnvelopeSchema.parse({
    protocol_version: 1,
    vault_id: VAULT_ID,
    project_id: PROJECT_ID,
    device_id: DEVICE_ID,
    event_id: eventId,
    key_id: keyId,
    nonce: encodeBase64Url(new Uint8Array(12).fill(nonceByte)),
    ciphertext: encodeBase64Url(Uint8Array.of(nonceByte)),
    auth_tag: encodeBase64Url(new Uint8Array(16).fill(9)),
  });
}

async function tempDir(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), "noah 저장소 한글 "));
}

async function removeDir(directory: string): Promise<void> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      await rm(directory, { recursive: true, force: true });
      return;
    } catch (error) {
      const busy = typeof error === "object" && error !== null && "code" in error && error.code === "EBUSY";
      if (!busy || attempt === 29) throw error;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}

async function waitFor(filePath: string): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    if (existsSync(filePath) || existsSync(`${filePath}.error`)) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("crash sentinel missing");
}

async function runChild(directory: string, phase: string, value: EventEnvelope, sha = "opaque", serverSeq = 1): Promise<void> {
  const payloadPath = path.join(directory, `${phase}-${value.event_id}-payload.json`);
  const sentinelPath = path.join(directory, `${phase}-${value.event_id}.sentinel`);
  await writeFile(payloadPath, JSON.stringify({ envelope: value, plaintextSha256: sha, serverSeq }));
  const child = spawn(process.execPath, [childPath, phase, directory, payloadPath, sentinelPath], {
    shell: false,
    windowsHide: true,
    stdio: "ignore",
  });
  if (phase === "insert") {
    const [code] = await once(child, "exit");
    if (code !== 0) {
      const detail = existsSync(`${sentinelPath}.error`) ? readFileSync(`${sentinelPath}.error`, "utf8") : "no-detail";
      assert.fail(`insert child exited ${code}: ${detail}`);
    }
    return;
  }
  await waitFor(sentinelPath);
  child.kill();
  await once(child, "exit");
}

test("the default directory stays under LocalAppData and outside the source repo", () => {
  const before = process.env.LOCALAPPDATA === undefined
    ? false
    : existsSync(path.join(process.env.LOCALAPPDATA, "CursorMemoryBridge"));
  const selected = defaultVaultDirectory();
  const after = process.env.LOCALAPPDATA === undefined
    ? false
    : existsSync(path.join(process.env.LOCALAPPDATA, "CursorMemoryBridge"));
  assert.equal(before, after);
  if (selected.ok) {
    assert.equal(selected.directory, path.join(process.env.LOCALAPPDATA ?? "", "CursorMemoryBridge"));
  } else {
    assert.equal(selected.reason, "store_path_in_cloud_sync");
  }
  const repo = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));
  const rejected = classifyStoreDirectory(path.join(repo, "vault-data"), {
    repoRoot: repo,
    cloudRoots: [],
    localAppData: process.env.LOCALAPPDATA,
  });
  assert.equal(rejected.ok, false);
  const cloud = classifyStoreDirectory(path.join(repo, "OneDrive", "CursorMemoryBridge"), {
    repoRoot: repo,
    cloudRoots: [path.join(repo, "OneDrive")],
    localAppData: process.env.LOCALAPPDATA,
  });
  assert.equal(cloud.ok, false);
});

test("Korean and spaced paths keep ciphertext, quarantine, and cursors consistent", async () => {
  const directory = await tempDir();
  try {
    const opened = openVaultDatabase(directory);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    const db = opened.database;
    const local = envelope(EVENT_ID, 3);
    const inserted = db.insertLocalAndOutbox(local, "hash-one");
    assert.equal(inserted.ok, true);
    if (inserted.ok) assert.equal(inserted.reused, false);
    const again = db.insertLocalAndOutbox(local, "hash-one");
    assert.equal(again.ok, true);
    if (again.ok) assert.equal(again.reused, true);
    const conflict = db.insertLocalAndOutbox({ ...local, ciphertext: encodeBase64Url(Uint8Array.of(99)) }, "hash-one");
    assert.equal(conflict.ok, false);
    if (!conflict.ok) assert.equal(conflict.reason, "event_conflict");
    assert.equal(JSON.stringify(conflict).includes(MARKER), false);

    const pending = envelope("bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb", 4, "99999999-9999-7999-8999-999999999999");
    const broken = envelope("cccccccc-cccc-7ccc-8ccc-cccccccccccc", 5);
    const page = db.applyDownloadPage({
      vaultId: VAULT_ID,
      items: [
        { serverSeq: 1, envelope: pending },
        { serverSeq: 2, envelope: broken },
      ],
      classify(value): DownloadClass {
        if (value.key_id !== KEY_ID) return "pending_key";
        return "decryption_failed";
      },
    });
    assert.equal(page.ok, true);
    if (page.ok) assert.equal(page.cursor, 2);
    assert.equal(db.markRestoreComplete(VAULT_ID).ok, false);
    const gapped = db.applyDownloadPage({
      vaultId: VAULT_ID,
      items: [{ serverSeq: 4, envelope: envelope("dddddddd-dddd-7ddd-8ddd-dddddddddddd", 6) }],
      classify: () => "stored",
    });
    assert.equal(gapped.ok, true);
    if (gapped.ok) assert.equal(gapped.cursor, 4);
    assert.equal(db.cursor(VAULT_ID), 4);
    const backwards = db.applyDownloadPage({
      vaultId: VAULT_ID,
      items: [{ serverSeq: 3, envelope: envelope("eeeeeeee-eeee-7eee-8eee-eeeeeeeeeeee", 7) }],
      classify: () => "stored",
    });
    assert.equal(backwards.ok, false);
    if (!backwards.ok) assert.equal(backwards.reason, "cursor_gap");
    assert.equal(db.cursor(VAULT_ID), 4);
    const wrongVault = {
      ...envelope("ffffffff-ffff-7fff-8fff-ffffffffffff", 8),
      vault_id: "12121212-1212-7121-8121-121212121212",
    };
    const foreign = db.applyDownloadPage({
      vaultId: VAULT_ID,
      items: [{ serverSeq: 5, envelope: wrongVault }],
      classify: () => "stored",
    });
    assert.equal(foreign.ok, false);
    assert.equal(db.cursor(VAULT_ID), 4);
    const cursorBefore = db.cursor(VAULT_ID);
    const reprocessed = db.reprocess(VAULT_ID, (value) => value.key_id === KEY_ID ? "stored" : "pending_key");
    assert.equal(reprocessed.ok, true);
    if (reprocessed.ok) {
      assert.equal(reprocessed.cursor, cursorBefore);
      assert.equal(reprocessed.pending, 1);
      assert.equal(reprocessed.quarantined, 0);
      assert.equal(reprocessed.restored, 1);
    }
    assert.equal(db.markRestoreComplete(VAULT_ID).ok, false);
    db.close();
  } finally {
    await removeDir(directory);
  }
});

test("a vault download accepts server_seq gaps left by another vault", async () => {
  const directory = await tempDir();
  const otherVault = "12121212-1212-7121-8121-121212121212";
  try {
    const opened = openVaultDatabase(directory);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    const db = opened.database;
    const other = (eventId: string, nonceByte: number): EventEnvelope => ({
      ...envelope(eventId, nonceByte),
      vault_id: otherVault,
    });
    const first = db.applyDownloadPage({
      vaultId: VAULT_ID,
      items: [
        { serverSeq: 2, envelope: envelope("abababab-abab-7aba-8aba-abababababab", 11) },
        { serverSeq: 4, envelope: envelope("bcbcbcbc-bcbc-7bcb-8bcb-bcbcbcbcbcbc", 12) },
      ],
      classify: () => "stored",
    });
    assert.equal(first.ok, true);
    if (first.ok) assert.equal(first.cursor, 4);
    const second = db.applyDownloadPage({
      vaultId: otherVault,
      items: [
        { serverSeq: 1, envelope: other("cdcdcdcd-cdcd-7cdc-8cdc-cdcdcdcdcdcd", 13) },
        { serverSeq: 3, envelope: other("dededede-dede-7ded-8ded-dededededede", 14) },
      ],
      classify: () => "stored",
    });
    assert.equal(second.ok, true);
    if (second.ok) assert.equal(second.cursor, 3);
    const later = db.applyDownloadPage({
      vaultId: VAULT_ID,
      items: [{ serverSeq: 6, envelope: envelope("efefefef-efef-7efe-8efe-efefefefefef", 15) }],
      classify: () => "stored",
    });
    assert.equal(later.ok, true);
    if (later.ok) assert.equal(later.cursor, 6);
    assert.equal(db.cursor(otherVault), 3);
    const unordered = db.applyDownloadPage({
      vaultId: VAULT_ID,
      items: [
        { serverSeq: 9, envelope: envelope("f1f1f1f1-f1f1-7f1f-8f1f-f1f1f1f1f1f1", 16) },
        { serverSeq: 8, envelope: envelope("f2f2f2f2-f2f2-7f2f-8f2f-f2f2f2f2f2f2", 17) },
      ],
      classify: () => "stored",
    });
    assert.equal(unordered.ok, false);
    assert.equal(db.cursor(VAULT_ID), 6);
    db.close();
  } finally {
    await removeDir(directory);
  }
});

test("a sealed sensitive string is absent from the database and WAL", async () => {
  const directory = await tempDir();
  try {
    const key = new Uint8Array(randomBytes(32));
    const event = {
      schema_version: 1 as const,
      event_id: EVENT_ID,
      vault_id: VAULT_ID,
      project_id: PROJECT_ID,
      task_id: "55555555-5555-7555-8555-555555555555",
      device_id: DEVICE_ID,
      source_conversation_id: "77777777-7777-7777-8777-777777777777",
      source_generation_id: "88888888-8888-7888-8888-888888888888",
      event_type: "user_prompt" as const,
      observed_at: "2026-11-15T00:00:00.000Z",
      parent_event_ids: [] as string[],
      payload: { collection: { status: "collected" as const, text: MARKER } },
    };
    const committed = await commitSealedEvent({ directory, event, key, keyId: KEY_ID });
    assert.equal(committed.ok, true);
    const marker = Buffer.from(MARKER, "utf8");
    const names = await readdir(directory, { recursive: true });
    for (const name of names) {
      const full = path.join(directory, name.toString());
      if (!existsSync(full) || !(await stat(full)).isFile()) continue;
      const bytes = await readFile(full);
      assert.equal(bytes.includes(marker), false, name.toString());
    }
  } finally {
    await removeDir(directory);
  }
});

test("readonly database writes fail without echoing a body", async () => {
  const directory = await tempDir();
  const databasePath = path.join(directory, "vault.sqlite");
  try {
    const opened = openVaultDatabase(directory);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    opened.database.close();
    chmodSync(databasePath, 0o444);
    const blocked = openVaultDatabase(directory);
    if (!blocked.ok) {
      assert.equal(blocked.reason, "store_write_failed");
      return;
    }
    const result = blocked.database.insertLocalAndOutbox(envelope("eeeeeeee-eeee-7eee-8eee-eeeeeeeeeeee", 8), "hash");
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.reason, "store_write_failed");
    assert.equal(JSON.stringify(result).includes(MARKER), false);
    blocked.database.close();
  } finally {
    chmodSync(databasePath, 0o666);
    await removeDir(directory);
  }
});

test("hook processes can insert concurrently and reuse the same event", async () => {
  const directory = await tempDir();
  try {
    const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"];
    await Promise.all(ids.map((id, index) => runChild(directory, "insert", envelope(id, index + 10))));
    await Promise.all([0, 1].map(() => runChild(directory, "insert", envelope(ids[0] ?? EVENT_ID, 10))));
    const opened = openVaultDatabase(directory);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    try {
      assert.equal(opened.database.outboxCount(VAULT_ID), 4);
    } finally {
      opened.database.close();
    }
  } finally {
    await removeDir(directory);
  }
});

test("killing the process around commit, ack, and download leaves a consistent database", async () => {
  const directory = await tempDir();
  try {
    await runChild(directory, "during_local_insert", envelope(EVENT_ID, 21));
    let opened = openVaultDatabase(directory);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    assert.equal(opened.database.outboxCount(VAULT_ID), 0);
    assert.equal(opened.database.integrity().ok, true);
    opened.database.close();

    await runChild(directory, "after_local_commit", envelope("bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb", 22));
    opened = openVaultDatabase(directory);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    assert.equal(opened.database.outboxCount(VAULT_ID), 1);
    assert.equal(opened.database.listOutbox(VAULT_ID).length, 1);
    assert.equal(opened.database.integrity().ok, true);
    opened.database.close();

    await runChild(directory, "after_ack", envelope("cccccccc-cccc-7ccc-8ccc-cccccccccccc", 23));
    opened = openVaultDatabase(directory);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    assert.equal(opened.database.outboxCount(VAULT_ID), 1);
    assert.equal(opened.database.findEvent("cccccccc-cccc-7ccc-8ccc-cccccccccccc") !== undefined, true);
    opened.database.close();

    await runChild(directory, "during_download", envelope("dddddddd-dddd-7ddd-8ddd-dddddddddddd", 24), "opaque", 1);
    opened = openVaultDatabase(directory);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    assert.equal(opened.database.cursor(VAULT_ID), 0);
    assert.equal(opened.database.findEvent("dddddddd-dddd-7ddd-8ddd-dddddddddddd"), undefined);
    assert.equal(opened.database.integrity().ok, true);
    opened.database.close();
  } finally {
    await removeDir(directory);
  }
});

test("dpapi: an absolute project path stays out of sqlite", async () => {
  const directory = await tempDir();
  try {
    const opened = openVaultDatabase(directory);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    opened.database.close();
    const saved = await saveProjectPathMap(createDpapiSecretStore(), directory, [{
      projectId: PROJECT_ID,
      absolutePath: PATH_MARKER,
    }]);
    assert.equal(saved.ok, true);
    const loaded = await loadProjectPathMap(createDpapiSecretStore(), directory);
    assert.equal(loaded.ok, true);
    if (loaded.ok) assert.equal(loaded.entries[0]?.absolutePath, PATH_MARKER);
    const marker = Buffer.from(PATH_MARKER, "utf8");
    for (const name of await readdir(directory)) {
      if (!name.endsWith(".sqlite") && !name.endsWith(".sqlite-wal") && !name.endsWith(".sqlite-shm")) continue;
      const bytes = await readFile(path.join(directory, name));
      assert.equal(bytes.includes(marker), false, name);
    }
    const protectedFile = await readFile(path.join(directory, "path-map.dpapi"));
    assert.equal(protectedFile.includes(marker), false);
  } finally {
    await removeDir(directory);
  }
});
