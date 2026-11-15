import { createHash, randomBytes } from "node:crypto";
import { AES_GCM, type EventEnvelope } from "@noah/protocol";
import { preparePlaintextEvent } from "@noah/core";
import { sealPlaintextEvent, type SealResult } from "./seal.js";
import { openVaultDatabase, type StoreReason } from "./vault-db.js";

export type CommitResult =
  | { ok: true; envelope: EventEnvelope; reused: boolean; duplicate?: boolean }
  | Exclude<SealResult, { ok: true }>
  | { ok: false; status: "failed"; reason: StoreReason | "local_envelope_invalid" };

function plaintextHash(canonicalJson: string): string {
  return createHash("sha256").update(canonicalJson).digest("hex");
}

export async function commitSealedEvent(input: {
  directory: string;
  event: unknown;
  key: Uint8Array;
  keyId: string;
  nonce?: Uint8Array;
  dedupKey?: string;
}): Promise<CommitResult> {
  const prepared = preparePlaintextEvent(input.event);
  if (!prepared.ok) return prepared;
  const opened = openVaultDatabase(input.directory);
  if (!opened.ok) return { ok: false, status: "failed", reason: opened.reason };
  try {
    const hash = plaintextHash(prepared.canonicalJson);
    if (input.dedupKey !== undefined) {
      const previous = opened.database.hasDedup(input.dedupKey);
      if (previous !== undefined) return { ok: true, envelope: previous, reused: true, duplicate: true };
    }
    const existing = opened.database.findEvent(prepared.event.event_id);
    if (existing !== undefined) {
      if (existing.plaintextSha256 !== null && existing.plaintextSha256 !== hash) {
        return { ok: false, status: "failed", reason: "event_conflict" };
      }
      return { ok: true, envelope: existing.envelope, reused: true };
    }
    const nonce = input.nonce ?? new Uint8Array(randomBytes(AES_GCM.nonceBytes));
    const sealed = sealPlaintextEvent({
      event: prepared.event,
      key: input.key,
      keyId: input.keyId,
      nonce,
    });
    if (!sealed.ok) return sealed;
    const inserted = opened.database.insertLocalAndOutbox(sealed.envelope, hash, input.dedupKey);
    if (!inserted.ok) return { ok: false, status: "failed", reason: inserted.reason };
    if (inserted.duplicate) {
      const previous = input.dedupKey === undefined ? undefined : opened.database.hasDedup(input.dedupKey);
      if (previous !== undefined) return { ok: true, envelope: previous, reused: true, duplicate: true };
    }
    return { ok: true, envelope: sealed.envelope, reused: inserted.reused, duplicate: inserted.duplicate };
  } finally {
    opened.database.close();
  }
}
