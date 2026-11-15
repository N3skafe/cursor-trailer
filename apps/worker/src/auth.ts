import { decodeBase64Url } from "@noah/protocol";

const TOKEN_BYTES = 32;

export async function tokenHash(token: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", token);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function bearerTokenBytes(header: string | null): Uint8Array | null {
  if (header === null || !header.startsWith("Bearer ")) return null;
  const encoded = header.slice("Bearer ".length);
  if (encoded.length === 0 || encoded.includes(" ")) return null;
  const bytes = decodeBase64Url(encoded);
  if (bytes === null || bytes.byteLength < TOKEN_BYTES) return null;
  return bytes;
}
