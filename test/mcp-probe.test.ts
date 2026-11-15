import assert from "node:assert/strict";
import { once } from "node:events";
import type { Readable } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const serverPath = fileURLToPath(new URL("../src/mcp-probe-server.ts", import.meta.url));
const SECRET_ARGUMENT = "SECRET_ARGUMENT_MARKER";

function collect(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  stream.on("data", (chunk: Buffer | string) => {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  });
  return once(stream, "end").then(() => Buffer.concat(chunks).toString("utf8"));
}

test("memory_probe answers a fixed non-sensitive call over stdio", { timeout: 20_000 }, async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    cwd: projectRoot,
    stderr: "pipe",
  });
  const stderrStream = transport.stderr;
  assert.notEqual(stderrStream, null);
  const stderrText = collect(stderrStream as Readable);
  const client = new Client({ name: "noah-probe-test", version: "0.1.0" });

  try {
    await client.connect(transport);
    const listed = await client.listTools();
    assert.deepEqual(listed.tools.map((tool) => tool.name), ["memory_probe"]);

    const accepted = await client.callTool({
      name: "memory_probe",
      arguments: { probe: "memory-bridge-spike" },
    });
    assert.notEqual(accepted.isError, true);
    assert.deepEqual(accepted.content, [{ type: "text", text: "memory_probe_ok" }]);
    assert.equal(accepted.structuredContent, undefined);

    const rejected = await client.callTool({
      name: "memory_probe",
      arguments: { probe: SECRET_ARGUMENT },
    });
    assert.equal(rejected.isError, true);
    assert.deepEqual(rejected.content, [{ type: "text", text: "memory_probe_rejected" }]);
    assert.equal(JSON.stringify(rejected).includes(SECRET_ARGUMENT), false);
  } finally {
    await client.close();
  }

  const stderr = await stderrText;
  assert.equal(stderr.includes(SECRET_ARGUMENT), false);
  assert.equal(stderr.includes("memory-bridge-spike"), false);
  assert.equal(stderr.toLowerCase().includes("listening"), false);
});
