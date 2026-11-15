export const VAULT_ID = "00000000-0000-4000-8000-000000000001";
export const PROJECT_ID = "22222222-2222-7222-8222-222222222222";
export const OTHER_PROJECT_ID = "99999999-9999-7999-8999-999999999999";
export const DEVICE_ID = "33333333-3333-7333-8333-333333333333";
export const EVENT_ID = "44444444-4444-7444-8444-444444444444";
export const TASK_ID = "55555555-5555-7555-8555-555555555555";
export const KEY_ID = "66666666-6666-7666-8666-666666666666";
export const CONVERSATION_ID = "77777777-7777-7777-8777-777777777777";
export const GENERATION_ID = "88888888-8888-7888-8888-888888888888";
export const PARENT_ID = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
export const REVISION = "0123456789abcdef0123456789abcdef01234567";

export function userPrompt(text: string, eventId = EVENT_ID, observedAt = "2026-11-15T00:00:00.000Z") {
  return {
    schema_version: 1 as const,
    event_id: eventId,
    vault_id: VAULT_ID,
    project_id: PROJECT_ID,
    task_id: TASK_ID,
    device_id: DEVICE_ID,
    source_conversation_id: CONVERSATION_ID,
    source_generation_id: GENERATION_ID,
    event_type: "user_prompt" as const,
    observed_at: observedAt,
    parent_event_ids: [] as string[],
    payload: {
      collection: {
        status: "collected" as const,
        text,
      },
    },
  };
}
