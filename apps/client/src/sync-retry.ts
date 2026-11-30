export const RETRY_DELAY_CAP_MS = 30_000;

export function retryDelayMs(attempt: number, retryAfter: string | null, now: number, random: () => number): number {
  const exponent = Math.min(Math.max(attempt, 0), 8);
  const base = Math.min(RETRY_DELAY_CAP_MS, 200 * (2 ** exponent));
  const jitter = Math.floor(Math.max(0, random()) * Math.min(250, base));
  let delay = Math.min(RETRY_DELAY_CAP_MS, base + jitter);
  const requested = parseRetryAfterMs(retryAfter, now);
  if (requested !== null) delay = Math.min(RETRY_DELAY_CAP_MS, Math.max(delay, requested));
  return delay;
}

export function parseRetryAfterMs(header: string | null, now: number): number | null {
  if (header === null) return null;
  const trimmed = header.trim();
  if (/^(0|[1-9][0-9]*)$/.test(trimmed)) return Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  if (!Number.isFinite(date)) return null;
  return Math.max(0, date - now);
}

export function isTransientStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

export function responseErrorCode(body: unknown): string | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const error = (body as { error?: unknown }).error;
  return typeof error === "string" && /^[a-z0-9_]{1,64}$/.test(error) ? error : null;
}
