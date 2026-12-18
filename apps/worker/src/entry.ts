import { DurableObject } from "cloudflare:workers";
import { ACCOUNT_GATE_LIMITS, admitAccountRequest, readAccountGateState, type AccountGateDecision } from "./account-gate.js";
import { error } from "./http.js";
import { handleWorkerFetch, type WorkerEnv } from "./worker.js";

const STORAGE_KEY = "account";

/**
 * One SQLite Durable Object counts every request for this Worker.
 * Every location uses the same object name, so the counter is shared.
 * A 429 from this gate still uses a Worker request.
 */
export class AccountRequestGate extends DurableObject {
  async check(): Promise<AccountGateDecision> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const decision = admitAccountRequest(readAccountGateState(await this.ctx.storage.get(STORAGE_KEY)), Date.now(), ACCOUNT_GATE_LIMITS);
      if (!decision.allow) return { allow: false, retry_after_seconds: decision.retryAfterSeconds };
      await this.ctx.storage.put(STORAGE_KEY, decision.state);
      return { allow: true };
    });
  }
}

const worker = {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (env.DB === undefined || env.REQUEST_GATE === undefined) return error(503, { error: "remote_store_not_configured" });
    return handleWorkerFetch(request, env);
  },
};

export default worker;
