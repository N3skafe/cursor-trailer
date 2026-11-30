import { Buffer } from "node:buffer";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { createDeviceSecrets, createDpapiSecretStore, parseRecoverySecretText, restoreBackupFile, saveDeviceSecrets } from "@noah/client";

function option(name) {
  const index = process.argv.indexOf(name);
  const value = process.argv[index + 1];
  if (index < 0 || value === undefined || value.startsWith("--")) return undefined;
  return value;
}

function fail(code) {
  process.stderr.write(`${code}\n`);
  process.exit(1);
}

const store = option("--store");
const keyBackup = option("--key-backup");
const tokenFile = option("--token-file");
if (store === undefined || keyBackup === undefined || tokenFile === undefined) {
  fail("device_restore_invalid");
}
const stdinText = readFileSync(0, "utf8");
const secretsPath = path.join(store, "device-secrets.dpapi");
if (existsSync(secretsPath)) fail("device_secrets_exist");
if (existsSync(tokenFile)) fail("token_file_exists");
const parsed = parseRecoverySecretText(stdinText);
if (!parsed.ok) fail(parsed.reason);
const restored = await restoreBackupFile({
  filePath: keyBackup,
  recoverySecret: parsed.secret,
});
if (!restored.ok) fail(restored.reason);
const created = createDeviceSecrets({
  vaultId: restored.payload.vaultId,
  keyId: restored.payload.keyId,
  dataKey: restored.payload.dataKey,
});
if (!created.ok) fail(created.reason);
const saved = await saveDeviceSecrets(createDpapiSecretStore(), secretsPath, created.secrets, "create");
if (!saved.ok) fail(saved.reason);
mkdirSync(path.dirname(tokenFile), { recursive: true });
try {
  writeFileSync(tokenFile, `${Buffer.from(created.secrets.serverToken).toString("base64url")}\n`, { flag: "wx" });
} catch (error) {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  fail(code === "EEXIST" ? "token_file_exists" : "token_file_write_failed");
}
process.stderr.write("token_file_is_plaintext\n");
process.stdout.write(`${created.secrets.deviceId}\n`);
