import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  canonicalEnvelopeJson,
  eventEnvelopeSchema,
  type EventEnvelope,
} from "@noah/protocol";
import { classifyStoreDirectory, currentStorePathContext } from "./store-path.js";

export const BUSY_TIMEOUT_MS = 5_000;
export const MAX_STORE_RETRIES = 5;
const DATABASE_FILE = "vault.sqlite";

export type RecordState = "stored" | "pending_key" | "quarantined";
export type DownloadClass = "stored" | "pending_key" | "decryption_failed";

export interface StoredEnvelope {
  envelope: EventEnvelope;
  serverSeq: number | null;
  recordState: RecordState;
  plaintextSha256: string | null;
}

export interface DownloadItem {
  serverSeq: number;
  envelope: EventEnvelope;
}

export interface SyncSnapshot {
  unsent: number;
  quarantined: number;
  pendingKey: number;
  localCursor: number;
  userAction: string | null;
  lastAckEventId: string | null;
  lastAckServerSeq: number | null;
  lastAckAtMs: number | null;
  lastServerCheckAtMs: number | null;
  serverLatestSeq: number | null;
  warningCode: string | null;
}

export type StoreReason =
  | "store_busy"
  | "store_write_failed"
  | "store_integrity_failed"
  | "event_conflict"
  | "nonce_key_reused"
  | "cursor_gap"
  | "restore_blocked_by_quarantine"
  | "outbox_missing"
  | "duplicate_hook"
  | "store_path_in_source_repo"
  | "store_path_in_cloud_sync";

class CodedStoreError extends Error {
  constructor(readonly reason: StoreReason) {
    super(reason);
  }
}

function isBusy(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";
  return message.includes("database is locked") || message.includes("SQLITE_BUSY");
}

function isConstraint(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";
  return message.includes("UNIQUE constraint") || message.includes("PRIMARY KEY");
}

function isReadOnly(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";
  return message.includes("readonly") || message.includes("READONLY");
}

function failureReason(error: unknown): StoreReason {
  if (error instanceof CodedStoreError) return error.reason;
  if (isBusy(error)) return "store_busy";
  if (isConstraint(error)) return "event_conflict";
  if (isReadOnly(error)) return "store_write_failed";
  return "store_write_failed";
}

function envelopeFromRow(row: Record<string, unknown>): EventEnvelope {
  return eventEnvelopeSchema.parse({
    protocol_version: row.protocol_version,
    vault_id: row.vault_id,
    project_id: row.project_id,
    device_id: row.device_id,
    event_id: row.event_id,
    key_id: row.key_id,
    nonce: row.nonce,
    ciphertext: row.ciphertext,
    auth_tag: row.auth_tag,
  });
}

export class VaultDatabase {
  private constructor(
    private readonly db: DatabaseSync,
    readonly databasePath: string,
  ) {}

  static open(directory: string): { ok: true; database: VaultDatabase } | { ok: false; reason: StoreReason } {
    const classified = classifyStoreDirectory(directory, currentStorePathContext());
    if (!classified.ok) return classified;
    try {
      mkdirSync(classified.directory, { recursive: true });
      const databasePath = path.join(classified.directory, DATABASE_FILE);
      let lastError: unknown;
      for (let attempt = 1; attempt <= MAX_STORE_RETRIES; attempt += 1) {
        try {
          const db = new DatabaseSync(databasePath, {
            timeout: BUSY_TIMEOUT_MS,
            readBigInts: false,
            allowExtension: false,
            enableForeignKeyConstraints: true,
            enableDoubleQuotedStringLiterals: false,
            defensive: true,
          });
          db.exec("PRAGMA journal_mode = WAL");
          db.exec("PRAGMA synchronous = FULL");
          db.exec("PRAGMA temp_store = MEMORY");
          db.exec(`
            CREATE TABLE IF NOT EXISTS local_events (
              event_id TEXT PRIMARY KEY,
              vault_id TEXT NOT NULL,
              project_id TEXT NOT NULL,
              device_id TEXT NOT NULL,
              key_id TEXT NOT NULL,
              protocol_version INTEGER NOT NULL,
              nonce TEXT NOT NULL,
              ciphertext TEXT NOT NULL,
              auth_tag TEXT NOT NULL,
              origin TEXT NOT NULL,
              server_seq INTEGER,
              record_state TEXT NOT NULL,
              plaintext_sha256 TEXT,
              UNIQUE (key_id, nonce)
            );
            CREATE TABLE IF NOT EXISTS outbox (
              event_id TEXT PRIMARY KEY REFERENCES local_events(event_id),
              vault_id TEXT NOT NULL,
              attempts INTEGER NOT NULL,
              created_at_ms INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sync_cursors (
              vault_id TEXT PRIMARY KEY,
              server_seq INTEGER NOT NULL,
              updated_at_ms INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS quarantine (
              event_id TEXT PRIMARY KEY REFERENCES local_events(event_id),
              vault_id TEXT NOT NULL,
              key_id TEXT NOT NULL,
              server_seq INTEGER,
              reason TEXT NOT NULL,
              created_at_ms INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS local_status (
              vault_id TEXT PRIMARY KEY,
              restore_state TEXT NOT NULL,
              updated_at_ms INTEGER NOT NULL
            );
          `);
          db.exec(`
            CREATE TABLE IF NOT EXISTS collection_warnings (
              warning_id TEXT PRIMARY KEY,
              vault_id TEXT NOT NULL,
              code TEXT NOT NULL,
              created_at_ms INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS hook_dedup (
              dedup_key TEXT PRIMARY KEY,
              event_id TEXT NOT NULL,
              created_at_ms INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sync_status (
              vault_id TEXT PRIMARY KEY,
              user_action TEXT,
              last_ack_event_id TEXT,
              last_ack_server_seq INTEGER,
              last_ack_at_ms INTEGER,
              last_server_check_at_ms INTEGER,
              server_latest_seq INTEGER,
              warning_code TEXT,
              updated_at_ms INTEGER NOT NULL
            );
          `);
          return { ok: true, database: new VaultDatabase(db, databasePath) };
        } catch (error) {
          lastError = error;
          if (!isBusy(error) || attempt === MAX_STORE_RETRIES) break;
        }
      }
      return { ok: false, reason: failureReason(lastError) };
    } catch (error) {
      return { ok: false, reason: failureReason(error) };
    }
  }

  close(): void {
    this.db.close();
  }

  integrity(): { ok: true } | { ok: false; reason: "store_integrity_failed" } {
    const row = this.db.prepare("PRAGMA integrity_check").get() as { integrity_check?: string } | undefined;
    return row?.integrity_check === "ok" ? { ok: true } : { ok: false, reason: "store_integrity_failed" };
  }

  insertLocalAndOutbox(envelope: EventEnvelope, plaintextSha256: string, dedupKey?: string):
    | { ok: true; reused: boolean; duplicate: boolean }
    | { ok: false; reason: StoreReason } {
    const result = this.write(() => {
      if (dedupKey !== undefined && this.dedupExists(dedupKey)) {
        throw new CodedStoreError("duplicate_hook");
      }
      const existing = this.readRow(envelope.event_id);
      if (existing !== undefined) {
        if (canonicalEnvelopeJson(existing.envelope) !== canonicalEnvelopeJson(envelope)) {
          throw new CodedStoreError("event_conflict");
        }
        if (existing.plaintextSha256 !== null && existing.plaintextSha256 !== plaintextSha256) {
          throw new CodedStoreError("event_conflict");
        }
        return { reused: true, duplicate: false };
      }
      const nonceOwner = this.db.prepare(
        "SELECT event_id FROM local_events WHERE key_id = @key_id AND nonce = @nonce",
      ).get({ key_id: envelope.key_id, nonce: envelope.nonce }) as { event_id?: string } | undefined;
      if (nonceOwner?.event_id !== undefined) throw new CodedStoreError("nonce_key_reused");
      this.insertEvent(envelope, "local", null, "stored", plaintextSha256);
      this.db.prepare(
        "INSERT INTO outbox (event_id, vault_id, attempts, created_at_ms) VALUES (@event_id, @vault_id, 0, @created_at_ms)",
      ).run({ event_id: envelope.event_id, vault_id: envelope.vault_id, created_at_ms: Date.now() });
      this.refreshStatus(envelope.vault_id);
      if (dedupKey !== undefined) {
        this.db.prepare(
          "INSERT INTO hook_dedup (dedup_key, event_id, created_at_ms) VALUES (@dedup_key, @event_id, @created_at_ms)",
        ).run({ dedup_key: dedupKey, event_id: envelope.event_id, created_at_ms: Date.now() });
      }
      return { reused: false, duplicate: false };
    });
    if (!result.ok) {
      if (result.reason === "duplicate_hook" || (result.reason === "event_conflict" && dedupKey !== undefined && this.dedupExists(dedupKey))) {
        return { ok: true, reused: true, duplicate: true };
      }
      if (result.reason !== "event_conflict") return result;
      const winner = this.readRow(envelope.event_id);
      if (winner !== undefined
        && canonicalEnvelopeJson(winner.envelope) === canonicalEnvelopeJson(envelope)
        && (winner.plaintextSha256 === null || winner.plaintextSha256 === plaintextSha256)) {
        return { ok: true, reused: true, duplicate: false };
      }
      return result;
    }
    return { ok: true, reused: result.value.reused, duplicate: result.value.duplicate };
  }

  acknowledge(eventId: string): { ok: true } | { ok: false; reason: StoreReason } {
    const result = this.write(() => {
      const changed = this.db.prepare("DELETE FROM outbox WHERE event_id = @event_id").run({ event_id: eventId });
      if (Number(changed.changes) === 0) throw new CodedStoreError("outbox_missing");
    });
    if (!result.ok) return result;
    return { ok: true };
  }

  listOutbox(vaultId: string): EventEnvelope[] {
    const rows = this.db.prepare(`
      SELECT local_events.*
      FROM outbox
      JOIN local_events ON local_events.event_id = outbox.event_id
      WHERE outbox.vault_id = @vault_id
      ORDER BY outbox.created_at_ms, outbox.event_id
    `).all({ vault_id: vaultId }) as Record<string, unknown>[];
    return rows.map((row) => envelopeFromRow(row));
  }

  cursor(vaultId: string): number {
    const row = this.db.prepare("SELECT server_seq FROM sync_cursors WHERE vault_id = @vault_id").get({
      vault_id: vaultId,
    }) as { server_seq?: number } | undefined;
    return row?.server_seq ?? 0;
  }

  applyDownloadPage(input: {
    vaultId: string;
    items: readonly DownloadItem[];
    classify: (envelope: EventEnvelope) => DownloadClass;
  }): { ok: true; cursor: number } | { ok: false; reason: StoreReason } {
    const result = this.write(() => {
      let expected = this.cursor(input.vaultId);
      for (const item of input.items) {
        if (!Number.isSafeInteger(item.serverSeq) || item.serverSeq <= expected || item.envelope.vault_id !== input.vaultId) {
          throw new CodedStoreError("cursor_gap");
        }
        expected = item.serverSeq;
        const classification = input.classify(item.envelope);
        const state: RecordState = classification === "decryption_failed" ? "quarantined" : classification;
        const existing = this.readRow(item.envelope.event_id);
        if (existing === undefined) {
          this.insertEvent(item.envelope, "remote", item.serverSeq, state, null);
        } else if (canonicalEnvelopeJson(existing.envelope) !== canonicalEnvelopeJson(item.envelope)) {
          throw new CodedStoreError("event_conflict");
        } else {
          this.db.prepare(
            "UPDATE local_events SET server_seq = @server_seq, record_state = @record_state WHERE event_id = @event_id",
          ).run({ server_seq: item.serverSeq, record_state: state, event_id: item.envelope.event_id });
          this.db.prepare("DELETE FROM outbox WHERE event_id = @event_id").run({ event_id: item.envelope.event_id });
        }
        this.db.prepare("DELETE FROM quarantine WHERE event_id = @event_id").run({ event_id: item.envelope.event_id });
        if (classification === "decryption_failed") {
          this.db.prepare(`
            INSERT INTO quarantine (event_id, vault_id, key_id, server_seq, reason, created_at_ms)
            VALUES (@event_id, @vault_id, @key_id, @server_seq, 'decryption_failed', @created_at_ms)
          `).run({
            event_id: item.envelope.event_id,
            vault_id: item.envelope.vault_id,
            key_id: item.envelope.key_id,
            server_seq: item.serverSeq,
            created_at_ms: Date.now(),
          });
        }
      }
      if (input.items.length > 0) {
        this.db.prepare(`
          INSERT INTO sync_cursors (vault_id, server_seq, updated_at_ms)
          VALUES (@vault_id, @server_seq, @updated_at_ms)
          ON CONFLICT(vault_id) DO UPDATE SET server_seq = excluded.server_seq, updated_at_ms = excluded.updated_at_ms
        `).run({ vault_id: input.vaultId, server_seq: expected, updated_at_ms: Date.now() });
      }
      this.refreshStatus(input.vaultId);
      return expected;
    });
    if (!result.ok) return result;
    return { ok: true, cursor: result.value };
  }

  reprocess(vaultId: string, classify: (envelope: EventEnvelope) => DownloadClass):
    | { ok: true; restored: number; pending: number; quarantined: number; cursor: number }
    | { ok: false; reason: StoreReason } {
    const result = this.write(() => {
      const rows = this.db.prepare(`
        SELECT * FROM local_events
        WHERE vault_id = @vault_id AND record_state IN ('pending_key', 'quarantined')
        ORDER BY event_id
      `).all({ vault_id: vaultId }) as Record<string, unknown>[];
      let restored = 0;
      for (const row of rows) {
        const envelope = envelopeFromRow(row);
        const classification = classify(envelope);
        const state: RecordState = classification === "decryption_failed" ? "quarantined" : classification;
        this.db.prepare("UPDATE local_events SET record_state = @record_state WHERE event_id = @event_id").run({
          record_state: state,
          event_id: envelope.event_id,
        });
        this.db.prepare("DELETE FROM quarantine WHERE event_id = @event_id").run({ event_id: envelope.event_id });
        if (classification === "decryption_failed") {
          this.db.prepare(`
            INSERT INTO quarantine (event_id, vault_id, key_id, server_seq, reason, created_at_ms)
            VALUES (@event_id, @vault_id, @key_id, @server_seq, 'decryption_failed', @created_at_ms)
          `).run({
            event_id: envelope.event_id,
            vault_id: envelope.vault_id,
            key_id: envelope.key_id,
            server_seq: typeof row.server_seq === "number" ? row.server_seq : null,
            created_at_ms: Date.now(),
          });
        }
        if (classification === "stored") restored += 1;
      }
      this.refreshStatus(vaultId);
      const pending = this.count(vaultId, "pending_key");
      const quarantined = this.count(vaultId, "quarantined");
      return { restored, pending, quarantined };
    });
    if (!result.ok) return result;
    return { ok: true, ...result.value, cursor: this.cursor(vaultId) };
  }

  markRestoreComplete(vaultId: string): { ok: true } | { ok: false; reason: StoreReason } {
    const result = this.write(() => {
      if (this.count(vaultId, "quarantined") > 0 || this.count(vaultId, "pending_key") > 0) {
        throw new CodedStoreError("restore_blocked_by_quarantine");
      }
      this.db.prepare(`
        INSERT INTO local_status (vault_id, restore_state, updated_at_ms)
        VALUES (@vault_id, 'complete', @updated_at_ms)
        ON CONFLICT(vault_id) DO UPDATE SET restore_state = 'complete', updated_at_ms = excluded.updated_at_ms
      `).run({ vault_id: vaultId, updated_at_ms: Date.now() });
    });
    if (!result.ok) return result;
    return { ok: true };
  }

  restoreState(vaultId: string): string {
    const row = this.db.prepare("SELECT restore_state FROM local_status WHERE vault_id = @vault_id").get({
      vault_id: vaultId,
    }) as { restore_state?: string } | undefined;
    return row?.restore_state ?? "incomplete";
  }

  findEvent(eventId: string): StoredEnvelope | undefined {
    return this.readRow(eventId);
  }

  listEvents(vaultId: string): StoredEnvelope[] {
    const rows = this.db.prepare(
      "SELECT * FROM local_events WHERE vault_id = @vault_id ORDER BY rowid",
    ).all({ vault_id: vaultId }) as Record<string, unknown>[];
    return rows.map((row) => ({
      envelope: envelopeFromRow(row),
      serverSeq: typeof row.server_seq === "number" ? row.server_seq : null,
      recordState: row.record_state as RecordState,
      plaintextSha256: typeof row.plaintext_sha256 === "string" ? row.plaintext_sha256 : null,
    }));
  }

  addWarning(vaultId: string, code: string): { ok: true } | { ok: false; reason: StoreReason } {
    if (!/^[a-z0-9_]{1,64}$/.test(code)) return { ok: false, reason: "store_write_failed" };
    const result = this.write(() => {
      this.db.prepare(
        "INSERT INTO collection_warnings (warning_id, vault_id, code, created_at_ms) VALUES (@warning_id, @vault_id, @code, @created_at_ms)",
      ).run({
        warning_id: `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`,
        vault_id: vaultId,
        code,
        created_at_ms: Date.now(),
      });
    });
    if (!result.ok) return { ok: false, reason: result.reason };
    return { ok: true };
  }

  listWarnings(vaultId: string): string[] {
    const rows = this.db.prepare(
      "SELECT code FROM collection_warnings WHERE vault_id = @vault_id ORDER BY created_at_ms, warning_id",
    ).all({ vault_id: vaultId }) as { code?: string }[];
    return rows.flatMap((row) => typeof row.code === "string" ? [row.code] : []);
  }

  acknowledgeUpload(vaultId: string, eventId: string, serverSeq: number):
    | { ok: true; already: boolean }
    | { ok: false; reason: StoreReason } {
    if (!Number.isSafeInteger(serverSeq) || serverSeq < 1) return { ok: false, reason: "store_write_failed" };
    const result = this.write(() => {
      const existing = this.readRow(eventId);
      if (existing === undefined || existing.envelope.vault_id !== vaultId) throw new CodedStoreError("outbox_missing");
      if (existing.serverSeq !== null && existing.serverSeq !== serverSeq) throw new CodedStoreError("event_conflict");
      this.db.prepare("UPDATE local_events SET server_seq = @server_seq WHERE event_id = @event_id").run({
        server_seq: serverSeq,
        event_id: eventId,
      });
      const changed = this.db.prepare("DELETE FROM outbox WHERE event_id = @event_id").run({ event_id: eventId });
      const now = Date.now();
      this.db.prepare(`
        INSERT INTO sync_status (
          vault_id, user_action, last_ack_event_id, last_ack_server_seq, last_ack_at_ms,
          last_server_check_at_ms, server_latest_seq, warning_code, updated_at_ms
        ) VALUES (@vault_id, NULL, @event_id, @server_seq, @now, NULL, NULL, NULL, @now)
        ON CONFLICT(vault_id) DO UPDATE SET
          user_action = NULL,
          last_ack_event_id = excluded.last_ack_event_id,
          last_ack_server_seq = excluded.last_ack_server_seq,
          last_ack_at_ms = excluded.last_ack_at_ms,
          updated_at_ms = excluded.updated_at_ms
      `).run({ vault_id: vaultId, event_id: eventId, server_seq: serverSeq, now });
      return { already: Number(changed.changes) === 0 };
    });
    if (!result.ok) {
      if (result.reason !== "outbox_missing") return result;
      const existing = this.readRow(eventId);
      if (existing !== undefined && existing.serverSeq === serverSeq) return { ok: true, already: true };
      return result;
    }
    return { ok: true, already: result.value.already };
  }

  noteServerCheck(vaultId: string, serverLatestSeq: number, warningCode: string | null):
    | { ok: true }
    | { ok: false; reason: StoreReason } {
    if (!Number.isSafeInteger(serverLatestSeq) || serverLatestSeq < 0) return { ok: false, reason: "store_write_failed" };
    if (warningCode !== null && !/^[a-z0-9_]{1,64}$/.test(warningCode)) return { ok: false, reason: "store_write_failed" };
    const result = this.write(() => {
      const now = Date.now();
      this.db.prepare(`
        INSERT INTO sync_status (
          vault_id, user_action, last_ack_event_id, last_ack_server_seq, last_ack_at_ms,
          last_server_check_at_ms, server_latest_seq, warning_code, updated_at_ms
        ) VALUES (@vault_id, NULL, NULL, NULL, NULL, @now, @server_latest_seq, @warning_code, @now)
        ON CONFLICT(vault_id) DO UPDATE SET
          last_server_check_at_ms = excluded.last_server_check_at_ms,
          server_latest_seq = excluded.server_latest_seq,
          warning_code = excluded.warning_code,
          updated_at_ms = excluded.updated_at_ms
      `).run({ vault_id: vaultId, now, server_latest_seq: serverLatestSeq, warning_code: warningCode });
    });
    if (!result.ok) return result;
    return { ok: true };
  }

  noteUserAction(vaultId: string, userAction: string | null): { ok: true } | { ok: false; reason: StoreReason } {
    if (userAction !== null && !/^[a-z0-9_]{1,64}$/.test(userAction)) return { ok: false, reason: "store_write_failed" };
    const result = this.write(() => {
      const now = Date.now();
      this.db.prepare(`
        INSERT INTO sync_status (
          vault_id, user_action, last_ack_event_id, last_ack_server_seq, last_ack_at_ms,
          last_server_check_at_ms, server_latest_seq, warning_code, updated_at_ms
        ) VALUES (@vault_id, @user_action, NULL, NULL, NULL, NULL, NULL, NULL, @now)
        ON CONFLICT(vault_id) DO UPDATE SET
          user_action = excluded.user_action,
          updated_at_ms = excluded.updated_at_ms
      `).run({ vault_id: vaultId, user_action: userAction, now });
    });
    if (!result.ok) return result;
    return { ok: true };
  }

  readSyncSnapshot(vaultId: string): SyncSnapshot {
    const row = this.db.prepare("SELECT * FROM sync_status WHERE vault_id = @vault_id").get({
      vault_id: vaultId,
    }) as Record<string, unknown> | undefined;
    return {
      unsent: this.outboxCount(vaultId),
      quarantined: this.count(vaultId, "quarantined"),
      pendingKey: this.count(vaultId, "pending_key"),
      localCursor: this.cursor(vaultId),
      userAction: typeof row?.user_action === "string" ? row.user_action : null,
      lastAckEventId: typeof row?.last_ack_event_id === "string" ? row.last_ack_event_id : null,
      lastAckServerSeq: typeof row?.last_ack_server_seq === "number" ? row.last_ack_server_seq : null,
      lastAckAtMs: typeof row?.last_ack_at_ms === "number" ? row.last_ack_at_ms : null,
      lastServerCheckAtMs: typeof row?.last_server_check_at_ms === "number" ? row.last_server_check_at_ms : null,
      serverLatestSeq: typeof row?.server_latest_seq === "number" ? row.server_latest_seq : null,
      warningCode: typeof row?.warning_code === "string" ? row.warning_code : null,
    };
  }

  importCiphertextBatch(
    vaultId: string,
    items: readonly { envelope: EventEnvelope; serverSeq: number | null }[],
    deviceId: string,
  ):
    | { ok: true; imported: number; reused: number }
    | { ok: false; reason: StoreReason } {
    const result = this.write(() => {
      let imported = 0;
      let reused = 0;
      let cursor = this.cursor(vaultId);
      const seqs: number[] = [];
      for (const item of items) {
        if (item.envelope.vault_id !== vaultId) throw new CodedStoreError("event_conflict");
        const existing = this.readRow(item.envelope.event_id);
        if (existing !== undefined) {
          if (canonicalEnvelopeJson(existing.envelope) !== canonicalEnvelopeJson(item.envelope)) {
            throw new CodedStoreError("event_conflict");
          }
          reused += 1;
          continue;
        }
        this.insertEvent(item.envelope, item.serverSeq === null ? "local" : "remote", item.serverSeq, "stored", null);
        if (item.serverSeq === null && item.envelope.device_id === deviceId) {
          this.db.prepare(
            "INSERT INTO outbox (event_id, vault_id, attempts, created_at_ms) VALUES (@event_id, @vault_id, 0, @created_at_ms)",
          ).run({ event_id: item.envelope.event_id, vault_id: vaultId, created_at_ms: Date.now() });
        } else if (item.serverSeq !== null) {
          seqs.push(item.serverSeq);
        }
        imported += 1;
      }
      seqs.sort((left, right) => left - right);
      for (const seq of seqs) {
        if (seq === cursor + 1) cursor = seq;
      }
      if (cursor !== this.cursor(vaultId)) {
        this.db.prepare(`
          INSERT INTO sync_cursors (vault_id, server_seq, updated_at_ms)
          VALUES (@vault_id, @server_seq, @updated_at_ms)
          ON CONFLICT(vault_id) DO UPDATE SET server_seq = excluded.server_seq, updated_at_ms = excluded.updated_at_ms
        `).run({ vault_id: vaultId, server_seq: cursor, updated_at_ms: Date.now() });
      }
      return { imported, reused };
    });
    if (!result.ok) return result;
    return { ok: true, imported: result.value.imported, reused: result.value.reused };
  }

  outboxCount(vaultId: string): number {
    const row = this.db.prepare("SELECT COUNT(*) AS count FROM outbox WHERE vault_id = @vault_id").get({
      vault_id: vaultId,
    }) as { count?: number } | undefined;
    return row?.count ?? 0;
  }

  // Crash tests hold a transaction open until the process is killed. Production sync does not call this.
  holdForCrash(input: {
    phase: "during_local_insert" | "after_local_commit" | "after_ack" | "during_download";
    envelope: EventEnvelope;
    plaintextSha256: string;
    sentinelPath: string;
    serverSeq: number;
  }): void {
    if (input.phase === "during_local_insert" || input.phase === "during_download") {
      this.db.exec("BEGIN IMMEDIATE");
      if (input.phase === "during_local_insert") {
        this.insertEvent(input.envelope, "local", null, "stored", input.plaintextSha256);
        this.db.prepare(
          "INSERT INTO outbox (event_id, vault_id, attempts, created_at_ms) VALUES (@event_id, @vault_id, 0, @created_at_ms)",
        ).run({ event_id: input.envelope.event_id, vault_id: input.envelope.vault_id, created_at_ms: Date.now() });
      } else {
        this.insertEvent(input.envelope, "remote", input.serverSeq, "stored", null);
        this.db.prepare(`
          INSERT INTO sync_cursors (vault_id, server_seq, updated_at_ms)
          VALUES (@vault_id, @server_seq, @updated_at_ms)
        `).run({ vault_id: input.envelope.vault_id, server_seq: input.serverSeq, updated_at_ms: Date.now() });
      }
      writeFileSync(input.sentinelPath, "holding");
      waitUntilRelease(`${input.sentinelPath}.release`);
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Termination usually happens before rollback.
      }
      return;
    }
    const inserted = this.insertLocalAndOutbox(input.envelope, input.plaintextSha256);
    if (!inserted.ok) {
      writeFileSync(`${input.sentinelPath}.error`, inserted.reason);
      return;
    }
    if (input.phase === "after_ack") {
      const acked = this.acknowledge(input.envelope.event_id);
      if (!acked.ok) {
        writeFileSync(`${input.sentinelPath}.error`, acked.reason);
        return;
      }
    }
    writeFileSync(input.sentinelPath, "committed");
    waitUntilRelease(`${input.sentinelPath}.release`);
  }

  private write<T>(fn: () => T): { ok: true; value: T } | { ok: false; reason: StoreReason } {
    for (let attempt = 1; attempt <= MAX_STORE_RETRIES; attempt += 1) {
      try {
        this.db.exec("BEGIN IMMEDIATE");
      } catch (error) {
        if (isBusy(error) && attempt < MAX_STORE_RETRIES) continue;
        return { ok: false, reason: failureReason(error) };
      }
      try {
        const value = fn();
        this.db.exec("COMMIT");
        return { ok: true, value };
      } catch (error) {
        try {
          this.db.exec("ROLLBACK");
        } catch {
          // The transaction may already be closed.
        }
        if (error instanceof CodedStoreError) return { ok: false, reason: error.reason };
        if (isBusy(error) && attempt < MAX_STORE_RETRIES) continue;
        if (isConstraint(error)) return { ok: false, reason: "event_conflict" };
        return { ok: false, reason: failureReason(error) };
      }
    }
    return { ok: false, reason: "store_busy" };
  }

  private insertEvent(
    envelope: EventEnvelope,
    origin: "local" | "remote",
    serverSeq: number | null,
    state: RecordState,
    plaintextSha256: string | null,
  ): void {
    this.db.prepare(`
      INSERT INTO local_events (
        event_id, vault_id, project_id, device_id, key_id, protocol_version,
        nonce, ciphertext, auth_tag, origin, server_seq, record_state, plaintext_sha256
      ) VALUES (
        @event_id, @vault_id, @project_id, @device_id, @key_id, @protocol_version,
        @nonce, @ciphertext, @auth_tag, @origin, @server_seq, @record_state, @plaintext_sha256
      )
    `).run({
      event_id: envelope.event_id,
      vault_id: envelope.vault_id,
      project_id: envelope.project_id,
      device_id: envelope.device_id,
      key_id: envelope.key_id,
      protocol_version: envelope.protocol_version,
      nonce: envelope.nonce,
      ciphertext: envelope.ciphertext,
      auth_tag: envelope.auth_tag,
      origin,
      server_seq: serverSeq,
      record_state: state,
      plaintext_sha256: plaintextSha256,
    });
  }

  hasDedup(dedupKey: string): EventEnvelope | undefined {
    const row = this.db.prepare("SELECT event_id FROM hook_dedup WHERE dedup_key = @dedup_key").get({
      dedup_key: dedupKey,
    }) as { event_id?: string } | undefined;
    if (row?.event_id === undefined) return undefined;
    return this.readRow(row.event_id)?.envelope;
  }

  private dedupExists(dedupKey: string): boolean {
    const row = this.db.prepare("SELECT event_id FROM hook_dedup WHERE dedup_key = @dedup_key").get({
      dedup_key: dedupKey,
    }) as { event_id?: string } | undefined;
    return row?.event_id !== undefined;
  }

  private readRow(eventId: string): StoredEnvelope | undefined {
    const row = this.db.prepare("SELECT * FROM local_events WHERE event_id = @event_id").get({
      event_id: eventId,
    }) as Record<string, unknown> | undefined;
    if (row === undefined) return undefined;
    return {
      envelope: envelopeFromRow(row),
      serverSeq: typeof row.server_seq === "number" ? row.server_seq : null,
      recordState: row.record_state as RecordState,
      plaintextSha256: typeof row.plaintext_sha256 === "string" ? row.plaintext_sha256 : null,
    };
  }

  private count(vaultId: string, state: RecordState): number {
    const row = this.db.prepare(
      "SELECT COUNT(*) AS count FROM local_events WHERE vault_id = @vault_id AND record_state = @record_state",
    ).get({ vault_id: vaultId, record_state: state }) as { count?: number } | undefined;
    return row?.count ?? 0;
  }

  private refreshStatus(vaultId: string): void {
    const blocked = this.count(vaultId, "quarantined") > 0 || this.count(vaultId, "pending_key") > 0;
    const current = this.restoreState(vaultId);
    const next = blocked ? "incomplete" : current;
    this.db.prepare(`
      INSERT INTO local_status (vault_id, restore_state, updated_at_ms)
      VALUES (@vault_id, @restore_state, @updated_at_ms)
      ON CONFLICT(vault_id) DO UPDATE SET restore_state = excluded.restore_state, updated_at_ms = excluded.updated_at_ms
    `).run({ vault_id: vaultId, restore_state: next, updated_at_ms: Date.now() });
  }
}

export function openVaultDatabase(directory: string): { ok: true; database: VaultDatabase } | { ok: false; reason: StoreReason } {
  return VaultDatabase.open(directory);
}

function waitUntilRelease(releasePath: string): void {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (existsSync(releasePath)) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
}
