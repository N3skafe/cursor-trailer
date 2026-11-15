import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createDeviceSecrets, createDpapiSecretStore, saveDeviceSecrets } from "@noah/client";

function option(name) {
  const index = process.argv.indexOf(name);
  const value = process.argv[index + 1];
  if (index < 0 || value === undefined || value.startsWith("--")) return undefined;
  return value;
}

const store = option("--store");
const vaultId = option("--vault-id");
const keyId = option("--key-id");
const tokenFile = option("--token-file");
if (store === undefined || vaultId === undefined || keyId === undefined || tokenFile === undefined) {
  process.stderr.write("device_store_invalid\n");
  process.exit(1);
}
const created = createDeviceSecrets({
  vaultId,
  keyId,
  dataKey: new Uint8Array(randomBytes(32)),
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
