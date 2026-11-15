import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectHook } from "./hook-collect.js";
import { createDpapiSecretStore } from "./dpapi-store.js";
import { loadDeviceSecrets } from "./device-secrets.js";
import { loadProjectPathMap } from "./path-map.js";
import { defaultVaultDirectory } from "./store-path.js";

function decodeStdin(buffer: Buffer): string {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString("utf8");
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString("utf16le");
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2));
    swapped.swap16();
    return swapped.toString("utf16le");
  }
  return buffer.toString("utf8");
}

function storeDirectory(): string | null {
  if (process.env.NOAH_STORE_DIR !== undefined && process.env.NOAH_STORE_DIR.length > 0) return process.env.NOAH_STORE_DIR;
  const selected = defaultVaultDirectory();
  return selected.ok ? selected.directory : null;
}

export async function runHookEntry(raw: Buffer, directory: string | null): Promise<{
  response: Record<string, unknown>;
  warning: string | null;
}> {
  let payload: unknown;
  try {
    payload = JSON.parse(decodeStdin(raw));
  } catch {
    return { response: { continue: true }, warning: "invalid_json" };
  }
  const record = payload !== null && typeof payload === "object" ? payload as { hook_event_name?: unknown } : {};
  const kind = typeof record.hook_event_name === "string" ? record.hook_event_name : "";
  const fallback = kind === "beforeSubmitPrompt" ? { continue: true } : {};
  if (directory === null) return { response: fallback, warning: "record_failed" };
  const secretStore = createDpapiSecretStore();
  const secrets = await loadDeviceSecrets(secretStore, path.join(directory, "device-secrets.dpapi"));
  const entries = await loadProjectPathMap(secretStore, directory);
  if (!secrets.ok || !entries.ok) return { response: fallback, warning: "record_failed" };
  try {
    return await collectHook({ payload, directory, secrets: secrets.secrets, entries: entries.entries });
  } catch {
    return { response: fallback, warning: "record_failed" };
  }
}

async function main(): Promise<void> {
  const result = await runHookEntry(readFileSync(0), storeDirectory());
  process.stdout.write(`${JSON.stringify(result.response)}\n`);
  if (result.warning !== null) process.stderr.write(`${JSON.stringify({ warning: result.warning })}\n`);
}

const invoked = process.argv[1];
if (invoked !== undefined && path.resolve(invoked) === fileURLToPath(import.meta.url)) {
  main();
}
