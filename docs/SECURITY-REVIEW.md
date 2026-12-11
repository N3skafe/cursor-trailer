# 보안 검토

일시: 2026-11-15. Cursor Memory Bridge(project noah)는 Cursor 공식 제품이 아니다.

2026-11-15 판정: 실제 배포 준비 완료가 아니다. 한 PC의 자동 테스트는 통과했지만, 두 대의 실제 PC와 새 Windows 계정 복원은 실행하지 않았다. 공개 배포에 필요한 전역 요청 제한도 없다.

2026-12-12 현재: 승인된 production 배포와 계정 전체 Durable Object 상한, 두 PC 왕복, PC B Hook·MCP가 실행되었다. PC B 로그온 작업도 같은 날 이 세션에서 처음 시작되어 대기 암호문을 올렸다. 새 Windows 계정 복원은 남아 있다. 최신 상태는 `docs/STATUS.md`다. 아래 자동 테스트 표는 2026-11-15 기록이다.

## 문서와 구현의 불일치

수정 전에 기록한 원인과 영향이다.

| 항목 | 원인 | 영향 | 조치 |
| --- | --- | --- | --- |
| `docs/THREAT-MODEL.md`가 DPAPI, 암호화, opt-in 수집, D1 쓰기가 아직 없다고 적음 | 1단계 스파이크 문장을 이후 구현 뒤에 고치지 않음 | 검토자가 이미 있는 암호와 저장 경로를 빠뜨리거나, 반대로 없는 기능으로 오해함 | 현재 구현을 가리키도록 고침 |
| 같은 문서가 `sessionStart`에 `additional_context`가 없다고 적음 | 5단계 이전에 작성됨 | 로컬 안내가 모델에 들어간다는 사실을 빠뜨림 | 안내는 넣되 주입 성공을 보장하지 않는다고 고침 |
| `docs/API-COMPATIBILITY.md`가 D1 `prepare` 등을 호출하지 않는다고 적음 | 1단계 조사 문장 | 로컬 Worker가 D1을 쓰지 않는 것처럼 보임 | `run`/`all`/`first`/`batch`/`exec`는 로컬에서 호출하고, `withSession`과 `dump`는 호출하지 않는다고 고침 |
| `docs/TEST-PLAN.md`가 D1 진입점을 항상 `remote_store_not_configured`라고 적음 | DB가 없을 때의 동작만 적음 | 로컬 D1 테스트가 없는 것처럼 보임 | DB가 없을 때만 그렇게 반환한다고 고침 |
| 동기화 상태가 서버와 맞으면 다른 PC의 미전송 기록까지 있는 것처럼 읽힐 수 있음 | `aligned_with_last_check`가 서버 조회 기준만 말함 | B가 A의 로컬 전용 기록을 놓치고도 최신이라고 믿을 수 있음 | `other_device_local_only_events: "not_observable"`을 상태에 추가 |

## 자동 테스트

`npm test` 종료 코드 0. 테스트 80개 통과, 0개 실패, `duration_ms` 8324.4736.

시나리오와 근거:

| 시나리오 | 결과 | 근거 |
| --- | --- | --- |
| 1. A 업로드 후 B 다운로드·복원 | 이 PC에서 두 로컬 저장소와 loopback 서버로 통과 | `failure-scenarios.test.ts` |
| 2. A 로컬 저장만 하고 종료하면 B에 그 기록이 없음 | 통과. B 상태에 다른 기기 로컬 기록은 관찰 불가로 표시 | 같은 테스트 |
| 3. ACK 유실 후 재전송 | 통과. 서버 행은 하나 | 같은 테스트, `sync-engine.test.ts` |
| 4. 다운로드 저장 중 프로세스 종료 | 통과. 커밋 전 종료면 커서와 행이 보이지 않고 integrity는 ok | `killing the process around commit, ack, and download` |
| 5. 두 기기 checkpoint 동시 기록 | 통과. 두 본문이 남고 하나를 지우지 않음 | `failure-scenarios.test.ts`, MCP 충돌 테스트 |
| 6. revoke 후 읽기·쓰기 거부 | 통과. 로컬 D1 | `d1-api.test.ts`의 revoke 하위 테스트 |
| 7. 암호문 tag 변조 | 통과. 격리되고 복원 완료로 표시하지 않음 | `failure-scenarios.test.ts`, `seal.test.ts` |
| 8. 잘못된 복구 키 | 통과. `authentication_failed`, 평문 키 없음 | `backup.test.ts`, `failure-scenarios.test.ts` |
| 9. 키 누락 | 통과. `pending_key`이면 `markRestoreComplete`가 실패하고 aligned도 거짓 | `failure-scenarios.test.ts`, `vault-db.test.ts` |
| 10. 서버 500 | 통과. outbox가 남음 | `failure-scenarios.test.ts` |
| 11. 잘못된 프로젝트 연결 | 통과. `path_already_linked` | `failure-scenarios.test.ts` |
| 12. redirect | 통과. 다른 origin 요청 수 0 | `failure-scenarios.test.ts`, `sync-engine.test.ts` |
| 13. secret marker | 통과. SQLite, 백업 파일, 서버에 보관한 JSON, Hook 오류 문자열에 평문 없음 | `failure-scenarios.test.ts`, DPAPI·Hook·MCP 테스트 |
| 14. Hook 실패 | 통과. `beforeSubmitPrompt`는 `{"continue":true}`와 `record_failed` | `failure-scenarios.test.ts` |
| 15. 실제 DPAPI와 PowerShell 한글·공백 경로 | 통과. DPAPI 왕복 약 2053.4463ms. PowerShell stdin 한글 프롬프트 약 4911.0692ms | `dpapi.integration.test.ts`, `hook-collect.test.ts` |
| 16. 429와 큰 Retry-After | 통과. 시도 3회로 멈추고 대기 시간은 30초 상한 | `failure-scenarios.test.ts` |

이 표의 1번은 한 PC의 두 디렉터리다. 두 대의 물리 PC로 같은 시험을 실행하지 않았다.

mock SecretStore 테스트는 이름에 `mock:`이 있다. DPAPI 결과와 섞지 않는다.

## 의존성

`npm audit`는 종료 코드 1, moderate 7건이다. 모두 `typescript-eslint` 8.72.2가 개발 의존성으로 끌어오는 `minimatch`의 GHSA-g3hv-75wg-m249다. 영향은 ESLint가 실행될 때의 glob 처리이며, 런타임 암호화, DPAPI, D1, MCP 경로의 의존성이 아니다. npm이 제안한 수정은 `typescript-eslint`를 8.36.0으로 내리는 것이고 적용하지 않았다. high나 critical은 없다.

## 오류 메시지

공개 오류는 코드만 반환한다. Worker SQL 예외 문자열, Hook 본문, 복구 비밀, 데이터 키는 응답과 CLI stderr에 넣지 않는다. `sync-transport`는 redirect와 timeout을 구분하려고 예외 메시지의 단어만 보고, 그 메시지를 호출자에게 돌려주지 않는다. DPAPI stderr는 고정된 코드가 아니면 `dpapi_failed`로 바꾼다.

## 인증과 vault

토큰은 Bearer이고 서버에는 SHA-256만 있다. 본문의 vault와 device가 토큰과 다르면 거부한다. 읽기 범위는 vault 전체이며 `project_id`로 서버가 격리하지 않는다. 프로젝트 분리는 로컬 MCP의 시작 인자에서만 한다. 삭제 API는 없다. `DELETE`는 405다.

## 노출 범위

서버와 Cloudflare는 암호문, 식별자, 수신 시각, 요청 크기, IP를 볼 수 있다. 평문, 데이터 키, 프로젝트 절대 경로는 서버 계약에 없다. 로컬에서는 같은 Windows 사용자 프로세스가 DPAPI와 SQLite와 메모리 평문을 읽을 수 있다. MCP와 Hook이 모델에 넣는 텍스트는 참고 데이터이며 명령이 아니다.

자동 키 교체는 없다. 지원하지 않는다.

## 수동 검증 체크리스트

2026-12-12에 확인한 것과 아직 남은 것을 구분한다.

- [x] PC A에서 서버에 올라간 기록을 PC B가 내려받아 복호화한다. 격리와 pending key는 0이었다.
- [ ] PC A만 로컬 저장하고 끈 뒤 PC B에 그 기록이 없고, 한계 문구를 사용자가 본다
- [ ] 새 Windows 사용자 계정에서 키 백업과 이벤트 백업을 각각 가져와 복호화한다
- [ ] Cursor가 Hook 실패 뒤에도 프롬프트를 계속 보내고, MCP 실패 문구를 채팅에 보여 준다
- [x] PC A와 PC B에서 `sync-task.ps1 -Approved`로 로그온 작업을 등록한다. 제거는 실행하지 않았다.
- [x] 원격 D1과 production Worker는 승인 뒤 배포되었다. 2026-11-15의 미배포 유지 조건은 그 승인으로 끝났다.

## 미해결 항목

| 항목 | 심각도 | 이유 |
| --- | --- | --- |
| 두 물리 PC 왕복 | 해결 | 2026-12-12에 PC B가 서버 기록을 복호화하고 checkpoint를 올렸다. PC A는 그 문장을 찾았다고 알렸다. 이 PC는 PC A 화면을 직접 보지 않았다. |
| 새 Windows 계정 복원 미실행 | 높음 | DPAPI는 그 계정에 묶인다. 다른 PC의 키 복원은 실행했다. 절차의 남은 부분은 `docs/RECOVERY.md`다. |
| PC B 로그온 작업의 첫 실행 | 해결 | 2026-12-12에 등록된 작업을 이 세션에서 시작했다. 시작 전 미전송 18건은 업로드 뒤 0이 되었다. 트리거는 로그온뿐이라 약 24시간 뒤 프로세스가 끝나면 다음 로그온 전까지 다시 시작하지 않는다. |
| Cursor Hook 실패와 MCP 실패 표시 미확인 | 중간 | PC B의 성공 경로는 확인했다. 실패 뒤의 프롬프트 계속과 실패 문구는 보지 못했다. |
| 거부된 요청도 Worker 호출로 남음 | 중간 | `AccountRequestGate`가 계정 전체 상한이다. 429 자체가 무료 호출이 되지는 않는다. |
| 악성 서버의 이벤트 누락을 완전히 탐지하지 못함 | 중간 | 설계상 한계. 보장하지 않는다고 표시한다. |
| 같은 사용자 악성 프로세스 | 높음 | 방어 범위가 아니다. |
| `npm ci` 취약점 11건 | 낮음 | 2026-11-15 검토는 `minimatch` moderate 7건이었다. 2026-12-12 PC B `npm ci`는 moderate 7, high 3, critical 1을 보고했다. 패키지별 감사는 다시 하지 않았다. |
| `node:sqlite` 릴리스 후보 | 중간 | 로컬 DB가 이 API에 의존한다. |
| 자동 키 교체 없음 | 중간 | 없는 기능을 있는 것처럼 쓰면 위험하다. 지원하지 않는다. |
| JavaScript 메모리의 비밀 잔류 | 중간 | 완전 삭제를 보장하지 않는다. |
