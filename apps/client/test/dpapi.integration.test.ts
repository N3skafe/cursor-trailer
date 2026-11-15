import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  createDeviceSecrets,
  createDpapiSecretStore,
  dpapiProcessArguments,
  loadDeviceSecrets,
  saveDeviceSecrets,
} from "@noah/client";
import { encodeBase64Url } from "@noah/protocol";
import { KEY_ID, VAULT_ID } from "../../../test/support.ts";

test("dpapi: process arguments do not carry a secret and skip the profile", () => {
  const args = dpapiProcessArguments("C:\\Program Files\\noah\\dpapi.ps1", "protect");
  assert.deepEqual(args.slice(0, 3), ["-NoProfile", "-NonInteractive", "-File"]);
  assert.equal(args.includes("-Command"), false);
  assert.equal(args.includes("-EncodedCommand"), false);
  assert.equal(args.some((arg) => arg.includes("001122")), false);
});

test("dpapi: CurrentUser protect and unprotect round-trip a device record", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "noah dpapi 한글 "));
  const filePath = path.join(directory, "device.bin");
  const dataKey = new Uint8Array(randomBytes(32));
  const store = createDpapiSecretStore();
  try {
    const first = createDeviceSecrets({ vaultId: VAULT_ID, keyId: KEY_ID, dataKey });
    const second = createDeviceSecrets({ vaultId: VAULT_ID, keyId: KEY_ID, dataKey });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    if (!first.ok || !second.ok) return;
    assert.notEqual(first.secrets.deviceId, second.secrets.deviceId);
    assert.equal(Buffer.from(first.secrets.serverToken).equals(Buffer.from(second.secrets.serverToken)), false);
    assert.equal(Buffer.from(first.secrets.serverToken).equals(Buffer.from(dataKey)), false);
    const saved = await saveDeviceSecrets(store, filePath, first.secrets);
    assert.equal(saved.ok, true);
    const onDisk = new Uint8Array(await readFile(filePath));
    assert.equal(Buffer.from(onDisk).includes(Buffer.from(dataKey)), false);
    assert.equal(Buffer.from(onDisk).includes(Buffer.from(encodeBase64Url(dataKey))), false);
    const loaded = await loadDeviceSecrets(store, filePath);
    assert.equal(loaded.ok, true);
    if (loaded.ok) {
      assert.equal(loaded.secrets.deviceId, first.secrets.deviceId);
      assert.ok(loaded.secrets.dataKey.every((byte, index) => byte === dataKey[index]));
      assert.ok(loaded.secrets.serverToken.every((byte, index) => byte === first.secrets.serverToken[index]));
    }
    const marker = "PLAINTEXT_FALLBACK_MARKER";
    await writeFile(filePath, marker);
    const fallback = await loadDeviceSecrets(store, filePath);
    assert.equal(fallback.ok, false);
    assert.equal(JSON.stringify(fallback).includes(marker), false);
    assert.equal(JSON.stringify(fallback).includes(encodeBase64Url(dataKey)), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
