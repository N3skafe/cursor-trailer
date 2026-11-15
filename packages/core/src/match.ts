import type { CheckpointFact, EventEnvelope, PlaintextEvent } from "@noah/protocol";
import { SCHEMA_VERSION } from "@noah/protocol";

export function isMachineObserved(fact: CheckpointFact): boolean {
  return fact.source === "machine_observed";
}

export function plaintextMatchesEnvelope(event: PlaintextEvent, envelope: EventEnvelope): boolean {
  return event.schema_version === SCHEMA_VERSION
    && event.vault_id === envelope.vault_id
    && event.project_id === envelope.project_id
    && event.device_id === envelope.device_id
    && event.event_id === envelope.event_id;
}
