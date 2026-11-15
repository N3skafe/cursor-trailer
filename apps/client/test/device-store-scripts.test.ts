import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { createBackupFile, loadDeviceSecrets, createDpapiSecretStore } from "@noah/client";
import { KEY_ID, VAULT_ID } from "../../../test/support.ts";

async function run(script, args, input) {
  const child = spawn(process.execPath, [script, ...args], {
    shell: false,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (input !== undefined) child.stdin.end(input);
  else child.stdin.end();
  const out = [];
  const err = [];
  child.stdout.on("data", (chunk) => out.push(chunk));
  child.stderr.on("data", (chunk) => err.push(chunk));
  const [code] = await once(child, "exit");
  return {
    code,
    stdout: Buffer.concat(out).toString("utf8"),
    stderr: Buffer.concat(err).toString("utf8"),
  };
}

test("device store scripts do not print the token and restore the data key", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "noah 기기 한글 "));
  const store = path.join(root, "store");
  const restored = path.join(root, "restored");
  const tokenFile = path.join(root, "token.txt");
  const restoredToken = path.join(root, "restored-token.txt");
  const keyBackup = path.join(root, "key-backup.json");
  const initScript = new URL("../scripts/init-device-store.mjs", import.meta.url);
  const restoreScript = new URL("../scripts/restore-device-store.mjs", import.meta.url);
  try {
    const created = await run(fileURLToPath(initScript), [
      "--store", store,
      "--vault-id", VAULT_ID,
      "--key-id", KEY_ID,
      "--token-file", tokenFile,
    ]);
    assert.equal(created.code, 0);
    const token = (await readFile(tokenFile, "utf8")).trim();
    assert.equal(token.length >= 32, true);
    assert.equal(created.stdout.includes(token), false);
    assert.equal(created.stderr.includes(token), false);
    assert.equal(created.stderr.includes("token_file_is_plaintext"), true);
    const loaded = await loadDeviceSecrets(createDpapiSecretStore(), path.join(store, "device-secrets.dpapi"));
    assert.equal(loaded.ok, true);
    if (!loaded.ok) return;
    const recovery = new Uint8Array(randomBytes(32));
    const backup = await createBackupFile({
      filePath: keyBackup,
      recoverySecret: recovery,
      payload: { vaultId: VAULT_ID, keyId: KEY_ID, dataKey: loaded.secrets.dataKey },
    });
    assert.equal(backup.ok, true);
    const again = await run(fileURLToPath(restoreScript), [
      "--store", restored,
      "--key-backup", keyBackup,
      "--token-file", restoredToken,
    ], Buffer.from(recovery).toString("base64url"));
    assert.equal(again.code, 0);
    const second = await loadDeviceSecrets(createDpapiSecretStore(), path.join(restored, "device-secrets.dpapi"));
    assert.equal(second.ok, true);
    if (!second.ok) return;
    assert.equal(Buffer.from(second.secrets.dataKey).equals(Buffer.from(loaded.secrets.dataKey)), true);
    assert.equal(second.secrets.deviceId === loaded.secrets.deviceId, false);
    assert.equal(again.stdout.includes(Buffer.from(recovery).toString("base64url")), false);
    assert.equal(again.stdout.includes(token), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
