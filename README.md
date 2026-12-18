# Cursor Memory Bridge (project noah)

An unofficial Windows 11 helper for one person and two PCs. It is not a Cursor product, and it is not a Cursor feature.

Shut one PC down, open the other, and continue from the previous goal, decision, recent prompt and answer, blocker, and next step. The bridge for that handoff is Cursor Hooks, a local stdio MCP server, and a Cloudflare Worker. The Worker stores ciphertext envelopes and assigns `server_seq`. Decryption, summarization, and vector search stay on the client. Git commits, hand-written notes, and zip files are not the record.

Windows 11 · Node.js 24.16.0 · TypeScript 6.0.3 · Cloudflare Workers · D1 · one SQLite Durable Object · npm package `noah-memory-bridge` 0.1.0

[English portfolio](#english) · [한국어 포트폴리오](#포트폴리오) · [Record](#what-this-shows) · [한국어 기록](#한국어)

## Portfolio

### English

This is the piece to review. The problem is a work session that dies with the machine. The constraint is that the server must be unable to read the session. The result is a small encrypted log, checked on two real Windows 11 PCs on 2026-12-12, with the failures and the unfinished checks written down beside the ones that passed.

Cursor Hooks, after an explicit opt-in for that project, seal three things: the prompt, the final answer, and the turn-end status. Agent thoughts, tool output, attachments, and the source tree stay out. The client seals the canonical JSON with Node.js `node:crypto` AES-256-GCM before anything leaves the PC. SQLite holds the envelope, the outbox, and a cursor. The data key and the device bearer token are different secrets. Windows CurrentUser DPAPI holds the key material and the absolute project path. The second PC receives the data key through a recovery file, then creates its own device token. The server stores SHA-256 of that token. DPAPI files are not the thing that gets copied across.

The Worker is Cloudflare Workers plus D1. Every location shares one SQLite Durable Object, `AccountRequestGate`, named `account`: 120 requests in 60 seconds, and 20,000 in a UTC day. The counter is read and stored inside `blockConcurrencyWhile`. Past either cap, or if that counter fails, the Worker answers with an error and does not call D1. `handleWorkerFetch` and the deployed entry do the same when `DB` or `REQUEST_GATE` is missing, with `503` `remote_store_not_configured`. The Workers Rate Limiting binding is unused. That binding counts each location on its own and can admit more traffic than the configured cap. Hooks return before any network call, so a sync stall does not stall the editor. A later `sync once`, or the logon task `NoahMemoryBridgeSync`, drains the outbox. The task argument contains no token.

Recall is a local MCP server whose project is fixed by its process arguments. `memory_recall`, `memory_search`, `memory_checkpoint`, and `memory_status` decrypt in memory. Search is literal text over a bounded recent window. There is no plaintext search index on disk. Results can enter the model input. They are labeled untrusted reference data, and a returned record does not mean the agent understood it.

Checked, and where the record is careful:

- Production Worker and remote D1 are deployed, after an explicit approval. The public host name is kept in local sync settings and out of this file. An unauthenticated sync-state request returned 401.
- A local Worker test allowed 120 requests with distinct auth headers, then rejected the 121st with `429` and `Retry-After`.
- On 2026-12-12, PC B restored the data key (exit 0; the same data key as PC A) and linked the existing project to that PC's path. `project register` was not used, so the second PC did not mint a second project id. PC B was not logged in to Wrangler. There is no public registration API, so the device row was inserted with remote SQL from PC A. The operator reported that insert as successful. The following PC B `sync once` was not 401. It reported nothing unsent, cursor aligned, quarantine 0, pending key 0.
- Restore warned `token_file_is_plaintext`. The plaintext token file was deleted after that sync.
- PC B then uploaded a checkpoint. PC A reported finding that sentence with `memory_search`. The notes taken on PC B do not include a look at PC A's screen. A PC can search a sentence only after its own sync has downloaded it.
- Both PCs have user Hooks and MCP entries, written from the plan commands after approval. This repository has no `.cursor/hooks.json` and no `.cursor/mcp.json`. After a Cursor restart on PC B, a new prompt was stored as local ciphertext and `memory_search` found it.
- Both PCs have the logon task `NoahMemoryBridgeSync`. On PC B it was started once in that session. Eighteen unsent envelopes went to 0, and the cursor matched the server. The trigger is still logon only.
- The full suite on 2026-12-12, after the dependency pins below, built, type-checked, and linted, then reported 96 tests: 95 passed. `one Windows mutex blocks a second sync process` failed because the first process did not print `acquired` within 8 seconds. The logon task was not stopped. An earlier run on the PC where that task was already running had the same failure. PC B's first setup run did not include `npm test`; it did run `npm ci` and `npm run build`.
- An earlier `npm test` on 2026-11-15 exited 0 with 80 tests. Its two-device scenario used two directories and a loopback server on one PC. That run is not the physical handoff above. The scenario list is in `docs/SECURITY-REVIEW.md`.

Still open, on purpose in this write-up:

- Restoring onto a new Windows user account has not been run. DPAPI is bound to the Windows user. Moving the data key to a second PC of the same person has been run. The remaining procedure is `docs/RECOVERY.md`. Severity in the review: high.
- The watch process ends after about 24 hours. Sleep does not start it again. Until the next logon, new events stay on that PC.
- The manual case "save only on PC A, shut it down, and see both the absence and the limitation text on PC B" is unchecked.
- Hook-failure behavior in the editor, and the MCP failure text in chat, were not observed. The success path on PC B was.
- A server that drops an event is not fully detected. Another PC's not-yet-uploaded local events are `not_observable`.
- There is no delete API (`DELETE` is 405). A device stops accepting new events at 1,000, with `quota_exceeded`. Retry does not clear it. Download continues, and the outbox row stays.
- The server reads the whole vault. `project_id` is a random id, not an authorization boundary. Project separation is the MCP process argument.
- Same-user malware and a compromised PC are outside the defense. JavaScript memory is not guaranteed to be wiped. There is no automatic key rotation.
- On 2026-11-15, `npm audit` exited 1 with 7 moderate findings in `minimatch` through `typescript-eslint`. The suggested downgrade was not applied. On 2026-12-12, before the pins, `npm ci` reported 7 moderate, 3 high, and 1 critical. After pinning `cross-spawn` 7.1.2, `wrangler` 4.173.1 with `ws` 8.23.1 and `workerd` 1.20261208.1, `typescript-eslint` 8.75.0, and `minimatch` 11.0.12, `npm audit` reported 0 vulnerabilities. Sealing, DPAPI, and D1 do not import those packages. The MCP client SDK used by tests depends on `cross-spawn`.
- The committed `apps/worker/wrangler.jsonc` production `database_id` is the local placeholder `00000000-0000-4000-8000-000000000001`. The remote id is only in gitignored `apps/worker/wrangler.production.local.jsonc`. Ancestor commits still contain an operational host name and vault, key, device, project, D1, and Worker version identifiers. History was not rewritten, and this file does not repeat those values.
- `node:sqlite` is still a release candidate. The local database uses it.

Public signup, a web dashboard, WebSocket, R2, and an external summary model are outside this version.

### 포트폴리오

검토는 여기서 시작하면 된다. 문제는 PC를 끄면 작업 세션이 같이 끝나는 것이다. 제약은 서버가 그 세션을 읽을 수 없어야 한다는 것이다. 결과는 작은 암호문 기록이다. 2026-12-12에 Windows 11 PC 두 대에서 확인했고, 통과한 항목 옆에 실패와 아직 하지 않은 확인을 같이 적었다.

프로젝트 opt-in 이후 Cursor Hook은 프롬프트, 최종 응답, 턴 종료 상태만 봉인한다. Agent thought, tool 출력, 첨부, 소스 트리는 수집하지 않는다. 클라이언트는 Node.js `node:crypto`의 AES-256-GCM으로 canonical JSON을 봉인한 뒤에 내보낸다. SQLite에는 envelope, outbox, 커서가 있다. 데이터 키와 기기 Bearer 토큰은 서로 다른 비밀이다. 키 재료와 프로젝트 절대경로는 Windows CurrentUser DPAPI에 둔다. 둘째 PC는 복구 파일로 데이터 키를 받고, 자기 기기 토큰을 새로 만든다. 서버에는 그 토큰의 SHA-256만 있다. DPAPI 파일을 PC 사이로 복사하지 않는다.

서버는 Cloudflare Workers와 D1이다. 모든 위치가 SQLite Durable Object `AccountRequestGate` 하나, 이름 `account`를 같이 쓴다. 한도는 60초에 120요청, UTC 하루 20,000요청이다. 카운터는 `blockConcurrencyWhile` 안에서 읽고 저장한다. 한도를 넘기거나 그 조회가 실패하면 Worker는 오류를 반환하고 D1을 호출하지 않는다. `handleWorkerFetch`와 배포 진입점은 `DB` 또는 `REQUEST_GATE`가 없으면 `503` `remote_store_not_configured`를 반환하고 D1을 호출하지 않는다. Workers Rate Limiting 바인딩은 쓰지 않았다. 그 바인딩은 위치마다 따로 세며, 설정한 한도보다 많은 요청을 통과시킬 수 있다. Hook은 네트워크 호출 전에 반환하므로, 동기화가 멈춰도 편집기가 그 호출을 기다리지 않는다. 이후 `sync once` 또는 로그온 작업 `NoahMemoryBridgeSync`가 outbox를 비운다. 작업 인자에는 토큰이 없다.

조회는 프로세스 인자로 프로젝트가 고정된 로컬 MCP다. `memory_recall`, `memory_search`, `memory_checkpoint`, `memory_status`는 메모리 안에서 복호화한다. 검색은 최근 범위의 리터럴 텍스트다. 디스크에 평문 검색 인덱스는 없다. 결과는 모델 입력에 들어갈 수 있다. 신뢰되지 않은 참고 데이터로 표시하며, 반환되었다는 사실이 에이전트의 이해를 뜻하지 않는다.

확인한 것과, 기록을 좁혀 둔 곳:

- production Worker와 원격 D1은 명시적 승인 뒤에 배포되어 있다. 공개 호스트 이름은 로컬 sync 설정에만 있고 이 파일에는 없다. 인증 없는 sync-state 요청은 401이었다.
- 로컬 Worker 테스트는 서로 다른 인증 헤더 120회를 통과시킨 뒤 121회째를 `429`와 `Retry-After`로 거부했다.
- 2026-12-12에 PC B는 데이터 키를 복원했고(종료 코드 0, 데이터 키는 PC A와 같음) 기존 프로젝트를 그 PC 경로에 연결했다. `project register`는 하지 않아서 프로젝트 id를 새로 만들지 않았다. PC B의 Wrangler는 로그인되어 있지 않았다. 공개 등록 API가 없으므로 기기 행은 PC A에서 원격 SQL로 넣었다. 운영자는 그 삽입이 성공했다고 알렸다. 이어진 PC B `sync once`는 401이 아니었다. 미전송 0, 커서 일치, 격리 0, pending key 0이었다.
- 복원은 `token_file_is_plaintext`를 알렸다. 평문 토큰 파일은 그 동기화 뒤에 지웠다.
- 이어서 PC B가 checkpoint를 올렸다. PC A는 그 문장을 `memory_search`로 찾았다고 알렸다. PC B에서 남긴 기록에는 PC A 화면을 직접 본 내용이 없다. 한 PC는 자기 sync가 그 문장을 내려받은 뒤에만 검색할 수 있다.
- 두 PC 모두 사용자 Hook과 MCP가 있다. 계획 명령을 승인한 뒤에 썼다. 이 저장소에는 `.cursor/hooks.json`과 `.cursor/mcp.json`이 없다. PC B에서 Cursor를 다시 시작한 뒤 새 프롬프트가 로컬 암호문으로 남았고, `memory_search`가 그 프롬프트를 찾았다.
- 두 PC 모두 로그온 작업 `NoahMemoryBridgeSync`가 있다. PC B에서는 그 세션에서 한 번 시작했다. 미전송 18건이 0이 되었고 커서는 서버와 맞았다. 트리거는 여전히 로그온 한 번이다.
- 의존성 고정 뒤 2026-12-12 `npm test`는 빌드, 타입 검사, lint를 통과한 다음 테스트 96개 중 95개를 통과시켰다. `one Windows mutex blocks a second sync process`는 첫 프로세스가 8초 안에 `acquired`를 출력하지 않아 실패했다. 로그온 작업은 멈추지 않았다. 그 작업이 이미 실행 중이던 PC의 앞선 스위트도 같은 테스트가 실패했다. PC B의 첫 설치 실행에는 `npm test`가 없었고, `npm ci`와 `npm run build`는 있었다.
- 2026-11-15의 앞선 `npm test`는 종료 코드 0, 테스트 80개였다. 그때의 두 기기 시나리오는 한 PC의 디렉터리 두 개와 loopback 서버다. 그 실행이 위의 물리 왕복은 아니다. 시나리오 목록은 `docs/SECURITY-REVIEW.md`에 있다.

아직 열린 항목은 이 글에 일부러 남긴다.

- 새 Windows 사용자 계정으로의 복원은 실행하지 않았다. DPAPI는 그 Windows 사용자에 묶인다. 같은 사람의 둘째 PC로 데이터 키를 옮기는 절차는 실행했다. 남은 절차는 `docs/RECOVERY.md`다. 검토의 심각도는 높다.
- watch 프로세스는 약 24시간 뒤에 끝난다. 절전 해제는 그 작업을 다시 시작하지 않는다. 다음 로그온 전까지 새 이벤트는 그 PC에 남는다.
- "PC A에만 저장하고 끈 뒤, PC B에서 없음과 한계 문구를 같이 본다"는 수동 확인은 하지 않았다.
- 편집기에서 Hook이 실패할 때의 동작과, 채팅에 나오는 MCP 실패 문구는 보지 못했다. PC B의 성공 경로는 보았다.
- 서버가 이벤트를 빼먹는 것을 완전히 탐지하지 못한다. 다른 PC가 아직 올리지 않은 로컬 이벤트는 `not_observable`이다.
- 삭제 API는 없다. `DELETE`는 405다. 기기당 이벤트 1,000개에서 `quota_exceeded`로 새 업로드가 멈춘다. 재시도로 풀리지 않는다. 다운로드는 계속하고 outbox 행은 남는다.
- 서버의 읽기 범위는 vault 전체다. `project_id`는 무작위 식별자이며 권한 경계가 아니다. 프로젝트 분리는 MCP 프로세스 인자에서 한다.
- 같은 사용자 권한의 악성 프로세스와 감염된 PC는 방어 범위가 아니다. JavaScript 메모리의 비밀이 완전히 지워진다고 보장하지 않는다. 자동 키 교체는 없다.
- 2026-11-15 `npm audit`는 종료 코드 1, moderate 7건이었다. `typescript-eslint`가 가져온 `minimatch`였고, 제안된 다운그레이드는 적용하지 않았다. 2026-12-12 고정 전 `npm ci`는 moderate 7, high 3, critical 1을 보고했다. `cross-spawn` 7.1.2, `wrangler` 4.173.1(`ws` 8.23.1, `workerd` 1.20261208.1), `typescript-eslint` 8.75.0, `minimatch` 11.0.12로 고정한 뒤 `npm audit`는 취약점 0건이었다. 봉인, DPAPI, D1은 그 패키지를 import하지 않는다. 테스트가 쓰는 MCP 클라이언트 SDK는 `cross-spawn`에 의존한다.
- 커밋되는 `apps/worker/wrangler.jsonc`의 production `database_id`는 로컬 placeholder `00000000-0000-4000-8000-000000000001`이다. 원격 id는 gitignore된 `apps/worker/wrangler.production.local.jsonc`에만 있다. 조상 커밋에는 운영 호스트 이름과 vault, key, device, project, D1, Worker 버전 식별자가 남아 있다. 이력은 재작성하지 않았고, 이 파일은 그 값을 반복하지 않는다.
- `node:sqlite`는 아직 릴리스 후보다. 로컬 데이터베이스가 이 API를 쓴다.

공개 회원가입, 웹 대시보드, WebSocket, R2, 외부 요약 모델은 이 버전의 범위 밖이다.

## What this shows

- Two Windows 11 PCs share one vault of ciphertext. Order comes from `server_seq`, not from either device clock.
- The client seals with AES-256-GCM. Associated data is the envelope id and `schema_version`. Plaintext whose identifiers disagree with the envelope is not a successful open.
- Canonical UTF-8 JSON over 32 KiB is omitted, not truncated. The warning code is `oversized_omitted`.
- The default directory is `%LOCALAPPDATA%\CursorMemoryBridge`. The database is not created inside this repository or inside a cloud-sync folder such as OneDrive, Dropbox, iCloud, or Google Drive.
- SQLite uses WAL, `synchronous=FULL`, and an in-memory temp store. The event and its outbox row commit together. The outbox row stays until the server ACK. A download page and the cursor commit together.
- A bad authentication tag is quarantined. An unknown `key_id` stays `pending_key`. The cursor may move, and those rows remain eligible for another attempt. Restore is not marked complete while either set is non-empty.
- `aligned_with_last_check` means the local cursor matches the server view from that sync. It does not mean the other PC has uploaded everything it still holds locally.
- Failed authentication has a separate in-isolate counter. The per-token limit is 8 failures in 60 seconds, and the next failure in that window is limited. The isolate limit is 1,000, counted the same way. Other isolates do not share those numbers. That counter is not the account cap. An environment override can change the per-token limit. The isolate cap is fixed in code.
- Upload quota on the D1 primary is 1,000 events per device, and 32 MiB for the sum of ciphertext, nonce, and tag lengths in that database. The request body stream stops at 64 KiB. The Worker does not `fetch` an external URL. Error bodies carry an error code, not SQL, a stack, or the request body.
- The npm package is `private` and is not published to the npm registry. Install from a clone.

## Intent and delivery

| Intent | What the code does | Tradeoff |
| --- | --- | --- |
| Continue after the other PC is off | Hooks seal locally. Sync uploads on `sync once` or the logon watch. | Events that never left the first disk are invisible on the other PC. |
| Keep the server from reading the work | `node:crypto` AES-256-GCM on the client. D1 stores envelopes. Crypto failure stops the operation. | The operator and Cloudflare can see ciphertext size, public ids, time, and client IP. |
| Move to a second PC without copying DPAPI files | Recovery file for the data key. A new device token on that PC. SHA-256 only on the server. | No automatic key rotation. A lost backup leaves the envelopes unreadable. |
| Leave the editor responsive | The Hook returns before any network call. `beforeSubmitPrompt` still answers `{"continue":true}` when the local write fails, and records `record_failed`. | This Hook is not a gate that blocks secrets inside a prompt. |
| Record a narrow slice | Opt-in per project. Prompt, final answer, turn-end status. | Thoughts, tool output, attachments, and the tree are absent from the memory. |
| One cap across locations | Durable Object `AccountRequestGate`. The update runs inside `blockConcurrencyWhile`. 120 per 60 seconds, 20,000 per UTC day. A missing `DB` or `REQUEST_GATE` returns `503` `remote_store_not_configured`. Failure of the counter returns `503` `store_failed`. Either path skips D1. | A rejected request still counts as a Worker invocation. |
| Treat recall as reference | Fixed warning on MCP output. Checkpoint source is `agent_reported` or `machine_observed`. Old events are not edited. | Model input can include the text. The tool cannot change or delete keys. |

## How it is built

```mermaid
flowchart TD
  hook["Cursor Hooks, after opt-in"] --> seal["Seal on the client"]
  seal --> db["SQLite ciphertext and outbox"]
  db --> sync["sync once or logon watch"]
  sync --> gate["AccountRequestGate"]
  gate --> d1["D1 envelope and server_seq"]
  d1 --> other["Other PC downloads by cursor"]
  other --> mcp["Decrypt in memory, then MCP"]
```

The Hook process and the MCP process run as the Windows user. They are not a boundary against other processes of that same user.

| Path | Role |
| --- | --- |
| `packages/protocol` | Data contract for Node and Workers. `zod` 4.6.7. No `node:` imports. |
| `packages/core` | Canonical plaintext, the 32 KiB omit rule, identifier checks, checkpoint source. |
| `apps/client` | Windows client. `node:crypto` seals. `node:sqlite` `DatabaseSync` stores. |
| `apps/worker` | Worker entry. Protocol package only, plus the D1 binding and `AccountRequestGate`. |
| `src/` | Earlier probe. It is not the production collect path. |

`packages/protocol` accepts lowercase UUID text, with version nibble 1–8 and variant nibble 8, 9, a, or b. Upper case is rejected. `observed_at` is a UTC timestamp with millisecond digits. Download order uses `server_seq`, not `observed_at`. `parent_event_ids` holds at most 16 ids and does not define a total order. Event types are `user_prompt`, `assistant_response`, `turn_end`, `checkpoint`, and `decision`.

A missing `DB` or `REQUEST_GATE` binding makes `handleWorkerFetch` and the deployed entry return `remote_store_not_configured`. Device registration and revocation are local provisioning functions. The provisioning script rejects `--remote`. There is no public admin HTTP API. Bearer tokens are at least 32 bytes.

## Decisions that mattered

- **One Durable Object, not the Rate Limiting binding.** The account needs a single counter. The binding Cloudflare documents as per-location can pass traffic over the cap, so it was left out. The gate fails closed.
- **No plaintext fallback.** If sealing, DPAPI, or the rate-gate lookup fails, that operation stops.
- **Recovery file, new device token.** Copying a DPAPI blob to the other PC would tie the secret to the wrong Windows user. The data key moves in the backup. The bearer token does not.
- **Link the project id. Do not merge on the git remote.** The same remote URL does not collapse two registrations. On PC B the downloaded project was linked to the local path. A workspace path of the form `/W:/...` is normalized before the opt-in check, because leaving that form intact marks a registered project `not_opted_in`. Two registered roots in one multi-root workspace store nothing and warn `ambiguous_workspace`.
- **Omit over 32 KiB. Do not cut the text down.** A truncated prompt would look like a real record.
- **Redact a fixed set of token shapes before sealing.** PEM private keys and a few well-known token prefixes and assignment forms become `[redacted]`. The filter misses secrets that do not match. It is hygiene before storage, not an exfiltration gate. `beforeSubmitPrompt` does not reject the prompt when a secret is visible.
- **Dedupe without keeping the body in the dedupe key.** The key is hook kind, conversation id, generation id, and the SHA-256 of the normalized body. Normalization is NFC, trimmed ends, and collapsed whitespace. Case is preserved. The same body in a new generation is a new event. Empty conversation or generation ids are not borrowed from another conversation.
- **Search decrypts a window in memory.** The default window is the newest 50 events, scanned from the newest. Recall looks at the newest 200 events of that project. Neither path writes a plaintext index. Recall is not a summary. Checkpoints from different devices are shown together. When a checkpoint is missing, the recent turns are returned and are not labeled as a finished summary.

## Collection and recall

| Hook | Stored | Reply |
| --- | --- | --- |
| `beforeSubmitPrompt` | Prompt text | `{"continue":true}` |
| `afterAgentResponse` | Final text | `{}` |
| `stop` | Status and turn end | `{}`. No `followup_message`. |
| `sessionStart` | Nothing | Optional short local status and a hint to call MCP. No network wait. |

`sessionStart` does not open `transcript_path`. It drops `user_email`, `model_params`, and attachments. The extra context does not claim that memory injection succeeded. `hooks plan` and `mcp plan` print a merge and a rollback. They do not write the file. Existing hooks without the owned marker stay. An existing `failClosed` setting is left on. A broken MCP document stops with `mcp_plan_invalid` instead of emitting an empty plan over it.

`memory_checkpoint` appends a new event with goal, done, blocked, next, decision, and source. It does not edit older events. `memory_status` can return a record to the agent. That return is not a claim that the agent understood it. Git facts on the status are branch, commit, and dirty, read with an argument array and a timeout. Remote URL, file body, and diff are not read. A file hash is computed only when `relative_file` is set, and only for a relative path inside the project under a size cap. If git is missing, the project still runs.

Client retry uses a default budget of 5 attempts. The wait is exponential with jitter and is capped at 30 seconds, including a `Retry-After` value. `401`, `403`, `409`, and `quota_exceeded` are not retried. `rate_limited` is retried inside that budget. A redirect does not become a request to another origin.

## Security review

The sensitive part of this project is a process that can see prompts and final answers, seal them, and ship envelopes to an account the operator controls. The review question is whether the server, the logs, or the repository receive more than the envelope.

The 2026-11-15 pass compared the docs with the code, ran the suite, and recorded `npm audit`. Several docs still described the spike, when DPAPI, sealing, opt-in collection, and D1 writes were already implemented. Those sentences were corrected. The same pass recorded that mock secret-store tests are named with `mock:` and are not counted as DPAPI results. Public errors are codes. Worker SQL text, Hook bodies, recovery secrets, and data keys stay out of the HTTP body and out of CLI stderr. A DPAPI stderr line that is not a known code becomes `dpapi_failed`.

Checked against the machines and the suite:

| Check | Result |
| --- | --- |
| Two local stores and a loopback server, 2026-11-15 scenarios | Passed in the 80-test run. Includes ACK loss, kill around commit, tampered tag, wrong recovery key, missing key, HTTP 500 leaving the outbox, bad project link, redirect with zero requests to the other origin, secret-marker absence, and Hook failure still returning `continue`. This was one PC. |
| Physical PC B decrypts PC A's uploaded history | 2026-12-12. Quarantine 0, pending key 0. |
| PC B checkpoint visible to PC A | Reported by PC A through `memory_search`. PC A's screen was not viewed from PC B. |
| PC B Hooks, MCP, and one started logon watch | 2026-12-12. Unsent 18 became 0. |
| Unauthenticated sync-state | 401. |
| Account gate, local Worker | 120 allowed, 121st `429` with `Retry-After`, D1 not called. |
| Full suite while the logon task held the mutex | 95 passed, 1 failed on the mutex. Task left running. |
| 2026-12-12 closeout `npm test` | Build, typecheck, and lint passed. 95 passed. The mutex test failed because the first process did not print `acquired` within 8 seconds. The task was not stopped. |
| 2026-12-12 closeout `npm audit` | 0 vulnerabilities after the pins named above. |
| Committed production `database_id` | Local placeholder only. The remote id is in the gitignored local Wrangler file. Ancestor commits still hold the operational host and identifiers. |
| Both logon tasks registered | Done. Removal was not run. |

Open in the same review:

| Item | Severity in the review | State |
| --- | --- | --- |
| New Windows user restore | High | Not run. Second-PC key restore was run. |
| Watch lifetime | Medium | About 24 hours, then the next logon. |
| Local-only event absent on the other PC, with the limitation text shown | Open manual check | Not run on the two PCs. The loopback test covers the absence flag. |
| Hook and MCP failure text in the product UI | Medium | Success path only. |
| Dropped server events | Medium | Not fully detected. Stated as a limit. |
| Same-user malware | High | Outside the defense. |
| Rejected requests still invoke the Worker | Medium | The daily cap stops D1 use. |
| `npm ci` findings on PC B | Low, until a package audit repeats | 7 moderate, 3 high, 1 critical reported. Not triaged per package in this file. |
| `node:sqlite` release candidate | Medium | Local database depends on it. |
| No automatic key rotation | Medium | Recovery is the manual procedure. |
| Secrets left in the JavaScript heap | Medium | Wiping is not guaranteed. |

The longer worksheet is `docs/SECURITY-REVIEW.md`. The threat-model draft is `docs/THREAT-MODEL.md`. It is still marked as a draft. Operational state is `docs/STATUS.md`.

## Privacy

The server contract stores ciphertext, public identifiers, receive time, request size, and connection information. Plaintext, the data key, and absolute project paths are not in that contract. D1 Time Travel or a platform backup can copy ciphertext under the account. Reading it still requires the client key. That backup behavior was not exercised here.

On the PC, SQLite holds envelopes, public ids, the body SHA-256, Hook dedupe keys, the outbox, the cursor, quarantine reason codes, and restore state. The path map is a separate DPAPI file, `path-map.dpapi`. A remote URL kept there has user and password removed. A value that does not parse as a URL is not stored. Collection warnings store a reason code. Diagnostic output, when `NOAH_HOOK_DIAG_FILE` is set, is JSON without the body. Field lengths can still appear.

The model can see Hook `sessionStart` hints and MCP results. Those strings are reference data. Rule files do not guarantee a tool call.

## Run

Node.js 24.16.0 and Windows PowerShell.

```powershell
Set-Location -LiteralPath "<repository path>"
npm ci
npm test
```

`npm test` builds, type-checks, lints, and runs the unit suite. While `NoahMemoryBridgeSync` is running, the mutex test fails as described above. Paths with spaces and Korean characters are part of the exercised setup. The PowerShell examples pass `node.exe` as one argument so a spaced `--command` is not split.

Install, sync, and the second PC are `docs/INSTALL.md`, `docs/SYNC.md`, and `docs/PC-B.md`. Secrets are read from a hidden prompt or a protected local file. They are not command-line arguments. This file and `docs/STATUS.md` do not contain the public host, tokens, recovery secrets, or vault, device, and project identifiers.

Deploy, remote schema changes, edits to the user Cursor config, and task-scheduler registration wait for an explicit approval. The runs recorded above already had that approval. Repeating them needs a new one.

## Documents

- Goals: `docs/GOALS.md`
- Security: `docs/SECURITY.md`, `docs/THREAT-MODEL.md`, `docs/SECRETS.md`, `docs/RECOVERY.md`, `docs/SECURITY-REVIEW.md`
- Shape and contract: `docs/ARCHITECTURE.md`, `docs/PROTOCOL.md`, `docs/adr/0001-runtime-and-storage.md`
- Collect and recall: `docs/HOOKS.md`, `docs/MCP.md`
- Sync and deploy: `docs/SYNC.md`, `docs/D1.md`, `docs/DEPLOY.md`, `docs/INSTALL.md`, `docs/PC-B.md`
- Limits, tests, and current state: `docs/LIMITATIONS.md`, `docs/TEST-PLAN.md`, `docs/API-COMPATIBILITY.md`, `docs/STATUS.md`

# 한국어

이 절은 위의 영어 기록과 같은 사실이다. 포트폴리오 요약은 [포트폴리오](#포트폴리오)에 있다. 이 도구는 Cursor 공식 제품이 아니고, Cursor 기능도 아니다.

## 이 프로젝트에서 볼 점

- Windows 11 PC 두 대가 ciphertext vault 하나를 공유한다. 순서는 `server_seq`다. 어느 기기의 시계도 순서를 정하지 않는다.
- 클라이언트는 AES-256-GCM으로 봉인한다. AAD는 envelope id와 `schema_version`이다. 평문 식별자가 envelope와 다르면 그 평문은 성공한 복호화가 아니다.
- Canonical UTF-8 JSON이 32 KiB를 넘으면 본문을 저장하지 않는다. 잘라 맞추지 않는다. 경고 코드는 `oversized_omitted`다.
- 기본 디렉터리는 `%LOCALAPPDATA%\CursorMemoryBridge`다. 이 저장소 안이나 OneDrive, Dropbox, iCloud, Google Drive 같은 클라우드 동기화 폴더 안에는 데이터베이스를 만들지 않는다.
- SQLite는 WAL, `synchronous=FULL`, 메모리 temp store를 쓴다. 이벤트와 outbox 행은 한 트랜잭션이다. outbox 행은 서버 ACK 전에 지우지 않는다. 다운로드 페이지와 커서도 한 트랜잭션이다.
- 인증 태그가 나쁘면 격리한다. 모르는 `key_id`는 `pending_key`로 남는다. 커서가 앞으로 가도 그 행은 다시 처리할 수 있다. 격리나 pending key가 있으면 복원을 완료로 표시하지 않는다.
- `aligned_with_last_check`는 그 동기화에서 본 서버 커서와 로컬 커서가 같다는 뜻이다. 다른 PC가 로컬에만 가진 기록까지 올라왔다는 뜻은 아니다.
- 인증 실패에는 isolate 메모리의 별도 카운터가 있다. 토큰 해시당 한도는 60초에 8회이고, 그 창의 다음 실패부터 제한된다. isolate 한도는 1,000이며 같은 방식으로 센다. 다른 isolate는 이 숫자를 공유하지 않는다. 이 카운터를 계정 전체 상한이라고 부르지 않는다. 환경 변수로 토큰당 한도만 바꿀 수 있다. isolate 한도는 코드에 고정되어 있다.
- D1 primary의 업로드 상한은 기기당 이벤트 1,000개, 그리고 그 데이터베이스의 ciphertext·nonce·tag 길이 합 32 MiB다. 요청 본문 스트림은 64 KiB에서 끊는다. Worker는 외부 URL을 `fetch`하지 않는다. 오류 본문에는 오류 코드가 있고, SQL, 스택, 요청 본문은 없다.
- npm 패키지는 `private`이며 npm 레지스트리에 게시하지 않는다. clone에서 설치한다.

## 의도와 구현

| 의도 | 코드가 하는 일 | 한계 |
| --- | --- | --- |
| 다른 PC가 꺼진 뒤에도 이어 가기 | Hook이 로컬에 봉인한다. `sync once` 또는 로그온 watch가 올린다. | 첫 디스크를 떠나지 않은 이벤트는 다른 PC에서 보이지 않는다. |
| 서버가 작업을 읽지 못하게 하기 | 클라이언트 `node:crypto` AES-256-GCM. D1은 envelope를 저장한다. 암호 실패는 그 작업을 멈춘다. | 운영자와 Cloudflare는 암호문 크기, 공개 식별자, 시각, 클라이언트 IP를 볼 수 있다. |
| DPAPI 파일을 복사하지 않고 둘째 PC로 옮기기 | 데이터 키는 복구 파일. 그 PC에서 새 기기 토큰. 서버에는 SHA-256만. | 자동 키 교체는 없다. 백업을 잃으면 envelope를 열 수 없다. |
| 편집기를 기다리게 하지 않기 | Hook은 네트워크 호출 전에 반환한다. 로컬 쓰기가 실패해도 `beforeSubmitPrompt`는 `{"continue":true}`를 반환하고 `record_failed`를 남긴다. | 이 Hook은 프롬프트 안의 비밀을 막는 게이트가 아니다. |
| 좁은 기록 | 프로젝트별 opt-in. 프롬프트, 최종 응답, 턴 종료 상태. | thought, tool 출력, 첨부, 트리는 기억에 없다. |
| 위치 전체를 아우르는 한도 | Durable Object `AccountRequestGate`. 갱신은 `blockConcurrencyWhile` 안이다. 60초에 120, UTC 하루 20,000. `DB` 또는 `REQUEST_GATE`가 없으면 `503` `remote_store_not_configured`다. 카운터 실패는 `503` `store_failed`다. 둘 다 D1을 건너뛴다. | 거부된 요청도 Worker 호출 1회로 남는다. |
| 조회를 참고 데이터로 두기 | MCP 출력에 고정 경고. checkpoint 출처는 `agent_reported` 또는 `machine_observed`. 이전 이벤트는 수정하지 않는다. | 모델 입력에 그 텍스트가 들어갈 수 있다. 도구는 키를 바꾸거나 지우지 못한다. |

## 구조

```mermaid
flowchart TD
  hook["opt-in 이후 Cursor Hooks"] --> seal["클라이언트에서 봉인"]
  seal --> db["SQLite 암호문과 outbox"]
  db --> sync["sync once 또는 로그온 watch"]
  sync --> gate["AccountRequestGate"]
  gate --> d1["D1 envelope와 server_seq"]
  d1 --> other["다른 PC가 커서로 내려받음"]
  other --> mcp["메모리에서 복호화한 뒤 MCP"]
```

Hook 프로세스와 MCP 프로세스는 Windows 사용자 권한으로 돈다. 같은 사용자의 다른 프로세스에 대한 경계가 아니다.

| 경로 | 역할 |
| --- | --- |
| `packages/protocol` | Node와 Workers가 같이 쓰는 데이터 계약. `zod` 4.6.7. `node:` import 없음. |
| `packages/core` | Canonical 평문, 32 KiB 생략, 식별자 검사, checkpoint 출처. |
| `apps/client` | Windows 클라이언트. `node:crypto`로 봉인하고 `node:sqlite` `DatabaseSync`로 저장한다. |
| `apps/worker` | Worker 진입점. protocol 패키지, D1 바인딩, `AccountRequestGate`. |
| `src/` | 앞선 probe. 운영 수집 경로가 아니다. |

`packages/protocol`은 소문자 UUID만 받는다. version 니블은 1–8, variant 니블은 8, 9, a, b다. 대문자는 거부한다. `observed_at`은 밀리초가 있는 UTC 시각이다. 다운로드 순서는 `observed_at`이 아니라 `server_seq`다. `parent_event_ids`는 최대 16개이며 전체 순서를 정의하지 않는다. 이벤트 종류는 `user_prompt`, `assistant_response`, `turn_end`, `checkpoint`, `decision`이다.

`handleWorkerFetch`와 배포된 진입점은 `DB` 또는 `REQUEST_GATE`가 없으면 `remote_store_not_configured`를 반환한다. 기기 등록과 폐기는 로컬 프로비저닝 함수다. 그 스크립트는 `--remote`를 거부한다. 공개 관리자 HTTP API는 없다. Bearer 토큰은 32바이트 이상이다.

## 결정

- **Rate Limiting 바인딩 대신 Durable Object 하나.** 계정에는 카운터 하나가 필요하다. 위치마다 센다고 문서화된 바인딩은 한도를 넘겨 통과시킬 수 있어서 넣지 않았다. 게이트는 실패하면 닫는다.
- **평문 대체 없음.** 봉인, DPAPI, 상한 조회가 실패하면 그 작업은 멈춘다.
- **복구 파일과 새 기기 토큰.** DPAPI blob을 다른 PC로 복사하면 비밀이 다른 Windows 사용자에 묶인다. 데이터 키만 백업으로 옮긴다. Bearer 토큰은 옮기지 않는다.
- **프로젝트 id를 연결한다. git remote로 합치지 않는다.** remote URL이 같아도 등록 두 개를 하나로 만들지 않는다. PC B에서는 내려받은 프로젝트를 로컬 경로에 연결했다. `/W:/...` 형태의 작업 공간 경로는 opt-in 검사 전에 정규화한다. 그 형태를 그대로 두면 등록된 프로젝트도 `not_opted_in`이 된다. multi-root 작업 공간에 등록된 루트가 둘 이상이면 저장하지 않고 `ambiguous_workspace` 경고만 남긴다.
- **32 KiB를 넘으면 생략한다. 텍스트를 잘라 넣지 않는다.** 잘린 프롬프트는 진짜 기록처럼 보인다.
- **봉인 전에 고정된 토큰 형태를 가린다.** PEM 개인 키와 몇 가지 알려진 토큰 접두사, 할당 형태를 `[redacted]`로 바꾼다. 패턴에 없는 비밀은 남는다. 저장 전 위생이며, 유출을 막는 게이트가 아니다. 비밀이 보여도 `beforeSubmitPrompt`는 프롬프트를 거부하지 않는다.
- **중복 키에 본문을 넣지 않는다.** 키는 Hook 종류, 대화 id, generation id, 정규화한 본문의 SHA-256이다. 정규화는 NFC, 앞뒤 공백 제거, 연속 공백 축소다. 대소문자는 유지한다. 본문이 같아도 generation이 다르면 새 이벤트다. 비어 있는 대화 id나 generation id를 다른 대화에서 빌려 오지 않는다.
- **검색은 메모리의 한 구간만 복호화한다.** 기본 구간은 최신 50개이며 최신 이벤트부터 본다. recall은 그 프로젝트의 최신 200개다. 둘 다 평문 인덱스를 디스크에 쓰지 않는다. recall은 요약이 아니다. 기기마다 다른 checkpoint는 함께 보여 준다. checkpoint가 없으면 최근 턴을 반환하고, 요약이 끝났다고 표시하지 않는다.

## 수집과 조회

| Hook | 저장 | 응답 |
| --- | --- | --- |
| `beforeSubmitPrompt` | 프롬프트 텍스트 | `{"continue":true}` |
| `afterAgentResponse` | 최종 텍스트 | `{}` |
| `stop` | 상태와 턴 종료 | `{}`. `followup_message` 없음. |
| `sessionStart` | 없음 | 짧은 로컬 상태와 MCP 호출 안내를 선택적으로 넣는다. 네트워크를 기다리지 않는다. |

`sessionStart`는 `transcript_path`를 열지 않는다. `user_email`, `model_params`, 첨부는 버린다. 추가 맥락은 기억 주입이 성공했다고 말하지 않는다. `hooks plan`과 `mcp plan`은 병합 결과와 rollback을 출력한다. 파일은 쓰지 않는다. 소유 표시가 없는 기존 Hook은 유지한다. 기존 `failClosed` 설정은 켜 둔 채로 둔다. 깨진 MCP 문서는 빈 계획으로 덮어쓰지 않고 `mcp_plan_invalid`로 멈춘다.

`memory_checkpoint`는 목표, 완료, 막힌 점, 다음 행동, 결정, 출처를 담은 새 이벤트를 추가한다. 이전 이벤트를 수정하지 않는다. `memory_status`는 기록을 에이전트에 반환할 수 있다. 그 반환은 에이전트가 이해했다는 주장이 아니다. 상태에 실리는 git 사실은 인자 배열과 timeout으로 읽은 branch, commit, dirty뿐이다. remote URL, 파일 본문, diff는 읽지 않는다. 파일 해시는 `relative_file`을 지정했을 때만, 프로젝트 안의 상대 경로와 크기 제한 안에서 계산한다. git이 없어도 프로젝트는 동작한다.

클라이언트 재시도의 기본 예산은 5회다. 대기는 지수 backoff와 jitter이며, `Retry-After`를 포함해 30초를 넘기지 않는다. `401`, `403`, `409`, `quota_exceeded`는 다시 시도하지 않는다. `rate_limited`는 그 예산 안에서 다시 시도한다. redirect는 다른 origin에 대한 요청이 되지 않는다.

## 보안 검토

이 프로젝트에서 민감한 부분은 프롬프트와 최종 응답을 보고, 봉인하고, 운영자가 통제하는 계정으로 envelope를 보내는 프로세스다. 검토의 질문은 서버, 로그, 저장소가 envelope보다 많은 것을 받는지다.

2026-11-15 검토는 문서와 코드를 대조하고 스위트를 실행하고 `npm audit`를 기록했다. 여러 문서가 아직 스파이크 문장으로 DPAPI, 봉인, opt-in 수집, D1 쓰기가 없다고 적고 있었다. 그 기능은 이미 구현되어 있었다. 그 문장을 고쳤다. 같은 검토는 mock 비밀 저장소 테스트의 이름에 `mock:`이 있으며, 그 결과를 DPAPI 결과로 세지 않는다고 적었다. 공개 오류는 코드다. Worker SQL 문자열, Hook 본문, 복구 비밀, 데이터 키는 HTTP 본문과 CLI stderr에 넣지 않는다. 알려진 코드가 아닌 DPAPI stderr는 `dpapi_failed`가 된다.

기기와 스위트에서 확인한 것:

| 확인 | 결과 |
| --- | --- |
| 로컬 저장 두 개와 loopback 서버, 2026-11-15 시나리오 | 80개 테스트 실행에서 통과. ACK 유실, 커밋 전후 프로세스 종료, tag 변조, 잘못된 복구 키, 키 누락, HTTP 500에서 outbox 유지, 잘못된 프로젝트 연결, 다른 origin 요청 0인 redirect, 비밀 표식 부재, Hook 실패 뒤에도 `continue` 반환이 포함된다. 한 PC에서 실행했다. |
| PC B가 PC A가 올린 기록을 복호화 | 2026-12-12. 격리 0, pending key 0. |
| PC B checkpoint가 PC A에 보임 | PC A가 `memory_search`로 찾았다고 알렸다. PC B에서는 PC A 화면을 보지 않았다. |
| PC B Hook, MCP, 로그온 watch 1회 시작 | 2026-12-12. 미전송 18이 0이 되었다. |
| 인증 없는 sync-state | 401. |
| 계정 게이트, 로컬 Worker | 120 허용, 121번째 `429`와 `Retry-After`. D1 미호출. |
| 로그온 작업이 mutex를 잡은 상태의 전체 스위트 | 95 통과, mutex에서 1 실패. 작업은 유지. |
| 2026-12-12 마감 `npm test` | 빌드, 타입 검사, lint 통과. 95 통과. mutex 테스트는 첫 프로세스가 8초 안에 `acquired`를 출력하지 않아 실패. 작업은 멈추지 않음. |
| 2026-12-12 마감 `npm audit` | 위에 적은 고정 뒤 취약점 0건. |
| 커밋된 production `database_id` | 로컬 placeholder만. 원격 id는 gitignore된 로컬 Wrangler 파일. 조상 커밋에는 운영 호스트와 식별자가 남음. |
| 두 PC의 로그온 작업 등록 | 완료. 제거는 실행하지 않았다. |

같은 검토에서 열린 항목:

| 항목 | 검토의 심각도 | 상태 |
| --- | --- | --- |
| 새 Windows 사용자 복원 | 높음 | 미실행. 둘째 PC 키 복원은 실행함. |
| watch 수명 | 중간 | 약 24시간, 그다음은 다음 로그온. |
| 다른 PC에 로컬 전용 이벤트가 없고 한계 문구가 보이는지 | 열린 수동 확인 | 두 PC에서는 미실행. loopback 테스트는 없음 표시를 다룬다. |
| 제품 UI의 Hook·MCP 실패 문구 | 중간 | 성공 경로만 확인. |
| 서버가 뺀 이벤트 | 중간 | 완전히 탐지하지 못함. 한계로 적음. |
| 같은 사용자 악성 프로세스 | 높음 | 방어 범위 밖. |
| 거부된 요청도 Worker를 호출 | 중간 | 하루 상한은 D1 사용을 멈춤. |
| PC B `npm ci` 결과 | 패키지 감사를 다시 하기 전까지 낮음 | moderate 7, high 3, critical 1 보고. 이 파일에서 패키지별로 분류하지 않음. |
| `node:sqlite` 릴리스 후보 | 중간 | 로컬 데이터베이스가 의존. |
| 자동 키 교체 없음 | 중간 | 복구는 수동 절차. |
| JavaScript 힙에 남는 비밀 | 중간 | 완전 삭제를 보장하지 않음. |

긴 기록은 `docs/SECURITY-REVIEW.md`다. 위협 모델 초안은 `docs/THREAT-MODEL.md`이며 아직 초안이다. 운영 상태는 `docs/STATUS.md`다.

## 다루는 데이터

서버 계약이 저장하는 것은 암호문, 공개 식별자, 수신 시각, 요청 크기, 접속 정보다. 평문, 데이터 키, 프로젝트 절대경로는 그 계약에 없다. D1 Time Travel이나 플랫폼 백업은 계정 권한으로 암호문을 복사할 수 있다. 그것을 읽으려면 여전히 클라이언트 키가 필요하다. 그 백업 동작은 여기서 실행하지 않았다.

PC의 SQLite에는 envelope, 공개 식별자, 본문 SHA-256, Hook 중복 키, outbox, 커서, 격리 이유 코드, 복원 상태가 있다. 경로 매핑은 별도 DPAPI 파일 `path-map.dpapi`다. 거기에 남기는 remote URL에서는 사용자 이름과 비밀번호를 뺀다. URL로 해석되지 않는 값은 저장하지 않는다. 수집 경고에는 이유 코드만 있다. `NOAH_HOOK_DIAG_FILE`을 설정했을 때의 진단 출력은 본문 없는 JSON이다. 필드 길이는 남을 수 있다.

모델은 Hook `sessionStart` 안내와 MCP 결과를 볼 수 있다. 그 문자열은 참고 데이터다. 규칙 파일이 도구 호출을 보장하지 않는다.

## 실행

Node.js 24.16.0과 Windows PowerShell.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
npm ci
npm test
```

`npm test`는 빌드, 타입 검사, lint, 단위 스위트를 실행한다. `NoahMemoryBridgeSync`가 실행 중이면 위의 mutex 테스트가 실패한다. 공백과 한글이 있는 경로는 확인한 실행 범위에 들어 있다. PowerShell 예시는 `node.exe`를 한 인자로 넘겨, 공백이 있는 `--command`가 잘리지 않게 한다.

설치, 동기화, 둘째 PC는 `docs/INSTALL.md`, `docs/SYNC.md`, `docs/PC-B.md`다. 비밀값은 숨김 입력이나 보호된 로컬 파일에서 읽는다. 명령 인자로 넘기지 않는다. 이 파일과 `docs/STATUS.md`에는 공개 호스트, 토큰, 복구 비밀, vault·device·project 식별자가 없다.

배포, 원격 스키마 변경, 사용자 Cursor 설정 변경, 작업 스케줄러 등록은 명시적 승인 뒤에 한다. 위에 기록된 실행은 그때의 승인을 받았다. 반복하려면 새 승인이 필요하다.

## 문서

- 목표: `docs/GOALS.md`
- 보안: `docs/SECURITY.md`, `docs/THREAT-MODEL.md`, `docs/SECRETS.md`, `docs/RECOVERY.md`, `docs/SECURITY-REVIEW.md`
- 구조와 계약: `docs/ARCHITECTURE.md`, `docs/PROTOCOL.md`, `docs/adr/0001-runtime-and-storage.md`
- 수집과 조회: `docs/HOOKS.md`, `docs/MCP.md`
- 동기화와 배포: `docs/SYNC.md`, `docs/D1.md`, `docs/DEPLOY.md`, `docs/INSTALL.md`, `docs/PC-B.md`
- 한계, 테스트, 현재 상태: `docs/LIMITATIONS.md`, `docs/TEST-PLAN.md`, `docs/API-COMPATIBILITY.md`, `docs/STATUS.md`
