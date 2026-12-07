import { HTTP_REQUEST_MAX_BYTES } from "@noah/protocol";
import { apiErrorSchema, type ApiError } from "@noah/protocol";

const NO_STORE = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: NO_STORE });
}

export function error(status: number, body: ApiError): Response {
  return json(status, apiErrorSchema.parse(body));
}

export function rateLimited(retryAfterSeconds: number): Response {
  const response = error(429, { error: "rate_limited" });
  const headers = new Headers(response.headers);
  headers.set("retry-after", String(retryAfterSeconds));
  return new Response(response.body, { status: 429, headers });
}

function declaredLength(request: Request): number | null | "invalid" {
  const header = request.headers.get("content-length");
  if (header === null) return null;
  if (!/^(0|[1-9][0-9]*)$/.test(header)) return "invalid";
  const parsed = Number(header);
  if (!Number.isSafeInteger(parsed)) return "invalid";
  return parsed;
}

export async function readLimitedBody(request: Request): Promise<
  | { ok: true; bytes: Uint8Array }
  | { ok: false; response: Response }
> {
  const declared = declaredLength(request);
  if (declared === "invalid" || (declared !== null && declared > HTTP_REQUEST_MAX_BYTES)) {
    return { ok: false, response: error(413, { error: "request_too_large" }) };
  }
  const stream = request.body;
  if (stream === null) return { ok: true, bytes: new Uint8Array() };
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const step = await reader.read();
      if (step.done) break;
      total += step.value.byteLength;
      if (total > HTTP_REQUEST_MAX_BYTES) {
        await reader.cancel();
        return { ok: false, response: error(413, { error: "request_too_large" }) };
      }
      chunks.push(step.value);
    }
  } catch {
    return { ok: false, response: error(400, { error: "invalid_json" }) };
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

export function isJsonContentType(value: string | null): boolean {
  if (value === null) return false;
  const [type, ...params] = value.split(";").map((part) => part.trim().toLowerCase());
  if (type !== "application/json") return false;
  return params.every((param) => param.length === 0 || param === "charset=utf-8");
}
