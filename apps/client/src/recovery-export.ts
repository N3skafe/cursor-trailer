import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { decodeBase64Url, encodeBase64Url } from "@noah/protocol";
import { RECOVERY_SECRET_BYTES } from "./backup.js";
import type { DeviceSecrets } from "./device-secrets.js";
import { confirmRecoverySecret } from "./recovery-prompt.js";

export const RECOVERY_FILE_WARNING = "recovery_file_is_plaintext_secret";

export function pathsAreSameDestination(left: string, right: string): boolean {
  return path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase();
}

export function recoverySecretFileText(secret: Uint8Array): string {
  return [
    "NOAH RECOVERY SECRET v1",
    "이 파일은 평문 복구 비밀입니다. 읽을 수 있는 사람은 백업의 데이터 키를 복호화할 수 있습니다.",
    "백업 파일과 같은 곳에 두지 마세요.",
    encodeBase64Url(secret),
    "",
  ].join("\n");
}

function decodeRecoverySecret(value: string): Uint8Array | null {
  const decoded = decodeBase64Url(value);
  if (decoded === null || decoded.byteLength !== RECOVERY_SECRET_BYTES) return null;
  return decoded;
}

export function parseRecoverySecretText(text: string):
  { ok: true; secret: Uint8Array } | { ok: false; reason: "recovery_secret_invalid" } {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (normalized.length === 0 || normalized.includes("\0")) return { ok: false, reason: "recovery_secret_invalid" };
  if (!normalized.includes("\n")) {
    const secret = decodeRecoverySecret(normalized);
    if (secret === null) return { ok: false, reason: "recovery_secret_invalid" };
    return { ok: true, secret };
  }
  const lastLine = normalized.slice(normalized.lastIndexOf("\n") + 1);
  const secret = decodeRecoverySecret(lastLine);
  if (secret === null) return { ok: false, reason: "recovery_secret_invalid" };
  if (normalized !== recoverySecretFileText(secret).trim()) return { ok: false, reason: "recovery_secret_invalid" };
  return { ok: true, secret };
}

export async function exportRecoverySecretFile(input: {
  secrets: DeviceSecrets;
  secret: Uint8Array;
  destinationPath: string;
  backupPath: string;
  approved: boolean;
  persist: (secrets: DeviceSecrets) => Promise<{ ok: true } | { ok: false; reason: string }>;
}): Promise<{ ok: true; warning: typeof RECOVERY_FILE_WARNING } | { ok: false; reason: string }> {
  if (!input.approved) return { ok: false, reason: "export_not_approved" };
  if (input.secret.byteLength !== RECOVERY_SECRET_BYTES) return { ok: false, reason: "invalid_recovery_secret" };
  if (pathsAreSameDestination(input.destinationPath, input.backupPath)) {
    return { ok: false, reason: "destination_conflict" };
  }
  if (input.secrets.recoveryExported) return { ok: false, reason: "recovery_already_exported" };
  await mkdir(path.dirname(input.destinationPath), { recursive: true });
  try {
    await writeFile(input.destinationPath, recoverySecretFileText(input.secret), { encoding: "utf8", flag: "wx" });
  } catch {
    return { ok: false, reason: "export_failed" };
  }
  const recorded = await input.persist({ ...input.secrets, recoveryExported: true });
  if (!recorded.ok) {
    await unlink(input.destinationPath).catch(() => undefined);
    return { ok: false, reason: "export_failed" };
  }
  return { ok: true, warning: RECOVERY_FILE_WARNING };
}

export async function exportConfirmedRecoverySecret(input: {
  secrets: DeviceSecrets;
  readHidden: (prompt: string) => Promise<string>;
  destinationPath: string;
  backupPath: string;
  persist: (secrets: DeviceSecrets) => Promise<{ ok: true } | { ok: false; reason: string }>;
}): Promise<{ ok: true; warning: typeof RECOVERY_FILE_WARNING } | { ok: false; reason: string }> {
  const confirmed = await confirmRecoverySecret(input.readHidden);
  if (!confirmed.ok) return confirmed;
  return exportRecoverySecretFile({
    secrets: input.secrets,
    secret: confirmed.secret,
    destinationPath: input.destinationPath,
    backupPath: input.backupPath,
    approved: true,
    persist: input.persist,
  });
}
