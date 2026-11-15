export type SecretBytesResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: string };

export interface SecretStore {
  protect(plaintext: Uint8Array): Promise<SecretBytesResult>;
  unprotect(protectedBytes: Uint8Array): Promise<SecretBytesResult>;
}
