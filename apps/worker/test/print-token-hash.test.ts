import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { decodeBase64Url, encodeBase64Url } from "@noah/protocol";
import { tokenFromLocalInput, tokenHash } from "@noah/worker";

async function run(input: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const script = fileURLToPath(new URL("../scripts/print-token-hash.mjs", import.meta.url));
  const child = spawn(process.execPath, [script], {
    shell: false,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin.end(input);
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
  const [code] = await once(child, "exit");
  return {
    code,
    stdout: Buffer.concat(out).toString("utf8"),
    stderr: Buffer.concat(err).toString("utf8"),
  };
}

function nonCanonical(encoded: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const last = encoded[encoded.length - 1] ?? "A";
  const flipped = alphabet[(alphabet.indexOf(last) ^ 1) & 63] ?? "B";
  return encoded.slice(0, -1) + flipped;
}

test("print-token-hash hashes decoded token bytes, not the base64url text", async () => {
  const token = new Uint8Array(randomBytes(32));
  const encoded = encodeBase64Url(token);
  const result = await run(`${encoded}\n`);
  assert.equal(result.code, 0);
  const decoded = tokenFromLocalInput(encoded);
  assert.notEqual(decoded, null);
  if (decoded === null) return;
  const expected = await tokenHash(decoded);
  assert.equal(expected, createHash("sha256").update(decoded).digest("hex"));
  assert.equal(result.stdout, `${expected}\n`);
  assert.notEqual(result.stdout.trim(), createHash("sha256").update(encoded, "utf8").digest("hex"));
  assert.equal(result.stderr, "");
  assert.equal(result.stdout.includes(encoded), false);
});

test("print-token-hash rejects invalid, short, and non-canonical tokens without printing them", async () => {
  const encoded = encodeBase64Url(new Uint8Array(randomBytes(32)));
  const damaged = nonCanonical(encoded);
  assert.equal(decodeBase64Url(damaged), null);
  for (const input of ["", encodeBase64Url(new Uint8Array(randomBytes(31))), `${encoded}=`, damaged, "not token"]) {
    const result = await run(input);
    assert.equal(result.code, 1);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "token_invalid\n");
    assert.equal(result.stderr.includes(encoded), false);
    assert.equal(result.stdout.includes(encoded), false);
  }
});
