const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bgithub_pat_[A-Za-z0-9_]{8,}\b/g,
  /\bghp_[A-Za-z0-9]{8,}\b/g,
  /\bsk-[A-Za-z0-9]{8,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi,
  /\b(?:api[_-]?key|token|password|secret)\s*[:=]\s*\S+/gi,
];

export function maskSecrets(text: string): string {
  let masked = text;
  for (const pattern of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    masked = masked.replace(pattern, "[redacted]");
  }
  return masked;
}

export function normalizeCollectedText(text: string): string {
  return text.normalize("NFC").trim().replace(/\s+/g, " ");
}
