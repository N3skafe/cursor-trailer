import type { D1Database } from "@cloudflare/workers-types";

export const LOCAL_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS vaults (
    vault_id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS devices (
    device_id TEXT PRIMARY KEY,
    vault_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    revoked_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS events (
    server_seq INTEGER PRIMARY KEY AUTOINCREMENT,
    vault_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    key_id TEXT NOT NULL,
    protocol_version INTEGER NOT NULL,
    nonce TEXT NOT NULL,
    ciphertext TEXT NOT NULL,
    auth_tag TEXT NOT NULL,
    UNIQUE (vault_id, event_id),
    UNIQUE (vault_id, key_id, nonce)
  )`,
  "CREATE INDEX IF NOT EXISTS events_vault_seq ON events (vault_id, server_seq)",
];

export async function applyLocalSchema(db: D1Database): Promise<void> {
  await db.batch(LOCAL_SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));
}
