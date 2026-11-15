import type { EventEnvelope } from "@noah/protocol";

export interface StoredEvent {
  server_seq: number;
  envelope: EventEnvelope;
}

export type AppendResult =
  | { ok: true; server_seq: number; replay: boolean }
  | {
    ok: false;
    error: "vault_mismatch"
      | "device_mismatch"
      | "event_id_conflict"
      | "nonce_reused"
      | "quota_exceeded"
      | "server_seq_exhausted"
      | "store_failed";
  };

/**
 * Asynchronous on purpose. D1 prepared statements return promises.
 * This is not the synchronous node:sqlite DatabaseSync API.
 * server_seq values must stay inside JavaScript safe integers even though
 * D1 can store wider signed 64-bit integers.
 */
export interface VaultStore {
  readonly vaultId: string;
  latestServerSeq(): Promise<number>;
  append(envelope: EventEnvelope): Promise<AppendResult>;
  listAfter(after: number, limit: number): Promise<StoredEvent[]>;
}
