import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const probePath = fileURLToPath(new URL("../src/hook-probe.ts", import.meta.url));
const fixtureDir = fileURLToPath(new URL("./fixtures/", import.meta.url));

const MARKERS = [
  "PROMPT_BODY_MARKER",
  "EMAIL_MARKER_person@example.test",
  "PATH_MARKER",
  "RESPONSE_BODY_MARKER",
  "THOUGHT_BODY_MARKER",
  "TRANSCRIPT_BODY_MARKER",
  "TOKEN_MARKER",
  "작업",
  "첨부",
];

type ProbeResult = {
  stdout: string;
  stderr: string;
  code: number | null;
};

function runProbe(input: string | Buffer, env?: NodeJS.ProcessEnv): Promise<ProbeResult> {
  const child = spawn(process.execPath, [probePath], {
    cwd: projectRoot,
    env,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
  child.stdin.end(input);
  return once(child, "exit").then(([code]) => ({
    stdout: Buffer.concat(stdout).toString("utf8"),
    stderr: Buffer.concat(stderr).toString("utf8"),
    code: typeof code === "number" ? code : null,
  }));
}

function assertNoMarkers(text: string, source: string): void {
  for (const marker of MARKERS) {
    if (!source.includes(marker)) continue;
    assert.equal(text.includes(marker), false, `diagnostic or protocol output leaked a fixture marker into ${text.length} characters`);
  }
}

function assertDiagnosticShape(stderr: string, source: string): unknown {
  assertNoMarkers(stderr, source);
  const parsed: unknown = JSON.parse(stderr);
  assert.equal(typeof parsed, "object");
  assert.notEqual(parsed, null);
  return parsed;
}

test("beforeSubmitPrompt allows submission without echoing the prompt", async () => {
  const source = await readFile(path.join(fixtureDir, "before-submit-prompt.json"), "utf8");
  const result = await runProbe(source);
  assert.equal(result.code, 0);
  assert.equal(result.stdout, '{"continue":true}\n');
  const diagnostic = assertDiagnosticShape(result.stderr, source) as {
    hook_event_name: string;
    registered: boolean;
    transcript_opened: boolean;
    fields: Array<{ path: string; type: string; length: number | null }>;
  };
  assert.equal(diagnostic.hook_event_name, "beforeSubmitPrompt");
  assert.equal(diagnostic.registered, true);
  assert.equal(diagnostic.transcript_opened, false);
  const fixture = JSON.parse(source) as { prompt: string; user_email: string; attachments: Array<{ file_path: string }> };
  const prompt = diagnostic.fields.find((field) => field.path === "prompt");
  const email = diagnostic.fields.find((field) => field.path === "user_email");
  const filePath = diagnostic.fields.find((field) => field.path === "attachments[0].file_path");
  assert.equal(prompt?.type, "string");
  assert.equal(prompt?.length, fixture.prompt.length);
  assert.equal(email?.type, "string");
  assert.equal(email?.length, fixture.user_email.length);
  assert.equal(filePath?.type, "string");
  assert.equal(filePath?.length, fixture.attachments[0]?.file_path.length);
  assert.equal(result.stdout.includes("user_message"), false);
});

test("afterAgentResponse returns an empty protocol object", async () => {
  const source = await readFile(path.join(fixtureDir, "after-agent-response.json"), "utf8");
  const result = await runProbe(source);
  assert.equal(result.code, 0);
  assert.equal(result.stdout, "{}\n");
  const diagnostic = assertDiagnosticShape(result.stderr, source) as { hook_event_name: string; registered: boolean };
  assert.equal(diagnostic.hook_event_name, "afterAgentResponse");
  assert.equal(diagnostic.registered, true);
});

test("stop does not emit followup_message", async () => {
  const source = await readFile(path.join(fixtureDir, "stop.json"), "utf8");
  const result = await runProbe(source);
  assert.equal(result.code, 0);
  assert.equal(result.stdout, "{}\n");
  assert.equal(Object.hasOwn(JSON.parse(result.stdout) as object, "followup_message"), false);
  const diagnostic = assertDiagnosticShape(result.stderr, source) as { hook_event_name: string; registered: boolean };
  assert.equal(diagnostic.hook_event_name, "stop");
  assert.equal(diagnostic.registered, true);
});

test("sessionStart is acknowledged without context or env", async () => {
  const source = await readFile(path.join(fixtureDir, "session-start.json"), "utf8");
  const result = await runProbe(source);
  assert.equal(result.code, 0);
  assert.deepEqual(JSON.parse(result.stdout), {});
  const diagnostic = assertDiagnosticShape(result.stderr, source) as { hook_event_name: string; registered: boolean };
  assert.equal(diagnostic.hook_event_name, "sessionStart");
  assert.equal(diagnostic.registered, true);
});

test("afterAgentThought is not a registered probe hook", async () => {
  const source = await readFile(path.join(fixtureDir, "after-agent-thought.json"), "utf8");
  const result = await runProbe(source);
  assert.equal(result.code, 0);
  assert.equal(result.stdout, "{}\n");
  const diagnostic = assertDiagnosticShape(result.stderr, source) as { hook_event_name: string; registered: boolean };
  assert.equal(diagnostic.hook_event_name, "afterAgentThought");
  assert.equal(diagnostic.registered, false);
});

test("invalid input does not echo the payload", async () => {
  const source = await readFile(path.join(fixtureDir, "invalid-input.txt"), "utf8");
  const result = await runProbe(source);
  assert.equal(result.code, 0);
  assert.equal(result.stdout, "{}\n");
  const diagnostic = assertDiagnosticShape(result.stderr, source) as { error?: string; fields: unknown[] };
  assert.equal(diagnostic.error, "invalid_json");
  assert.deepEqual(diagnostic.fields, []);
});

test("a transcript path is not opened", async () => {
  const transcriptPath = path.join(fixtureDir, "transcript-body.txt");
  const payload = {
    hook_event_name: "beforeSubmitPrompt",
    prompt: "PROMPT_BODY_MARKER",
    transcript_path: transcriptPath,
    user_email: "EMAIL_MARKER_person@example.test",
  };
  const source = JSON.stringify(payload);
  const result = await runProbe(source);
  assert.equal(result.stdout, '{"continue":true}\n');
  const diagnostic = assertDiagnosticShape(result.stderr, `${source}\nTRANSCRIPT_BODY_MARKER\ntranscript-body.txt`) as {
    transcript_opened: boolean;
  };
  assert.equal(diagnostic.transcript_opened, false);
  assert.equal(result.stderr.includes("transcript-body.txt"), false);
  assert.equal(result.stdout.includes("transcript-body.txt"), false);
});

test("an unsafe key and its value stay out of the diagnostic", async () => {
  const source = JSON.stringify({
    hook_event_name: "stop",
    status: "completed",
    "token value": "TOKEN_MARKER",
  });
  const result = await runProbe(source);
  assert.equal(result.stdout, "{}\n");
  const diagnostic = assertDiagnosticShape(result.stderr, source) as {
    fields: Array<{ path: string; type: string }>;
  };
  assert.equal(diagnostic.fields.some((field) => field.type === "redacted_key"), true);
  assert.equal(result.stderr.includes("token value"), false);
});

test("NOAH_HOOK_DIAG_FILE receives the redacted diagnostic", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "noah hook "));
  const diagFile = path.join(directory, "진단.json");
  try {
    const source = await readFile(path.join(fixtureDir, "before-submit-prompt.json"), "utf8");
    const result = await runProbe(source, {
      ...process.env,
      NOAH_HOOK_DIAG_FILE: diagFile,
    });
    assert.equal(result.code, 0);
    assert.equal(result.stdout, '{"continue":true}\n');
    assert.equal(result.stderr, "");
    const stored = await readFile(diagFile, "utf8");
    assertDiagnosticShape(stored, source);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
