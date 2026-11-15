import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SecretBytesResult, SecretStore } from "./secret-store.js";

const SCRIPT_SHA256 = "5c4b88cd1d6b649c199dad7991dde2447b25318d599f1937673f684aec4d777c";
const KNOWN_ERRORS = new Set([
  "dpapi_mode_invalid",
  "dpapi_assembly_unavailable",
  "dpapi_empty_input",
  "dpapi_failed",
]);

export type DpapiMode = "protect" | "unprotect";

export function fixedDpapiScriptPath(): string {
  return fileURLToPath(new URL("../scripts/dpapi.ps1", import.meta.url));
}

export function windowsPowerShellExe(): string | null {
  const root = process.env.SystemRoot;
  if (root === undefined || root.includes("\0") || root.length === 0) return null;
  return path.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

export function dpapiProcessArguments(scriptPath: string, mode: DpapiMode): readonly string[] {
  return ["-NoProfile", "-NonInteractive", "-File", scriptPath, mode];
}

function pinnedScript(): string | null {
  const scriptPath = path.resolve(fixedDpapiScriptPath());
  let bytes: Buffer;
  try {
    bytes = readFileSync(scriptPath);
  } catch {
    return null;
  }
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash !== SCRIPT_SHA256) return null;
  return scriptPath;
}

function decodeProcessText(buffer: Buffer): string {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString("utf16le");
  }
  return buffer.toString("utf8");
}

function knownFailure(stderr: string): string {
  const line = stderr.trim().split(/\r?\n/).findLast((item) => item.length > 0) ?? "";
  return KNOWN_ERRORS.has(line) ? line : "dpapi_failed";
}

export function runFixedDpapiScript(mode: DpapiMode, payload: Uint8Array): Promise<SecretBytesResult> {
  if (payload.byteLength < 1) return Promise.resolve({ ok: false, reason: "dpapi_empty_input" });
  const executable = windowsPowerShellExe();
  const scriptPath = pinnedScript();
  if (executable === null || scriptPath === null) {
    return Promise.resolve({ ok: false, reason: "dpapi_script_untrusted" });
  }
  return new Promise((resolve) => {
    const child = spawn(executable, [...dpapiProcessArguments(scriptPath, mode)], {
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill();
    }, 15_000);
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ ok: false, reason: "dpapi_spawn_failed" });
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        resolve({ ok: false, reason: knownFailure(decodeProcessText(Buffer.concat(stderr))) });
        return;
      }
      const bytes = Buffer.concat(stdout);
      if (bytes.length < 1) {
        resolve({ ok: false, reason: "dpapi_failed" });
        return;
      }
      resolve({ ok: true, bytes: new Uint8Array(bytes) });
    });
    child.stdin.end(Buffer.from(payload));
  });
}

export function createDpapiSecretStore(): SecretStore {
  return {
    protect(plaintext) {
      return runFixedDpapiScript("protect", plaintext);
    },
    unprotect(protectedBytes) {
      return runFixedDpapiScript("unprotect", protectedBytes);
    },
  };
}
