import { canonicalEnvelopeJson, type EventEnvelope } from "@noah/protocol";
import type { D1Database } from "@cloudflare/workers-types";
import type { AppendResult, StoredEvent } from "./store.js";

interface EventRow {
  server_seq: number;
  vault_id: string;
  project_id: string;
  device_id: string;
  event_id: string;
  key_id: string;
  protocol_version: number;
  nonce: string;
  ciphertext: string;
  auth_tag: string;
}

const INSERT_EVENT = `
INSERT INTO events (
  vault_id, project_id, device_id, event_id, key_id, protocol_version,
  nonce, ciphertext, auth_tag
)
SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
WHERE (
  SELECT COUNT(*) FROM events WHERE vault_id = ? AND device_id = ?
) < ?
AND (
  SELECT COALESCE(SUM(LENGTH(ciphertext) + LENGTH(nonce) + LENGTH(auth_tag)), 0) FROM events
) + LENGTH(?) + LENGTH(?) + LENGTH(?) <= ?
`;

function rowEnvelope(row: EventRow): EventEnvelope {
  return {
    protocol_version: 1,
    vault_id: row.vault_id,
    project_id: row.project_id,
    device_id: row.device_id,
    event_id: row.event_id,
    key_id: row.key_id,
    nonce: row.nonce,
    ciphertext: row.ciphertext,
    auth_tag: row.auth_tag,
  };
}

function sameEnvelope(row: EventRow, envelope: EventEnvelope): boolean {
  return row.protocol_version === 1 && canonicalEnvelopeJson(rowEnvelope(row)) === canonicalEnvelopeJson(envelope);
}

function isConstraint(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";
  return message.toLowerCase().includes("constraint");
}

export class D1VaultStore {
  constructor(
    private readonly db: D1Database,
    private readonly quotas: { deviceEvents: number; databaseBytes: number },
  ) {}

  async latestServerSeq(vaultId: string): Promise<number> {
    const row = await this.db.prepare(
      "SELECT COALESCE(MAX(server_seq), 0) AS latest FROM events WHERE vault_id = ?",
    ).bind(vaultId).first<{ latest: number }>();
    const latest = row?.latest ?? 0;
    if (typeof latest !== "number" || !Number.isSafeInteger(latest) || latest < 0) {
      throw new Error("unsafe_server_seq");
    }
    return latest;
  }

  async listAfter(vaultId: string, after: number, limit: number): Promise<StoredEvent[]> {
    const query = await this.db.prepare(
      `SELECT server_seq, vault_id, project_id, device_id, event_id, key_id, protocol_version,
              nonce, ciphertext, auth_tag
       FROM events
       WHERE vault_id = ? AND server_seq > ?
       ORDER BY server_seq ASC
       LIMIT ?`,
    ).bind(vaultId, after, limit).all<EventRow>();
    return (query.results ?? []).map((row) => ({ server_seq: row.server_seq, envelope: rowEnvelope(row) }));
  }

  async append(envelope: EventEnvelope): Promise<AppendResult> {
    try {
      const inserted = await this.db.prepare(INSERT_EVENT).bind(
        envelope.vault_id,
        envelope.project_id,
        envelope.device_id,
        envelope.event_id,
        envelope.key_id,
        envelope.protocol_version,
        envelope.nonce,
        envelope.ciphertext,
        envelope.auth_tag,
        envelope.vault_id,
        envelope.device_id,
        this.quotas.deviceEvents,
        envelope.ciphertext,
        envelope.nonce,
        envelope.auth_tag,
        this.quotas.databaseBytes,
      ).run();
      if (inserted.meta.changes === 1) {
        const stored = await this.findEvent(envelope.vault_id, envelope.event_id);
        if (stored === undefined || !sameEnvelope(stored, envelope) || !Number.isSafeInteger(stored.server_seq)) {
          return { ok: false, error: "store_failed" };
        }
        return { ok: true, server_seq: stored.server_seq, replay: false };
      }
      return await this.explainMiss(envelope);
    } catch (error) {
      if (!isConstraint(error)) return { ok: false, error: "store_failed" };
      return this.explainMiss(envelope);
    }
  }

  private async explainMiss(envelope: EventEnvelope): Promise<AppendResult> {
    const existing = await this.findEvent(envelope.vault_id, envelope.event_id);
    if (existing !== undefined) {
      if (!sameEnvelope(existing, envelope) || !Number.isSafeInteger(existing.server_seq)) {
        return { ok: false, error: "event_id_conflict" };
      }
      return { ok: true, server_seq: existing.server_seq, replay: true };
    }
    const nonceOwner = await this.db.prepare(
      "SELECT event_id FROM events WHERE vault_id = ? AND key_id = ? AND nonce = ?",
    ).bind(envelope.vault_id, envelope.key_id, envelope.nonce).first<{ event_id: string }>();
    if (nonceOwner !== null && nonceOwner.event_id !== envelope.event_id) {
      return { ok: false, error: "nonce_reused" };
    }
    return { ok: false, error: "quota_exceeded" };
  }

  private async findEvent(vaultId: string, eventId: string): Promise<EventRow | undefined> {
    const row = await this.db.prepare(
      `SELECT server_seq, vault_id, project_id, device_id, event_id, key_id, protocol_version,
              nonce, ciphertext, auth_tag
       FROM events WHERE vault_id = ? AND event_id = ?`,
    ).bind(vaultId, eventId).first<EventRow>();
    return row ?? undefined;
  }
}
