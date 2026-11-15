import { canonicalEnvelopeJson, nextServerSeq, type EventEnvelope } from "@noah/protocol";
import type { AppendResult, StoredEvent, VaultStore } from "./store.js";

export class MemoryVaultStore implements VaultStore {
  private readonly events: StoredEvent[] = [];
  private readonly nonces = new Map<string, string>();

  constructor(readonly vaultId: string) {}

  async latestServerSeq(): Promise<number> {
    return this.events.at(-1)?.server_seq ?? 0;
  }

  async append(envelope: EventEnvelope): Promise<AppendResult> {
    if (envelope.vault_id !== this.vaultId) return { ok: false, error: "vault_mismatch" };
    const existing = this.events.find((event) => event.envelope.event_id === envelope.event_id);
    if (existing !== undefined) {
      if (canonicalEnvelopeJson(existing.envelope) !== canonicalEnvelopeJson(envelope)) {
        return { ok: false, error: "event_id_conflict" };
      }
      return { ok: true, server_seq: existing.server_seq, replay: true };
    }
    const nonceKey = `${envelope.key_id}:${envelope.nonce}`;
    if (this.nonces.has(nonceKey)) return { ok: false, error: "nonce_reused" };
    const next = nextServerSeq(await this.latestServerSeq());
    if (!next.ok) return { ok: false, error: "server_seq_exhausted" };
    this.nonces.set(nonceKey, envelope.event_id);
    this.events.push({ server_seq: next.value, envelope });
    return { ok: true, server_seq: next.value, replay: false };
  }

  async listAfter(after: number, limit: number): Promise<StoredEvent[]> {
    return this.events
      .filter((event) => event.server_seq > after)
      .sort((left, right) => left.server_seq - right.server_seq)
      .slice(0, limit);
  }
}
