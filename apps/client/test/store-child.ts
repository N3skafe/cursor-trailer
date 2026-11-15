import { readFileSync, writeFileSync } from "node:fs";
import { eventEnvelopeSchema } from "@noah/protocol";
import { openVaultDatabase } from "@noah/client";

const [phase, directory, payloadPath, sentinelPath] = process.argv.slice(2);
if (phase === undefined || directory === undefined || payloadPath === undefined || sentinelPath === undefined) {
  process.exit(2);
}

const payload = JSON.parse(readFileSync(payloadPath, "utf8")) as {
  envelope?: unknown;
  plaintextSha256?: string;
  serverSeq?: number;
};
const envelope = eventEnvelopeSchema.parse(payload.envelope);
const opened = openVaultDatabase(directory);
if (!opened.ok) {
  writeFileSync(`${sentinelPath}.error`, opened.reason);
  process.exit(3);
}

if (phase === "insert") {
  const inserted = opened.database.insertLocalAndOutbox(envelope, payload.plaintextSha256 ?? "opaque");
  opened.database.close();
  process.exit(inserted.ok ? 0 : 1);
}

opened.database.holdForCrash({
  phase: phase as "during_local_insert" | "after_local_commit" | "after_ack" | "during_download",
  envelope,
  plaintextSha256: payload.plaintextSha256 ?? "opaque",
  sentinelPath,
  serverSeq: payload.serverSeq ?? 1,
});
opened.database.close();
