import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getPlatformProxy } from "wrangler";
import { provisionLocalDevice, tokenFromLocalInput } from "@noah/worker";

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (value === undefined || value.startsWith("--")) return undefined;
  return value;
}

if (process.argv.includes("--remote") || process.argv.includes("--production")) {
  process.stderr.write("remote_provision_refused\n");
  process.exitCode = 1;
} else {
  const vaultId = option("--vault-id");
  const deviceId = option("--device-id");
  const token = tokenFromLocalInput(readFileSync(0, "utf8"));
  if (vaultId === undefined || deviceId === undefined || token === null) {
    process.stderr.write("provision_invalid\n");
    process.exitCode = 1;
  } else {
    const configPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "wrangler.jsonc");
    const proxy = await getPlatformProxy({
      configPath,
      persist: { path: path.join(path.dirname(configPath), ".local-d1") },
      remoteBindings: false,
    });
    try {
      const result = await provisionLocalDevice(proxy.env.DB, { vaultId, deviceId, token });
      if (!result.ok) {
        process.stderr.write(`${result.reason}\n`);
        process.exitCode = 1;
      } else {
        process.stdout.write("provisioned\n");
      }
    } finally {
      await proxy.dispose();
    }
  }
}
