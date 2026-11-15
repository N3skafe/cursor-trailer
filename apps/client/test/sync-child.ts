import { readFileSync } from "node:fs";
import { createHttpSyncClient, syncOnce } from "@noah/client";
import { decodeBase64Url } from "@noah/protocol";

const raw = readFileSync(0, "utf8");
const input = JSON.parse(raw) as {
  directory: string;
  origin: string;
  token: string;
  dataKey: string;
  vaultId: string;
  deviceId: string;
  keyId: string;
};
const token = decodeBase64Url(input.token);
const dataKey = decodeBase64Url(input.dataKey);
if (token === null || dataKey === null) {
  process.stdout.write("response_invalid\n");
  process.exit(1);
}
const secrets = {
  version: 1 as const,
  vaultId: input.vaultId,
  deviceId: input.deviceId,
  keyId: input.keyId,
  dataKey,
  serverToken: token,
  recoveryExported: false,
};
const client = createHttpSyncClient({ origin: input.origin, mode: "test", token, timeoutMs: 8_000 });
if (!client.ok) {
  process.stdout.write(`${client.reason}\n`);
  process.exit(1);
}
const synced = await syncOnce({
  directory: input.directory,
  client: client.client,
  secrets,
  sleep: async () => {},
  maxAttempts: 2,
});
if (!synced.ok) {
  process.stdout.write(`${synced.reason}\n`);
  process.exit(1);
}
process.stdout.write(`${synced.outcome}\n`);
