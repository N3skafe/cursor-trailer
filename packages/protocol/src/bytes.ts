import { z } from "zod";

const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const canonicalUuidSchema = z.string().regex(CANONICAL_UUID);

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function decodeBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const remainder = value.length % 4;
  const padded = remainder === 0 ? value : value + "=".repeat(4 - remainder);
  const base64 = padded.replaceAll("-", "+").replaceAll("_", "/");
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  if (encodeBase64Url(bytes) !== value) return null;
  return bytes;
}

export function base64UrlByteSchema(byteLength: number) {
  return z.string().refine((value) => {
    const decoded = decodeBase64Url(value);
    return decoded !== null && decoded.byteLength === byteLength;
  });
}

export function base64UrlBoundedSchema(minBytes: number, maxBytes: number) {
  return z.string().refine((value) => {
    const decoded = decodeBase64Url(value);
    return decoded !== null && decoded.byteLength >= minBytes && decoded.byteLength <= maxBytes;
  });
}
