import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  createDeviceSecrets,
  createDpapiSecretStore,
  loadDeviceSecrets,
  recoverySecretFileText,
  restoreBackupFile,
  runCli,
  saveDeviceSecrets,
} from "@noah/client";
import { encodeBase64Url } from "@noah/protocol";
import { KEY_ID, VAULT_ID } from "../../../test/support.ts";

test("backup key and recovery export omit the server token and do not print secrets", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "noah cli backup 한글 "));
  const store = path.join(directory, "store");
  const backupPath = path.join(directory, "key-backup.json");
  const secretPath = path.join(directory, "복구 비밀.txt");
  const dataKey = new Uint8Array(randomBytes(32));
  const recovery = new Uint8Array(randomBytes(32));
  const encoded = encodeBase64Url(recovery);
  const created = createDeviceSecrets({ vaultId: VAULT_ID, keyId: KEY_ID, dataKey });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const tokenText = encodeBase64Url(created.secrets.serverToken);
  const keyText = encodeBase64Url(dataKey);
  const dpapi = createDpapiSecretStore();
  try {
    assert.equal((await saveDeviceSecrets(dpapi, path.join(store, "device-secrets.dpapi"), created.secrets)).ok, true);
    const markerPath = path.join(directory, "existing-backup.json");
    await writeFile(markerPath, "keep-me");
    let markerReads = 0;
    const kept = await runCli(["backup", "key", "--store", store, "--dest", markerPath], {
      readHidden: async () => {
        markerReads += 1;
        return encoded;
      },
    });
    assert.equal(kept.exitCode, 1);
    assert.equal(kept.stderr, "backup_destination_exists\n");
    assert.equal(kept.stdout, "");
    assert.equal(markerReads, 0);
    assert.equal(await readFile(markerPath, "utf8"), "keep-me");

    let mismatchReads = 0;
    const mismatch = await runCli([
      "recovery", "export", "--store", store, "--dest", secretPath, "--backup", backupPath,
    ], {
      readHidden: async () => {
        mismatchReads += 1;
        return mismatchReads === 1 ? encoded : `${encoded}x`;
      },
    });
    assert.equal(mismatch.exitCode, 1);
    assert.equal(mismatch.stderr, "confirmation_mismatch\n");
    assert.equal(mismatch.stdout.includes(encoded), false);
    assert.equal(mismatch.stderr.includes(encoded), false);
    await assert.rejects(readFile(secretPath, "utf8"));

    const backedUp = await runCli(["backup", "key", "--store", store, "--dest", backupPath], {
      readHidden: async () => encoded,
    });
    assert.equal(backedUp.exitCode, 0);
    assert.equal(backedUp.stdout, "key_backup_created\n");
    assert.equal(backedUp.stderr, "");
    assert.equal(backedUp.stdout.includes(encoded), false);
    assert.equal(backedUp.stdout.includes(tokenText), false);
    const stored = await readFile(backupPath, "utf8");
    assert.equal(stored.includes("server_token"), false);
    assert.equal(stored.includes(tokenText), false);
    assert.equal(stored.includes(keyText), false);
    assert.equal(stored.includes(encoded), false);

    const wrongSecret = new Uint8Array(recovery);
    wrongSecret[0] = (wrongSecret[0] ?? 0) ^ 0xff;
    const rejected = await restoreBackupFile({ filePath: backupPath, recoverySecret: wrongSecret });
    assert.equal(rejected.ok, false);
    if (!rejected.ok) assert.equal(rejected.reason, "authentication_failed");
    assert.equal(JSON.stringify(rejected).includes(keyText), false);
    assert.equal(JSON.stringify(rejected).includes(tokenText), false);
    const opened = await restoreBackupFile({ filePath: backupPath, recoverySecret: recovery });
    assert.equal(opened.ok, true);
    if (opened.ok) assert.ok(opened.payload.dataKey.every((byte, index) => byte === dataKey[index]));

    const samePath = await runCli([
      "recovery", "export", "--store", store, "--dest", backupPath, "--backup", backupPath,
    ], { readHidden: async () => encoded });
    assert.equal(samePath.stderr, "destination_conflict\n");
    assert.equal(samePath.stdout.includes(encoded), false);

    const existingRecovery = path.join(directory, "existing-recovery.txt");
    await writeFile(existingRecovery, "keep-recovery");
    let existingReads = 0;
    const refusedExport = await runCli([
      "recovery", "export", "--store", store, "--dest", existingRecovery, "--backup", backupPath,
    ], {
      readHidden: async () => {
        existingReads += 1;
        return encoded;
      },
    });
    assert.equal(refusedExport.stderr, "export_failed\n");
    assert.equal(existingReads, 0);
    assert.equal(await readFile(existingRecovery, "utf8"), "keep-recovery");

    const exported = await runCli([
      "recovery", "export", "--store", store, "--dest", secretPath, "--backup", backupPath,
    ], { readHidden: async () => encoded });
    assert.equal(exported.exitCode, 0);
    assert.equal(exported.stdout, "");
    assert.equal(exported.stderr, "recovery_file_is_plaintext_secret\n");
    assert.equal(exported.stdout.includes(encoded), false);
    assert.equal(exported.stderr.includes(encoded), false);
    assert.equal(exported.stdout.includes(tokenText), false);
    assert.equal(exported.stderr.includes(tokenText), false);
    assert.equal(await readFile(secretPath, "utf8"), recoverySecretFileText(recovery));
    const reloaded = await loadDeviceSecrets(dpapi, path.join(store, "device-secrets.dpapi"));
    assert.equal(reloaded.ok, true);
    if (!reloaded.ok) return;
    assert.equal(reloaded.secrets.recoveryExported, true);
    assert.ok(reloaded.secrets.serverToken.every((byte, index) => byte === created.secrets.serverToken[index]));

    let secondReads = 0;
    const secondPath = path.join(directory, "두번째 복구.txt");
    const second = await runCli([
      "recovery", "export", "--store", store, "--dest", secondPath, "--backup", backupPath,
    ], {
      readHidden: async () => {
        secondReads += 1;
        return encoded;
      },
    });
    assert.equal(second.stderr, "recovery_already_exported\n");
    assert.equal(second.stdout.includes(encoded), false);
    assert.equal(secondReads, 0);
    await assert.rejects(readFile(secondPath, "utf8"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("backup key refuses a missing device record and a DPAPI failure", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "noah cli refuse 한글 "));
  const backupPath = path.join(directory, "key-backup.json");
  try {
    const missing = await runCli(["backup", "key", "--store", directory, "--dest", backupPath], {
      readHidden: async () => "not-used",
    });
    assert.equal(missing.exitCode, 1);
    assert.equal(missing.stderr, "device_record_missing\n");
    assert.equal(missing.stdout, "");
    await assert.rejects(readFile(backupPath, "utf8"));

    await writeFile(path.join(directory, "device-secrets.dpapi"), Buffer.from("not-dpapi"));
    const failed = await runCli(["backup", "key", "--store", directory, "--dest", backupPath], {
      readHidden: async () => "not-used",
    });
    assert.equal(failed.exitCode, 1);
    assert.equal(failed.stderr, "dpapi_failed\n");
    assert.equal(failed.stdout, "");
    assert.equal(failed.stderr.includes("not-dpapi"), false);
    await assert.rejects(readFile(backupPath, "utf8"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
