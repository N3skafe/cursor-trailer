import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDpapiSecretStore } from "./dpapi-store.js";
import { loadDeviceSecrets } from "./device-secrets.js";
import { recordCheckpoint, type CheckpointInput } from "./checkpoint.js";
import { planHookInstall } from "./hooks-plan.js";
import { linkProject, registerProject, selectTask } from "./project-link.js";
import { loadProjectPathMap } from "./path-map.js";
import { loadSyncSettings, saveSyncSettings } from "./sync-settings.js";
import { createHttpSyncClient } from "./sync-transport.js";
import { publicSyncStatus, syncOnce } from "./sync-engine.js";
import { watchSync } from "./sync-watch.js";
import { acquireSyncLock } from "./sync-lock.js";
import { planSyncAutostart } from "./sync-task.js";
import { planMcpConfig } from "./mcp-plan.js";
import { openVaultDatabase } from "./vault-db.js";
import { exportEventBackup, importEventBackup } from "./event-backup.js";

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

function readOptional(filePath: string): string {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function option(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  const value = index >= 0 ? argv[index + 1] : undefined;
  if (value === undefined || value.startsWith("--")) return undefined;
  return value;
}

export async function runCli(argv: readonly string[]): Promise<CliResult> {
  const [command, action] = argv;
  const storeDirectory = option(argv, "--store");
  if (command === "hooks" && action === "plan") {
    const hooksPath = option(argv, "--hooks");
    const hookCommand = option(argv, "--command");
    if (hooksPath === undefined || hookCommand === undefined) {
      return { exitCode: 1, stdout: "", stderr: "hooks_plan_invalid\n" };
    }
    const text = readOptional(hooksPath);
    let existing: unknown = { version: 1, hooks: {} };
    if (text.length > 0) {
      try {
        existing = JSON.parse(text);
      } catch {
        existing = { version: 1, hooks: {} };
      }
    }
    const plan = planHookInstall(existing, hookCommand);
    const after = readOptional(hooksPath);
    if (text !== after) return { exitCode: 1, stdout: "", stderr: "hooks_file_changed\n" };
    return { exitCode: 0, stdout: `${JSON.stringify(plan)}\n`, stderr: "" };
  }
  if (command === "mcp" && action === "plan") {
    const mcpPath = option(argv, "--mcp");
    const executable = option(argv, "--command");
    const projectId = option(argv, "--project-id");
    if (mcpPath === undefined || executable === undefined || storeDirectory === undefined || projectId === undefined) {
      return { exitCode: 1, stdout: "", stderr: "mcp_plan_invalid\n" };
    }
    let existing: unknown = { mcpServers: {} };
    const before = readOptional(mcpPath);
    if (before.length > 0) {
      try {
        existing = JSON.parse(before);
      } catch {
        existing = { mcpServers: {} };
      }
    }
    const plan = planMcpConfig(existing, {
      type: "stdio",
      command: executable,
      args: [fileURLToPath(new URL("./mcp-server.js", import.meta.url)), "--store", storeDirectory, "--project-id", projectId],
    });
    const after = readOptional(mcpPath);
    if (before !== after) return { exitCode: 1, stdout: "", stderr: "mcp_file_changed\n" };
    return { exitCode: 0, stdout: `${JSON.stringify(plan)}\n`, stderr: "" };
  }
  if (command === "sync" && action === "autostart") {
    if (argv.includes("register") || argv.includes("remove")) {
      return { exitCode: 2, stdout: "", stderr: "approval_required\n" };
    }
    const executable = option(argv, "--executable");
    const cliPath = option(argv, "--cli");
    if (storeDirectory === undefined || executable === undefined || cliPath === undefined) {
      return { exitCode: 1, stdout: "", stderr: "autostart_plan_invalid\n" };
    }
    return { exitCode: 0, stdout: `${JSON.stringify(planSyncAutostart({ executable, cliPath, store: storeDirectory }))}\n`, stderr: "" };
  }
  if (storeDirectory === undefined) return { exitCode: 1, stdout: "", stderr: "store_required\n" };
  const secretStore = createDpapiSecretStore();
  if (command === "sync" && action === "origin") {
    const origin = option(argv, "--origin");
    const mode = option(argv, "--mode");
    if (origin === undefined || (mode !== "production" && mode !== "test")) {
      return { exitCode: 1, stdout: "", stderr: "origin_invalid\n" };
    }
    const saved = await saveSyncSettings(storeDirectory, { origin, mode });
    if (!saved.ok) return { exitCode: 1, stdout: "", stderr: `${saved.reason}\n` };
    return { exitCode: 0, stdout: `${JSON.stringify({ origin, mode })}\n`, stderr: "" };
  }
  if (command === "backup" && (action === "export-events" || action === "import-events")) {
    const target = option(argv, action === "export-events" ? "--dest" : "--source");
    const secrets = await loadDeviceSecrets(secretStore, path.join(storeDirectory, "device-secrets.dpapi"));
    if (target === undefined) return { exitCode: 1, stdout: "", stderr: "backup_path_required\n" };
    if (!secrets.ok) return { exitCode: 1, stdout: "", stderr: "record_failed\n" };
    const result = action === "export-events"
      ? await exportEventBackup({ directory: storeDirectory, vaultId: secrets.secrets.vaultId, destination: target })
      : await importEventBackup({ directory: storeDirectory, vaultId: secrets.secrets.vaultId, source: target });
    if (!result.ok) return { exitCode: 1, stdout: "", stderr: `${result.reason}\n` };
    return { exitCode: 0, stdout: `${JSON.stringify({ eventCount: "eventCount" in result ? result.eventCount : result.imported })}\n`, stderr: "" };
  }
  if (command === "sync" && action === "status") {
    const secrets = await loadDeviceSecrets(secretStore, path.join(storeDirectory, "device-secrets.dpapi"));
    if (!secrets.ok) return { exitCode: 1, stdout: "", stderr: "record_failed\n" };
    const opened = openVaultDatabase(storeDirectory);
    if (!opened.ok) return { exitCode: 1, stdout: "", stderr: `${opened.reason}\n` };
    try {
      return { exitCode: 0, stdout: `${JSON.stringify(publicSyncStatus(opened.database.readSyncSnapshot(secrets.secrets.vaultId)))}\n`, stderr: "" };
    } finally {
      opened.database.close();
    }
  }
  if (command === "sync" && (action === "once" || action === "watch")) {
    const settings = await loadSyncSettings(storeDirectory);
    const secrets = await loadDeviceSecrets(secretStore, path.join(storeDirectory, "device-secrets.dpapi"));
    if (!settings.ok) return { exitCode: 1, stdout: "", stderr: `${settings.reason}\n` };
    if (!secrets.ok) return { exitCode: 1, stdout: "", stderr: "record_failed\n" };
    const client = createHttpSyncClient({
      origin: settings.settings.origin,
      mode: settings.settings.mode,
      token: secrets.secrets.serverToken,
    });
    if (!client.ok) return { exitCode: 1, stdout: "", stderr: `${client.reason}\n` };
    const lock = await acquireSyncLock();
    if (!lock.ok) return { exitCode: 2, stdout: "", stderr: `${lock.reason}\n` };
    try {
      if (action === "watch") {
        const signal = AbortSignal.timeout(24 * 60 * 60 * 1000);
        await watchSync({
          directory: storeDirectory,
          signal,
          pollIntervalMs: 60_000,
          run: async () => {
            await syncOnce({ directory: storeDirectory, client: client.client, secrets: secrets.secrets });
          },
        });
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      const synced = await syncOnce({ directory: storeDirectory, client: client.client, secrets: secrets.secrets });
      if (!synced.ok) return { exitCode: 1, stdout: "", stderr: `${synced.reason}\n` };
      return { exitCode: 0, stdout: `${JSON.stringify(synced.status)}\n`, stderr: "" };
    } finally {
      await lock.release();
    }
  }
  if (command === "project" && action === "register") {
    const projectPath = option(argv, "--path");
    if (projectPath === undefined) return { exitCode: 1, stdout: "", stderr: "path_required\n" };
    const registered = await registerProject({
      store: secretStore,
      directory: storeDirectory,
      projectPath,
      remoteUrl: option(argv, "--remote"),
    });
    if (!registered.ok) return { exitCode: 1, stdout: "", stderr: `${registered.reason}\n` };
    return { exitCode: 0, stdout: `${JSON.stringify({ projectId: registered.projectId, created: registered.created })}\n`, stderr: "" };
  }
  if (command === "project" && action === "link") {
    const projectId = option(argv, "--project-id");
    const projectPath = option(argv, "--path");
    if (projectId === undefined || projectPath === undefined) return { exitCode: 1, stdout: "", stderr: "link_required\n" };
    const linked = await linkProject({ store: secretStore, directory: storeDirectory, projectId, projectPath });
    if (!linked.ok) return { exitCode: 1, stdout: "", stderr: `${linked.reason}\n` };
    return { exitCode: 0, stdout: `${JSON.stringify({ projectId: linked.projectId })}\n`, stderr: "" };
  }
  if (command === "task" && action === "select") {
    const projectId = option(argv, "--project-id");
    if (projectId === undefined) return { exitCode: 1, stdout: "", stderr: "project_required\n" };
    const selected = await selectTask({
      store: secretStore,
      directory: storeDirectory,
      projectId,
      taskId: option(argv, "--task-id"),
    });
    if (!selected.ok) return { exitCode: 1, stdout: "", stderr: `${selected.reason}\n` };
    return { exitCode: 0, stdout: `${JSON.stringify({ taskId: selected.taskId })}\n`, stderr: "" };
  }
  if (command === "checkpoint") {
    const projectId = option(argv, "--project-id");
    const source = option(argv, "--source");
    if (projectId === undefined || (source !== "agent_reported" && source !== "machine_observed")) {
      return { exitCode: 1, stdout: "", stderr: "checkpoint_required\n" };
    }
    const secrets = await loadDeviceSecrets(secretStore, path.join(storeDirectory, "device-secrets.dpapi"));
    const entries = await loadProjectPathMap(secretStore, storeDirectory);
    if (!secrets.ok || !entries.ok) return { exitCode: 1, stdout: "", stderr: "record_failed\n" };
    const entry = entries.entries.find((item) => item.projectId === projectId);
    if (entry === undefined) return { exitCode: 1, stdout: "", stderr: "project_not_registered\n" };
    const checkpoint: CheckpointInput = {
      goal: option(argv, "--goal") ?? "",
      done: option(argv, "--done") ?? "",
      blocked: option(argv, "--blocked") ?? "",
      next: option(argv, "--next") ?? "",
      decision: option(argv, "--decision") ?? "",
      source,
    };
    const recorded = await recordCheckpoint({ directory: storeDirectory, secrets: secrets.secrets, entry, checkpoint });
    if (!recorded.ok) return { exitCode: 1, stdout: "", stderr: `${recorded.reason}\n` };
    return { exitCode: 0, stdout: `${JSON.stringify({ eventId: recorded.eventId })}\n`, stderr: "" };
  }
  return { exitCode: 1, stdout: "", stderr: "unknown_command\n" };
}

const invoked = process.argv[1];
if (invoked !== undefined && path.resolve(invoked) === fileURLToPath(import.meta.url)) {
  const result = await runCli(process.argv.slice(2));
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}
