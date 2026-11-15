import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { SecretStore } from "@noah/client";

const root = fileURLToPath(new URL("../../../", import.meta.url));

function createMockSecretStore(): SecretStore {
  return {
    async protect(plaintext) {
      const bytes = new Uint8Array(plaintext.byteLength + 1);
      bytes[0] = 0x7e;
      bytes.set(plaintext, 1);
      return { ok: true, bytes };
    },
    async unprotect(protectedBytes) {
      const first = protectedBytes[0];
      if (first !== 0x7e) return { ok: false, reason: "mock_invalid" };
      return { ok: true, bytes: protectedBytes.subarray(1) };
    },
  };
}

test("mock: secret store round-trips only inside the test double", async () => {
  const store = createMockSecretStore();
  const secret = new Uint8Array(randomBytes(32));
  const protectedBytes = await store.protect(secret);
  assert.equal(protectedBytes.ok, true);
  if (!protectedBytes.ok) return;
  const restored = await store.unprotect(protectedBytes.bytes);
  assert.equal(restored.ok, true);
  if (restored.ok) assert.ok(restored.bytes.every((byte, index) => byte === secret[index]));
});

test("mock: production client source does not construct a mock secret store", () => {
  const source = readFileSync(path.join(root, "apps/client/src/index.ts"), "utf8");
  const storeSource = readFileSync(path.join(root, "apps/client/src/dpapi-store.ts"), "utf8");
  assert.equal(source.includes("createMockSecretStore"), false);
  assert.equal(storeSource.includes("mock"), false);
});
