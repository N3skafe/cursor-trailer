import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { once } from "node:events";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  canonicalizeProjectPath,
  collectHook,
  createDpapiSecretStore,
  linkProject,
  loadProjectPathMap,
  openSealedEvent,
  openVaultDatabase,
  OWNED_HOOK_MARKER,
  planHookInstall,
  recordCheckpoint,
  registerProject,
  resolveCollectionTarget,
  restoreFallback,
  runCli,
  runHookEntry,
  saveDeviceSecrets,
  selectTask,
  type DeviceSecrets,
  type SecretStore,
} from "@noah/client";
import { DEVICE_ID, KEY_ID, VAULT_ID } from "../../../test/support.ts";

function memoryStore(): SecretStore {
  let stored: Uint8Array | null = null;
  return {
    async protect(plaintext) {
      stored = new Uint8Array(plaintext);
      return { ok: true, bytes: stored };
    },
    async unprotect() {
      if (stored === null) return { ok: false, reason: "path_map_missing" };
      return { ok: true, bytes: stored };
    },
  };
}

function secrets(): DeviceSecrets {
  return {
    version: 1,
    vaultId: VAULT_ID,
    deviceId: DEVICE_ID,
    keyId: KEY_ID,
    dataKey: new Uint8Array(randomBytes(32)),
    serverToken: new Uint8Array(randomBytes(32)),
    recoveryExported: false,
  };
}

async function tempDir(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), "noah hook 한글 "));
}

function hookPayload(root: string, extra: Record<string, unknown>): Record<string, unknown> {
  return {
    conversation_id: "conv-one",
    generation_id: "gen-one",
    workspace_roots: [root],
    user_email: "person@example.test",
    model_params: [{ id: "secret", value: "sk-should-not-be-copied" }],
    attachments: [{ type: "file", file_path: "C:\\hidden\\attachment.txt" }],
    ...extra,
  };
}

test("Cursor Windows workspace_roots with leading slash or file URL still opt in", async () => {
  const directory = await tempDir();
  const project = path.join(directory, "cursor trailer");
  mkdirSync(project);
  try {
    const store = memoryStore();
    const registered = await registerProject({ store, directory, projectPath: project });
    assert.equal(registered.ok, true);
    if (!registered.ok) return;
    const mapped = await loadProjectPathMap(store, directory);
    assert.equal(mapped.ok, true);
    if (!mapped.ok) return;
    const drivePath = project.replace(/\\/g, "/");
    const leadingSlash = `/${drivePath}`;
    const asFileUrl = pathToFileURL(project).href;
    const slashCanonical = canonicalizeProjectPath(leadingSlash);
    const fileCanonical = canonicalizeProjectPath(asFileUrl);
    assert.equal(slashCanonical.ok, true);
    assert.equal(fileCanonical.ok, true);
    if (!slashCanonical.ok || !fileCanonical.ok) return;
    assert.equal(slashCanonical.path.toLowerCase(), registered.path.toLowerCase());
    assert.equal(fileCanonical.path.toLowerCase(), registered.path.toLowerCase());
    const slashTarget = resolveCollectionTarget([leadingSlash], mapped.entries);
    const fileTarget = resolveCollectionTarget([asFileUrl], mapped.entries);
    assert.equal(slashTarget.ok, true);
    assert.equal(fileTarget.ok, true);
    const session = await collectHook({
      payload: hookPayload(leadingSlash, { hook_event_name: "sessionStart" }),
      directory,
      secrets: secrets(),
      entries: mapped.entries,
    });
    assert.equal(session.warning, null);
    assert.match(String(session.response.additional_context ?? ""), /opted in and collecting/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("project paths collapse junctions, case, and trailing separators", async () => {
  const directory = await tempDir();
  const project = path.join(directory, "프로젝트 폴더");
  const link = path.join(directory, "link");
  mkdirSync(project);
  symlinkSync(project, link, "junction");
  try {
    const direct = canonicalizeProjectPath(`${project}\\`);
    const viaLink = canonicalizeProjectPath(link.toUpperCase());
    assert.equal(direct.ok, true);
    assert.equal(viaLink.ok, true);
    if (!direct.ok || !viaLink.ok) return;
    assert.equal(direct.path.toLowerCase(), viaLink.path.toLowerCase());
    const store = memoryStore();
    const first = await registerProject({ store, directory, projectPath: `${link}\\`, remoteUrl: "https://user:token@github.com/example/repo.git" });
    const second = await registerProject({ store, directory, projectPath: project, remoteUrl: "https://user:token@github.com/example/repo.git" });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    if (!first.ok || !second.ok) return;
    assert.equal(first.projectId, second.projectId);
    assert.equal(second.created, false);
    const other = path.join(directory, "다른 폴더");
    mkdirSync(other);
    const separate = await registerProject({ store, directory, projectPath: other, remoteUrl: "https://user:token@github.com/example/repo.git" });
    assert.equal(separate.ok, true);
    if (!separate.ok) return;
    assert.notEqual(separate.projectId, first.projectId);
    const linked = await linkProject({ store, directory, projectId: first.projectId, projectPath: link });
    assert.equal(linked.ok, true);
    const mapped = await loadProjectPathMap(store, directory);
    assert.equal(mapped.ok, true);
    if (mapped.ok) {
      assert.equal(mapped.entries.some((entry) => (entry.remoteUrl ?? "").includes("user:token")), false);
      assert.equal(mapped.entries.filter((entry) => entry.remoteUrl === "https://github.com/example/repo.git").length, 2);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("hook fixtures skip unregistered projects, ambiguous roots, secrets, and duplicates", async () => {
  const directory = await tempDir();
  const project = path.join(directory, "작업");
  const other = path.join(directory, "다른");
  mkdirSync(project);
  mkdirSync(other);
  const store = memoryStore();
  const registered = await registerProject({ store, directory, projectPath: project });
  const otherRegistered = await registerProject({ store, directory, projectPath: other });
  assert.equal(registered.ok && otherRegistered.ok, true);
  if (!registered.ok || !otherRegistered.ok) return;
  const selected = await selectTask({ store, directory, projectId: registered.projectId, taskId: "55555555-5555-7555-8555-555555555555" });
  assert.equal(selected.ok, true);
  const loaded = await loadProjectPathMap(store, directory);
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  const device = secrets();
  try {
    const secretPrompt = "비밀번호 password=super-secret-value 그리고 sk-liveSECRETVALUE1234";
    const collected = await collectHook({
      directory,
      secrets: device,
      entries: loaded.entries,
      payload: hookPayload(project, { hook_event_name: "beforeSubmitPrompt", prompt: `한글 요청 ${secretPrompt}` }),
    });
    assert.deepEqual(collected.response, { continue: true });
    const missing = await collectHook({
      directory,
      secrets: device,
      entries: loaded.entries,
      payload: { hook_event_name: "beforeSubmitPrompt", prompt: "필드 없음" },
    });
    assert.deepEqual(missing.response, { continue: true });
    assert.equal(missing.warning, "not_opted_in");
    const ambiguous = await collectHook({
      directory,
      secrets: device,
      entries: loaded.entries,
      payload: hookPayload(project, {
        hook_event_name: "beforeSubmitPrompt",
        prompt: "모호",
        workspace_roots: [project, other],
        generation_id: "gen-ambiguous",
      }),
    });
    assert.equal(ambiguous.warning, "ambiguous_workspace");
    const distinct = await collectHook({
      directory,
      secrets: device,
      entries: loaded.entries,
      payload: hookPayload(project, { hook_event_name: "beforeSubmitPrompt", prompt: "다른 요청", generation_id: "gen-two" }),
    });
    assert.equal(distinct.warning, null);
    const duplicate = await collectHook({
      directory,
      secrets: device,
      entries: loaded.entries,
      payload: hookPayload(project, { hook_event_name: "beforeSubmitPrompt", prompt: "  다른   요청  ", generation_id: "gen-two" }),
    });
    assert.equal(duplicate.warning, "duplicate_skipped");
    const emptyConversation = await collectHook({
      directory,
      secrets: device,
      entries: loaded.entries,
      payload: hookPayload(project, { hook_event_name: "beforeSubmitPrompt", prompt: "빈 대화", conversation_id: "", generation_id: "", workspace_roots: [project] }),
    });
    const emptyOther = await collectHook({
      directory,
      secrets: device,
      entries: loaded.entries,
      payload: hookPayload(project, { hook_event_name: "beforeSubmitPrompt", prompt: "또 다른 빈 대화", conversation_id: " ", generation_id: " ", workspace_roots: [project] }),
    });
    assert.equal(emptyConversation.warning, null);
    assert.equal(emptyOther.warning, null);
    const response = await collectHook({
      directory,
      secrets: device,
      entries: loaded.entries,
      payload: hookPayload(project, { hook_event_name: "afterAgentResponse", text: "최종 응답", generation_id: "gen-response" }),
    });
    assert.deepEqual(response.response, {});
    const stopped = await collectHook({
      directory,
      secrets: device,
      entries: loaded.entries,
      payload: hookPayload(project, { hook_event_name: "stop", status: "completed", transcript_path: path.join(project, "transcript.txt"), generation_id: "gen-stop" }),
    });
    assert.deepEqual(stopped.response, {});
    assert.equal("followup_message" in stopped.response, false);
    const started = await collectHook({
      directory,
      secrets: device,
      entries: loaded.entries,
      payload: hookPayload(project, { hook_event_name: "sessionStart" }),
    });
    assert.equal(typeof started.response.additional_context, "string");
    assert.equal(String(started.response.additional_context).includes("does not mean memory was injected"), true);
    assert.equal(String(started.response.additional_context).includes(project), false);
    const invalid = await collectHook({ directory, secrets: device, entries: loaded.entries, payload: "not-json" });
    assert.deepEqual(invalid.response, {});
    const opened = openVaultDatabase(directory);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    const events = opened.database.listEvents(VAULT_ID);
    const decrypted = events.flatMap((item) => {
      const result = openSealedEvent(item.envelope, device.dataKey);
      return result.ok ? [result.event] : [];
    });
    const prompts = decrypted.filter((event) => event.event_type === "user_prompt" && event.payload.collection.status === "collected");
    const texts = prompts.map((event) => event.event_type === "user_prompt" && event.payload.collection.status === "collected" ? event.payload.collection.text : "");
    assert.equal(texts.some((value) => value.includes("sk-liveSECRETVALUE1234")), false);
    assert.equal(texts.some((value) => value.includes("[redacted]")), true);
    assert.equal(texts.some((value) => value.includes("attachment.txt")), false);
    assert.equal(texts.some((value) => value.includes("person@example.test")), false);
    assert.equal(texts.filter((value) => value.includes("다른 요청")).length, 1);
    const emptyIds = prompts.filter((event) => event.event_type === "user_prompt" && event.payload.collection.status === "collected" && (event.payload.collection.text === "빈 대화" || event.payload.collection.text === "또 다른 빈 대화"));
    assert.equal(emptyIds.length, 2);
    assert.notEqual(emptyIds[0]?.source_conversation_id, emptyIds[1]?.source_conversation_id);
    const files = await readFile(path.join(directory, "vault.sqlite"));
    assert.equal(files.includes(Buffer.from("sk-liveSECRETVALUE1234")), false);
    assert.equal(files.includes(Buffer.from("attachment.txt")), false);
    opened.database.close();
    const fallback = restoreFallback({ directory, secrets: device, projectId: registered.projectId });
    assert.equal(fallback.ok, true);
    if (fallback.ok) assert.equal(fallback.kind, "recent_exchange");
    const projectEntry = loaded.entries.find((entry) => entry.projectId === registered.projectId);
    assert.ok(projectEntry);
    const checkpoint = await recordCheckpoint({
      directory,
      secrets: device,
      entry: { ...projectEntry, currentTaskId: "55555555-5555-7555-8555-555555555555" },
      checkpoint: { goal: "목표", done: "완료", blocked: "막힘", next: "다음", decision: "결정", source: "agent_reported" },
    });
    assert.equal(checkpoint.ok, true);
    const afterCheckpoint = restoreFallback({ directory, secrets: device, projectId: registered.projectId });
    assert.equal(afterCheckpoint.ok, true);
    if (afterCheckpoint.ok) assert.equal(afterCheckpoint.kind, "checkpoint");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("oversized hook input is omitted and still allows the prompt", async () => {
  const directory = await tempDir();
  const project = path.join(directory, "큰 입력");
  mkdirSync(project);
  const store = memoryStore();
  const registered = await registerProject({ store, directory, projectPath: project });
  assert.equal(registered.ok, true);
  if (!registered.ok) return;
  const loaded = await (await import("@noah/client")).loadProjectPathMap(store, directory);
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  const device = secrets();
  try {
    const marker = "OVERSIZED_MARKER_한글";
    const result = await collectHook({
      directory,
      secrets: device,
      entries: loaded.entries,
      payload: hookPayload(project, { hook_event_name: "beforeSubmitPrompt", prompt: marker + "x".repeat(40_000), generation_id: "gen-large" }),
    });
    assert.deepEqual(result.response, { continue: true });
    assert.equal(result.warning, "oversized_omitted");
    const database = await readFile(path.join(directory, "vault.sqlite"));
    assert.equal(database.includes(Buffer.from(marker)), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("hook install planning preserves foreign hooks and does not write the file", async () => {
  const directory = await tempDir();
  const hooksPath = path.join(directory, "hooks.json");
  const original = {
    version: 1,
    hooks: {
      preToolUse: [{ command: "existing-tool.ps1", failClosed: true }],
      beforeSubmitPrompt: [{ command: "old noah-memory-bridge-hook" }],
    },
  };
  writeFileSync(hooksPath, JSON.stringify(original));
  const command = "node hook-entry.js noah-memory-bridge-hook";
  try {
    const plan = planHookInstall(original, command);
    assert.equal(plan.dryRun, true);
    assert.equal(plan.merged.hooks.preToolUse?.[0]?.failClosed, true);
    assert.equal(plan.merged.hooks.beforeSubmitPrompt?.some((item) => item.command === command), true);
    assert.equal(plan.rollback.hooks.beforeSubmitPrompt?.[0]?.command, "old noah-memory-bridge-hook");
    const cli = await runCli(["hooks", "plan", "--hooks", hooksPath, "--command", command]);
    assert.equal(cli.exitCode, 0);
    assert.equal(cli.stdout.includes("hook-entry.js"), true);
    assert.equal(cli.stdout.includes(OWNED_HOOK_MARKER), true);
    assert.equal(cli.stdout.includes(JSON.stringify(process.execPath).slice(1, -1)), true);
    assert.equal(await readFile(hooksPath, "utf8"), JSON.stringify(original));
    assert.equal(cli.stdout.includes("sandbox"), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("PowerShell stdin reaches the hook entry for a Korean prompt", async () => {
  const directory = await tempDir();
  const project = path.join(directory, "표준입력");
  mkdirSync(project);
  const device = secrets();
  const dpapi = createDpapiSecretStore();
  const saved = await saveDeviceSecrets(dpapi, path.join(directory, "device-secrets.dpapi"), device);
  assert.equal(saved.ok, true);
  const registered = await registerProject({ store: dpapi, directory, projectPath: project });
  assert.equal(registered.ok, true);
  const fixture = path.join(directory, "hook.json");
  writeFileSync(fixture, JSON.stringify(hookPayload(project, { hook_event_name: "beforeSubmitPrompt", prompt: "파워셸 한글 프롬프트" })));
  const hookPath = fileURLToPath(new URL("../dist/hook-entry.js", import.meta.url));
  const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  try {
    const child = spawn(powershell, [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "$OutputEncoding = [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false; Get-Content -LiteralPath $env:NOAH_FIXTURE -Raw -Encoding utf8 | & $env:NOAH_NODE $env:NOAH_HOOK",
    ], {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        NOAH_FIXTURE: fixture,
        NOAH_NODE: process.execPath,
        NOAH_HOOK: hookPath,
        NOAH_STORE_DIR: directory,
      },
    });
    const stdout: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    const [code] = await once(child, "exit");
    assert.equal(code, 0);
    const output = Buffer.concat(stdout).toString("utf8");
    assert.equal(output.includes("\"continue\":true"), true);
    const opened = openVaultDatabase(directory);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    const stored = opened.database.listEvents(VAULT_ID).flatMap((item) => {
      const result = openSealedEvent(item.envelope, device.dataKey);
      return result.ok ? [result.event] : [];
    });
    opened.database.close();
    const prompts = stored.filter((event) => event.event_type === "user_prompt" && event.payload.collection.status === "collected");
    assert.equal(prompts.some((event) => event.event_type === "user_prompt" && event.payload.collection.status === "collected" && event.payload.collection.text === "파워셸 한글 프롬프트"), true);
    const direct = await runHookEntry(Buffer.from("{"), directory);
    assert.deepEqual(direct.response, { continue: true });
    const missingFields = await runHookEntry(Buffer.from(JSON.stringify({ hook_event_name: "beforeSubmitPrompt" })), directory);
    assert.deepEqual(missingFields.response, { continue: true });
    assert.equal(missingFields.warning, "not_opted_in");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
