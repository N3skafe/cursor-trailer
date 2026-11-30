import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  confirmRecoverySecret,
  createBackupFile,
  createDeviceSecrets,
  createHiddenLineReader,
  exportConfirmedRecoverySecret,
  exportRecoverySecretFile,
  parseRecoverySecretText,
  recoverySecretFileText,
  openSealedEvent,
  restoreBackupFile,
  sealPlaintextEvent,
  type DeviceSecrets,
  type HiddenInput,
} from "@noah/client";
import { encodeBase64Url } from "@noah/protocol";
import { EventEmitter } from "node:events";
import { KEY_ID, userPrompt, VAULT_ID } from "../../../test/support.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));

test("backup restore round-trips the data key and rejects the wrong recovery secret", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "noah backup 한글 "));
  const backupPath = path.join(directory, "vault.backup.json");
  const dataKey = new Uint8Array(randomBytes(32));
  const recovery = new Uint8Array(randomBytes(32));
  const tokenMarker = encodeBase64Url(randomBytes(32));
  try {
    const created = await createBackupFile({
      filePath: backupPath,
      recoverySecret: recovery,
      payload: { vaultId: VAULT_ID, keyId: KEY_ID, dataKey },
    });
    assert.equal(created.ok, true);
    const stored = await readFile(backupPath, "utf8");
    assert.equal(stored.includes("server_token"), false);
    assert.equal(stored.includes(tokenMarker), false);
    assert.equal(stored.includes("zlib"), false);
    const restored = await restoreBackupFile({ filePath: backupPath, recoverySecret: recovery });
    assert.equal(restored.ok, true);
    if (restored.ok) assert.ok(restored.payload.dataKey.every((byte, index) => byte === dataKey[index]));
    const wrong = new Uint8Array(recovery);
    wrong[0] = wrong[0] === 0 ? 1 : 0;
    const rejected = await restoreBackupFile({ filePath: backupPath, recoverySecret: wrong });
    assert.equal(rejected.ok, false);
    if (!rejected.ok) assert.equal(rejected.reason, "authentication_failed");
    assert.equal(JSON.stringify(rejected).includes(encodeBase64Url(dataKey)), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("sealed events still open after tampering checks and a wrong key returns no plaintext", () => {
  const key = new Uint8Array(randomBytes(32));
  const sealed = sealPlaintextEvent({ event: userPrompt("한글 본문"), key, keyId: KEY_ID });
  assert.equal(sealed.ok, true);
  if (!sealed.ok) return;
  const wrongKey = new Uint8Array(randomBytes(32));
  const wrong = openSealedEvent(sealed.envelope, wrongKey);
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.equal(wrong.reason, "authentication_failed");
  for (const field of ["nonce", "auth_tag", "ciphertext"] as const) {
    const tampered = { ...sealed.envelope, [field]: flip(sealed.envelope[field]) };
    const opened = openSealedEvent(tampered, key);
    assert.equal(opened.ok, false);
    assert.equal(JSON.stringify(opened).includes("한글 본문"), false);
  }
  const sources = ["seal.ts", "backup.ts", "outbox.ts"].map((name) => readFileSync(path.join(root, "apps/client/src", name), "utf8"));
  const combined = sources.join("\n");
  assert.equal(combined.includes("zlib"), false);
  assert.equal(combined.includes("gzip"), false);
  assert.equal(combined.includes("brotli"), false);
});

test("hidden confirmation does not echo a mismatched recovery secret", async () => {
  const secret = encodeBase64Url(randomBytes(32));
  let calls = 0;
  const result = await confirmRecoverySecret(async () => {
    calls += 1;
    return calls === 1 ? secret : `${secret}x`;
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, "confirmation_mismatch");
  assert.equal(JSON.stringify(result).includes(secret), false);
});

test("the raw hidden reader does not write the entered secret", async () => {
  const secret = "abcDEF12";
  const input = new FakeInput();
  const chunks: string[] = [];
  const read = createHiddenLineReader(input, { write(text) { chunks.push(text); } });
  const pending = read("복구 비밀을 입력하세요.");
  input.emit("data", Buffer.from(`${secret}\r`));
  assert.equal(await pending, secret);
  assert.equal(chunks.join("").includes(secret), false);
});

test("recovery export requires approval, a separate path, and a plaintext warning", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "noah export 한글 "));
  const backupPath = path.join(directory, "vault.backup.json");
  const secretPath = path.join(directory, "복구 비밀.txt");
  const dataKey = new Uint8Array(randomBytes(32));
  const recovery = new Uint8Array(randomBytes(32));
  const createdSecrets = createDeviceSecrets({ vaultId: VAULT_ID, keyId: KEY_ID, dataKey });
  assert.equal(createdSecrets.ok, true);
  if (!createdSecrets.ok) return;
  let stored: DeviceSecrets = createdSecrets.secrets;
  try {
    assert.equal((await createBackupFile({
      filePath: backupPath,
      recoverySecret: recovery,
      payload: { vaultId: VAULT_ID, keyId: KEY_ID, dataKey },
    })).ok, true);
    const denied = await exportRecoverySecretFile({
      secrets: stored,
      secret: recovery,
      destinationPath: secretPath,
      backupPath,
      approved: false,
      persist: async () => ({ ok: true }),
    });
    assert.equal(denied.ok, false);
    const samePath = await exportRecoverySecretFile({
      secrets: stored,
      secret: recovery,
      destinationPath: backupPath,
      backupPath,
      approved: true,
      persist: async () => ({ ok: true }),
    });
    assert.equal(samePath.ok, false);
    if (!samePath.ok) assert.equal(samePath.reason, "destination_conflict");
    const exported = await exportRecoverySecretFile({
      secrets: stored,
      secret: recovery,
      destinationPath: secretPath,
      backupPath,
      approved: true,
      persist: async (secrets) => {
        stored = secrets;
        return { ok: true };
      },
    });
    assert.equal(exported.ok, true);
    if (exported.ok) assert.equal(exported.warning, "recovery_file_is_plaintext_secret");
    const fileText = await readFile(secretPath, "utf8");
    assert.equal(fileText.includes("평문 복구 비밀"), true);
    assert.equal(stored.recoveryExported, true);
    const second = await exportRecoverySecretFile({
      secrets: stored,
      secret: recovery,
      destinationPath: path.join(directory, "두번째.txt"),
      backupPath,
      approved: true,
      persist: async () => ({ ok: true }),
    });
    assert.equal(second.ok, false);
    if (!second.ok) assert.equal(second.reason, "recovery_already_exported");
    const mismatchPath = path.join(directory, "불일치.txt");
    let attempts = 0;
    const mismatch = await exportConfirmedRecoverySecret({
      secrets: createdSecrets.secrets,
      destinationPath: mismatchPath,
      backupPath,
      readHidden: async () => {
        attempts += 1;
        return attempts === 1 ? encodeBase64Url(recovery) : "not-the-same-secret";
      },
      persist: async () => ({ ok: true }),
    });
    assert.equal(mismatch.ok, false);
    if (!mismatch.ok) assert.equal(mismatch.reason, "confirmation_mismatch");
    assert.equal(JSON.stringify(mismatch).includes(encodeBase64Url(recovery)), false);
    await assert.rejects(readFile(mismatchPath, "utf8"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("recovery secret text accepts the documented file and a bare secret, and rejects damaged input", () => {
  const secret = new Uint8Array(randomBytes(32));
  const encoded = encodeBase64Url(secret);
  const file = parseRecoverySecretText(recoverySecretFileText(secret));
  assert.equal(file.ok, true);
  if (file.ok) assert.deepEqual(file.secret, secret);
  const crlf = parseRecoverySecretText(recoverySecretFileText(secret).replaceAll("\n", "\r\n"));
  assert.equal(crlf.ok, true);
  const bom = parseRecoverySecretText(`\uFEFF${recoverySecretFileText(secret)}`);
  assert.equal(bom.ok, true);
  const bare = parseRecoverySecretText(`${encoded}\n`);
  assert.equal(bare.ok, true);
  if (bare.ok) assert.deepEqual(bare.secret, secret);
  const truncated = parseRecoverySecretText(recoverySecretFileText(secret).split("\n").slice(0, 3).join("\n"));
  assert.equal(truncated.ok, false);
  if (!truncated.ok) assert.equal(truncated.reason, "recovery_secret_invalid");
  const extra = parseRecoverySecretText(`${recoverySecretFileText(secret).trim()}\n${encodeBase64Url(randomBytes(32))}`);
  assert.equal(extra.ok, false);
  const short = parseRecoverySecretText(encodeBase64Url(randomBytes(31)));
  assert.equal(short.ok, false);
  const padded = parseRecoverySecretText(`${encoded}=`);
  assert.equal(padded.ok, false);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const last = encoded[encoded.length - 1] ?? "A";
  const flipped = alphabet[(alphabet.indexOf(last) ^ 1) & 63] ?? "A";
  const nonCanonical = parseRecoverySecretText(encoded.slice(0, -1) + flipped);
  assert.equal(nonCanonical.ok, false);
  assert.equal(JSON.stringify(nonCanonical).includes(encoded), false);
});

class FakeInput extends EventEmitter implements HiddenInput {
  isTTY = true;
  setRawMode(): void {}
  resume(): void {}
  pause(): void {}
}

function flip(value: string): string {
  const bytes = Buffer.from(value);
  const index = bytes.length - 1;
  const current = bytes[index] ?? 0;
  bytes[index] = current === 65 ? 66 : 65;
  return bytes.toString("utf8");
}
