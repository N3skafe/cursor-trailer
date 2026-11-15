import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { isRelativeCodePath } from "@noah/protocol";

const FILE_HASH_MAX_BYTES = 256 * 1024;

export interface CodeState {
  git: boolean;
  branch: string | null;
  commit: string | null;
  dirty: boolean | null;
  warning: string | null;
}

export async function readCodeState(projectPath: string, timeoutMs = 2_000): Promise<CodeState> {
  const branch = await runGit(["-C", projectPath, "rev-parse", "--abbrev-ref", "HEAD"], timeoutMs);
  if (!branch.ok) return { git: false, branch: null, commit: null, dirty: null, warning: branch.reason };
  const commit = await runGit(["-C", projectPath, "rev-parse", "HEAD"], timeoutMs);
  const status = await runGit(["-C", projectPath, "status", "--porcelain"], timeoutMs);
  if (!commit.ok || !status.ok) return { git: false, branch: null, commit: null, dirty: null, warning: "git_failed" };
  const revision = commit.stdout.trim();
  if (!/^[0-9a-f]{40}$/.test(revision)) return { git: false, branch: null, commit: null, dirty: null, warning: "git_failed" };
  return {
    git: true,
    branch: branch.stdout.trim(),
    commit: revision,
    dirty: status.stdout.trim().length > 0,
    warning: null,
  };
}

export async function hashSelectedFile(projectPath: string, relativePath: string): Promise<
  | { ok: true; sha256: string; bytes: number }
  | { ok: false; reason: "file_not_selected" | "file_path_rejected" | "file_too_large" | "file_unreadable" }
> {
  if (relativePath.trim().length === 0) return { ok: false, reason: "file_not_selected" };
  if (!isRelativeCodePath(relativePath)) return { ok: false, reason: "file_path_rejected" };
  let root: string;
  let target: string;
  try {
    root = realpathSync(projectPath);
    target = realpathSync(path.resolve(root, relativePath));
  } catch {
    return { ok: false, reason: "file_unreadable" };
  }
  const relative = path.relative(root, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return { ok: false, reason: "file_path_rejected" };
  try {
    const size = statSync(target).size;
    if (size > FILE_HASH_MAX_BYTES) return { ok: false, reason: "file_too_large" };
    const bytes = await readFile(target);
    return { ok: true, sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.byteLength };
  } catch {
    return { ok: false, reason: "file_unreadable" };
  }
}

function runGit(args: readonly string[], timeoutMs: number): Promise<{ ok: true; stdout: string } | { ok: false; reason: "git_unavailable" | "git_timeout" | "git_failed" }> {
  return new Promise((resolve) => {
    const child = spawn("git", [...args], { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    const stdout: Buffer[] = [];
    let settled = false;
    const finish = (result: { ok: true; stdout: string } | { ok: false; reason: "git_unavailable" | "git_timeout" | "git_failed" }): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({ ok: false, reason: "git_timeout" });
    }, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.on("error", () => finish({ ok: false, reason: "git_unavailable" }));
    child.on("exit", (code) => {
      if (code === 0) finish({ ok: true, stdout: Buffer.concat(stdout).toString("utf8") });
      else finish({ ok: false, reason: "git_failed" });
    });
  });
}
