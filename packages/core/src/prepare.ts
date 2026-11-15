import {
  PLAINTEXT_MAX_BYTES,
  canonicalPlaintextJson,
  plaintextEventSchema,
  plaintextUtf8ByteLength,
  publicIssues,
  utf8ByteLength,
  type PlaintextEvent,
  type PublicIssue,
} from "@noah/protocol";

export type PrepareResult =
  | { ok: true; event: PlaintextEvent; canonicalJson: string }
  | { ok: false; status: "omitted"; reason: "plaintext_exceeds_32kib" }
  | { ok: false; status: "failed"; reason: "invalid_plaintext"; issues: PublicIssue[] };

function containsOversizedString(value: unknown): boolean {
  if (typeof value === "string") return utf8ByteLength(value) > PLAINTEXT_MAX_BYTES;
  if (Array.isArray(value)) return value.some((item) => containsOversizedString(item));
  if (value !== null && typeof value === "object") {
    return Object.values(value).some((item) => containsOversizedString(item));
  }
  return false;
}

export function preparePlaintextEvent(input: unknown): PrepareResult {
  if (containsOversizedString(input)) {
    return { ok: false, status: "omitted", reason: "plaintext_exceeds_32kib" };
  }
  const parsed = plaintextEventSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      status: "failed",
      reason: "invalid_plaintext",
      issues: publicIssues(parsed.error).issues,
    };
  }
  if (plaintextUtf8ByteLength(parsed.data) > PLAINTEXT_MAX_BYTES) {
    return { ok: false, status: "omitted", reason: "plaintext_exceeds_32kib" };
  }
  return {
    ok: true,
    event: parsed.data,
    canonicalJson: canonicalPlaintextJson(parsed.data),
  };
}
