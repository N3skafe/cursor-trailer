/**
 * Counts inside one Worker isolate. This is not a Cloudflare location limit
 * and it is not a global rate limit. Another isolate does not see these numbers.
 */
const failures = new Map<string, { count: number; resetAt: number }>();
let isolateFailures = 0;
let isolateResetAt = 0;

const WINDOW_MS = 60_000;
const ISOLATE_AUTH_FAILURE_LIMIT = 1000;

function bump(key: string, limit: number, now: number): boolean {
  const current = failures.get(key);
  if (current === undefined || now >= current.resetAt) {
    failures.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  current.count += 1;
  return current.count > limit;
}

export function authFailureIsLimited(key: string, perTokenLimit: number, now = Date.now()): boolean {
  if (now >= isolateResetAt) {
    isolateFailures = 0;
    isolateResetAt = now + WINDOW_MS;
  }
  isolateFailures += 1;
  const isolateLimited = isolateFailures > ISOLATE_AUTH_FAILURE_LIMIT;
  const tokenLimited = bump(key, perTokenLimit, now);
  return isolateLimited || tokenLimited;
}

export function resetIsolateLimits(): void {
  failures.clear();
  isolateFailures = 0;
  isolateResetAt = 0;
}
