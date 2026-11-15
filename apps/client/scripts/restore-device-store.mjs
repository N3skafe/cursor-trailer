import { readFileSync } from "node:fs";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createDeviceSecrets, createDpapiSecretStore, restoreBackupFile, saveDeviceSecrets } from "@noah/client";

function option(name) {
  const index = process.argv.indexOf(name);
  const value = process.argv[index + 1];
  if (index < 0 || value === undefined || value.startsWith("--")) return undefined;
  return value;
}

const store = option("--store");
const keyBackup = option("--key-backup");
const tokenFile = option("--token-file");
const recovery = readFileSync(0, "utf8").trim();
if (store === undefined || keyBackup === undefined || tokenFile === undefined || recovery.length < 32) {
  process.stderr.write("device_restore_invalid\n");
  process.exit(1);
}
const restored = await restoreBackupFile({
  filePath: keyBackup,
  recoverySecret: Buffer.from(recovery, "base64url"),
});
if (!restored.ok) {
  process.stderr.write(`${restored.reason}\n`);
  process.exit(1);
}
const created = createDeviceSecrets({
  vaultId: restored.payload.vaultId,
  keyId: restored.payload.keyId,
  dataKey: restored.payload.dataKey,
});
if (!created.ok) {
  process.stderr.write(`${created.reason}\n`);
  process.exit(1);
}
mkdirSync(store, { recursive: true });
const saved = await saveDeviceSecrets(
  createDpapiSecretStore(),
  path.join(store, "device-secrets.dpapi"),
  created.secrets,
);
if (!saved.ok) {
  process.stderr.write(`${saved.reason}\n`);
  process.exit(1);
}
mkdirSync(path.dirname(tokenFile), { recursive: true });
writeFileSync(tokenFile, `${Buffer.from(created.secrets.serverToken).toString("base64url")}\n`, { flag: "wx" });
process.stderr.write("token_file_is_plaintext\n");
process.stdout.write(`${created.secrets.deviceId}\n`);
