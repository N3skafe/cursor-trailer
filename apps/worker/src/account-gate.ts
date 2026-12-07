import { error, rateLimited } from "./http.js";

export const ACCOUNT_GATE_NAME = "account";
export const ACCOUNT_GATE_LIMITS = {
  windowMs: 60_000,
  windowLimit: 120,
  dailyLimit: 20_000,
} as const;

export interface AccountGateLimits {
  windowMs: number;
  windowLimit: number;
  dailyLimit: number;
}

export interface AccountGateState {
  windowStartedAt: number;
  windowCount: number;
  utcDay: string;
  dayCount: number;
}

export type AccountGateDecision =
  | { allow: true }
  | { allow: false; retry_after_seconds: number };

export interface AccountGateStub {
  check(): Promise<AccountGateDecision>;
}

export interface AccountGateNamespace {
  getByName(name: string, options?: { locationHint?: "apac" }): AccountGateStub;
}

const DAY_MS = 86_400_000;
const MAX_RETRY_AFTER_SECONDS = 86_400;

export function readAccountGateState(value: unknown): AccountGateState | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const windowStartedAt = record.windowStartedAt;
  const windowCount = record.windowCount;
  const dayCount = record.dayCount;
  const utcDay = record.utcDay;
  if (!safeCount(windowStartedAt) || !safeCount(windowCount) || !safeCount(dayCount)) return undefined;
  if (typeof utcDay !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(utcDay)) return undefined;
  return { windowStartedAt, windowCount, utcDay, dayCount };
}

export function admitAccountRequest(
  state: AccountGateState | undefined,
  now: number,
  limits: AccountGateLimits,
): { allow: boolean; state: AccountGateState; retryAfterSeconds: number } {
  const current = rolled(state, now, limits.windowMs);
  if (current.dayCount >= limits.dailyLimit) {
    return { allow: false, state: current, retryAfterSeconds: secondsUntilNextUtcDay(now) };
  }
  if (current.windowCount >= limits.windowLimit) {
    return { allow: false, state: current, retryAfterSeconds: secondsUntil(current.windowStartedAt + limits.windowMs, now) };
  }
  return {
    allow: true,
    retryAfterSeconds: 0,
    state: {
      windowStartedAt: current.windowStartedAt,
      windowCount: current.windowCount + 1,
      utcDay: current.utcDay,
      dayCount: current.dayCount + 1,
    },
  };
}

export function decisionFromGate(value: unknown): AccountGateDecision | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const record = value as { allow?: unknown; retry_after_seconds?: unknown };
  if (record.allow === true) return { allow: true };
  const retryAfter = record.retry_after_seconds;
  if (record.allow !== false || !safeCount(retryAfter) || retryAfter < 1) return undefined;
  return { allow: false, retry_after_seconds: Math.min(retryAfter, MAX_RETRY_AFTER_SECONDS) };
}

export async function enforceAccountGate(namespace: AccountGateNamespace): Promise<
  | { ok: true }
  | { ok: false; response: Response }
> {
  try {
    const decision = decisionFromGate(await namespace.getByName(ACCOUNT_GATE_NAME, { locationHint: "apac" }).check());
    if (decision === undefined) return { ok: false, response: error(503, { error: "store_failed" }) };
    if (!decision.allow) return { ok: false, response: rateLimited(decision.retry_after_seconds) };
    return { ok: true };
  } catch {
    return { ok: false, response: error(503, { error: "store_failed" }) };
  }
}

function rolled(state: AccountGateState | undefined, now: number, windowMs: number): AccountGateState {
  const day = utcDay(now);
  if (state === undefined) return { windowStartedAt: now, windowCount: 0, utcDay: day, dayCount: 0 };
  const windowReset = now < state.windowStartedAt || now - state.windowStartedAt >= windowMs;
  return {
    windowStartedAt: windowReset ? now : state.windowStartedAt,
    windowCount: windowReset ? 0 : state.windowCount,
    utcDay: day,
    dayCount: state.utcDay === day ? state.dayCount : 0,
  };
}

function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

function secondsUntilNextUtcDay(now: number): number {
  const start = Date.parse(`${utcDay(now)}T00:00:00.000Z`);
  return secondsUntil(start + DAY_MS, now);
}

function secondsUntil(deadline: number, now: number): number {
  return Math.max(1, Math.min(MAX_RETRY_AFTER_SECONDS, Math.ceil((deadline - now) / 1000)));
}

function safeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
