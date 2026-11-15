export type SyncMode = "production" | "test";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

export function classifySyncOrigin(origin: string, mode: SyncMode):
  | { ok: true; origin: string }
  | { ok: false; reason: "origin_invalid" | "origin_not_https" | "origin_not_loopback" } {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return { ok: false, reason: "origin_invalid" };
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) return { ok: false, reason: "origin_invalid" };
  if (parsed.pathname !== "/" || parsed.search.length > 0 || parsed.hash.length > 0) {
    return { ok: false, reason: "origin_invalid" };
  }
  const canonical = parsed.origin;
  if (parsed.protocol === "https:") return { ok: true, origin: canonical };
  if (mode === "test" && parsed.protocol === "http:" && LOOPBACK.has(parsed.hostname)) {
    return { ok: true, origin: canonical };
  }
  if (parsed.protocol === "http:") return { ok: false, reason: mode === "test" ? "origin_not_loopback" : "origin_not_https" };
  return { ok: false, reason: "origin_invalid" };
}
