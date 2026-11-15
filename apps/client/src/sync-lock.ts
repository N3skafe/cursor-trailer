import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { windowsPowerShellExe } from "./dpapi-store.js";

const SCRIPT_SHA256 = "df4fe4f8064ccb9fdab76ef5f50f7487c3cb6f24f42d798b86d66dd51086de42";

export function fixedSyncLockScriptPath(): string {
  return fileURLToPath(new URL("../scripts/sync-lock.ps1", import.meta.url));
}

function pinnedScript(): string | null {
  const scriptPath = path.resolve(fixedSyncLockScriptPath());
  let bytes: Buffer;
  try {
    bytes = readFileSync(scriptPath);
  } catch {
    return null;
  }
  const hash = createHash("sha256").update(bytes).digest("hex");
  return hash === SCRIPT_SHA256 ? scriptPath : null;
}

function decodeProcessText(buffer: Buffer): string {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString("utf16le");
  }
  if (buffer.includes(0)) return buffer.toString("utf16le");
  return buffer.toString("utf8");
}

export async function acquireSyncLock(): Promise<
  | { ok: true; release: () => Promise<void> }
  | { ok: false; reason: "sync_already_running" | "sync_lock_unavailable" }
> {
  const executable = windowsPowerShellExe();
  const scriptPath = pinnedScript();
  if (executable === null || scriptPath === null) return { ok: false, reason: "sync_lock_unavailable" };
  const child = spawn(executable, ["-NoProfile", "-NonInteractive", "-File", scriptPath], {
    shell: false,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const stdout: Buffer[] = [];
  let settled = false;
  const firstLine = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), 10_000);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout.push(chunk);
      const text = decodeProcessText(Buffer.concat(stdout));
      if (text.includes("\n") || text.includes("acquired") || text.includes("busy") || text.includes("unavailable")) {
        clearTimeout(timer);
        resolve(text.trim());
      }
    });
    child.on("error", () => {
      clearTimeout(timer);
      reject(new Error("spawn"));
    });
    child.on("exit", () => {
      clearTimeout(timer);
      resolve(decodeProcessText(Buffer.concat(stdout)).trim());
    });
  });
  let line: string;
  try {
    line = await firstLine;
  } catch {
    child.kill();
    return { ok: false, reason: "sync_lock_unavailable" };
  }
  if (line.startsWith("busy")) {
    child.kill();
    return { ok: false, reason: "sync_already_running" };
  }
  if (!line.startsWith("acquired")) {
    child.kill();
    return { ok: false, reason: "sync_lock_unavailable" };
  }
  return {
    ok: true,
    release: () => new Promise((resolve) => {
      if (settled) {
        resolve();
        return;
      }
      settled = true;
      child.stdin.end();
      const timer = setTimeout(() => {
        child.kill();
        resolve();
      }, 5_000);
      child.on("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    }),
  };
}
