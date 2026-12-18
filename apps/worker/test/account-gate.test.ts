import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { D1Database } from "@cloudflare/workers-types";
import { encodeBase64Url } from "@noah/protocol";
import {
  ACCOUNT_GATE_LIMITS,
  admitAccountRequest,
  handleWorkerFetch,
  readAccountGateState,
  type AccountGateDecision,
  type AccountGateLimits,
  type AccountGateNamespace,
} from "@noah/worker";
import { unstable_dev } from "wrangler";

const NOW = Date.parse("2026-12-07T03:00:00.000Z");
const LIMITS: AccountGateLimits = { windowMs: 60_000, windowLimit: 2, dailyLimit: 3 };

test("one account gate counts across a window and a UTC day", () => {
  assert.equal(ACCOUNT_GATE_LIMITS.windowLimit, 120);
  assert.equal(ACCOUNT_GATE_LIMITS.dailyLimit, 20_000);
  assert.equal(ACCOUNT_GATE_LIMITS.windowMs, 60_000);
  let state = admitAccountRequest(undefined, NOW, LIMITS);
  assert.equal(state.allow, true);
  state = admitAccountRequest(state.state, NOW + 1, LIMITS);
  assert.equal(state.allow, true);
  const denied = admitAccountRequest(state.state, NOW + 2, LIMITS);
  assert.equal(denied.allow, false);
  assert.equal(denied.state.windowCount, 2);
  assert.equal(denied.retryAfterSeconds >= 1, true);
  const again = admitAccountRequest(denied.state, NOW + 2, LIMITS);
  assert.equal(again.state.windowCount, 2);
  const reset = admitAccountRequest(again.state, NOW + 60_000, LIMITS);
  assert.equal(reset.allow, true);
  assert.equal(reset.state.windowCount, 1);
  const nextDay = admitAccountRequest(
    { windowStartedAt: NOW - 86_400_000, windowCount: 2, utcDay: "2026-12-06", dayCount: 3 },
    NOW,
    LIMITS,
  );
  assert.equal(nextDay.allow, true);
  assert.equal(nextDay.state.utcDay, "2026-12-07");
  assert.equal(nextDay.state.dayCount, 1);
  const daily = admitAccountRequest(
    { windowStartedAt: NOW, windowCount: 0, utcDay: "2026-12-07", dayCount: 3 },
    NOW,
    LIMITS,
  );
  assert.equal(daily.allow, false);
  assert.equal(daily.state.dayCount, 3);
  assert.equal(readAccountGateState({ windowStartedAt: 1.5, windowCount: 0, utcDay: "2026-12-07", dayCount: 0 }), undefined);
});

test("a denied account gate does not touch D1 and a failed gate stops", async () => {
  const denied = gate(() => ({ allow: false, retry_after_seconds: 60 }));
  const db = throwingDb();
  const blocked = await handleWorkerFetch(request(), { DB: db, REQUEST_GATE: denied.namespace });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get("retry-after"), "60");
  assert.equal(await blocked.text(), JSON.stringify({ error: "rate_limited" }));
  assert.equal(denied.calls, 1);
  const broken = gate(() => { throw new Error("gate_down"); });
  const stopped = await handleWorkerFetch(request(), { DB: db, REQUEST_GATE: broken.namespace });
  assert.equal(stopped.status, 503);
  assert.equal(await stopped.text(), JSON.stringify({ error: "store_failed" }));
  const unclear = gate(() => ({ allow: false }) as AccountGateDecision);
  const rejected = await handleWorkerFetch(request(), { DB: db, REQUEST_GATE: unclear.namespace });
  assert.equal(rejected.status, 503);
  const ungated = await handleWorkerFetch(request(), { DB: db });
  assert.equal(ungated.status, 503);
  assert.equal(await ungated.text(), JSON.stringify({ error: "remote_store_not_configured" }));
});

test("the local worker durable object enforces one shared counter", async () => {
  const persistPath = await mkdtemp(path.join(tmpdir(), "noah gate "));
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const worker = await unstable_dev(path.join(root, "apps", "worker", "src", "entry.ts"), {
    config: path.join(root, "apps", "worker", "wrangler.jsonc"),
    persistTo: persistPath,
    local: true,
    logLevel: "error",
    experimental: { disableExperimentalWarning: true },
  });
  try {
    for (let attempt = 1; attempt <= ACCOUNT_GATE_LIMITS.windowLimit; attempt += 1) {
      const response = await worker.fetch("https://vault.local/v1/sync-state", { method: "GET", headers: { authorization: bearer() } });
      const body = await response.text();
      assert.equal(body.includes("Bearer"), false);
      assert.equal(response.status === 401 || response.status === 500, true, `attempt ${attempt} status ${response.status}`);
    }
    const limited = await worker.fetch("https://vault.local/v1/sync-state", { method: "GET", headers: { authorization: bearer() } });
    assert.equal(limited.status, 429);
    assert.equal(Number(limited.headers.get("retry-after")) >= 1, true);
    assert.equal(await limited.text(), JSON.stringify({ error: "rate_limited" }));
    const repeated = await worker.fetch("https://vault.local/v1/sync-state", { method: "GET" });
    assert.equal(repeated.status, 429);
    await repeated.text();
  } finally {
    await worker.stop();
    await rm(persistPath, { recursive: true, force: true });
  }
});

function bearer(): string {
  return `Bearer ${encodeBase64Url(new Uint8Array(randomBytes(32)))}`;
}

function request(): Request {
  return new Request("https://vault.local/v1/sync-state", {
    method: "GET",
    headers: { authorization: "Bearer secret-token-value" },
  });
}

function gate(check: () => AccountGateDecision | Promise<AccountGateDecision>): { namespace: AccountGateNamespace; calls: number } {
  const state = { calls: 0 };
  return {
    get calls() { return state.calls; },
    namespace: {
      getByName() {
        return {
          check() {
            state.calls += 1;
            return Promise.resolve(check());
          },
        };
      },
    },
  };
}

function throwingDb(): D1Database {
  return new Proxy({} as D1Database, {
    get() {
      throw new Error("db_used");
    },
  });
}
