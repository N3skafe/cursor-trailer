# 테스트 계획

실행 명령은 PowerShell에서 `npm test`다. 런타임은 Node.js 24.16.0이다. 테스트가 통과해도 그 실행만으로 Cursor 연결, workerd 격리 실행, 원격 D1 생성이 끝난 것은 아니다. 원격 배포와 PC B 수동 실행은 `docs/STATUS.md`에 있다.

## 스키마

`packages/protocol/test/schema.test.ts`

- 평문 이벤트와 envelope의 정상 파싱
- 한글 상대 경로
- 프로젝트 이름, 시각, 대화 ID, 대문자 UUID, base64url 패딩 거부
- 절대 경로, 없는 날짜, 시간대 오프셋, 중복 부모 ID 거부
- checkpoint와 turn_end의 필수 필드
- AAD 문자열의 고정 순서와, 대화 ID·시각·task_id가 AAD에 없는지
- `limit=11`과 `limit=010` 거부
- `server_seq`가 안전 정수 한계를 넘으면 증가하지 않음
- 역순 `server_seq` 배열은 순서 검사에 실패

## 크기와 출처

`packages/core/test/prepare.test.ts`

- 32 KiB 정각의 평문은 통과하고 1바이트 추가는 `plaintext_exceeds_32kib`
- 생략 결과에 원문 표식이 없는지
- `agent_reported`는 기계 검증이 아님
- 평문과 envelope의 프로젝트 ID가 다르면 일치 검사 실패

## 클라이언트 암호

`apps/client/test/seal.test.ts`

- `node:crypto` AES-256-GCM으로 봉인하고 같은 키로 연다
- envelope JSON에 평문과 키의 base64url이 없는지
- 공개 `event_id`를 바꾸면 인증 실패
- 복호화에는 성공하지만 평문 vault가 envelope와 다르면 `plaintext_identity_mismatch`
- 16바이트 키는 거부
- 너무 큰 본문은 생략되고 원문 표식이 결과에 없는지

## 로컬 암호와 백업

`apps/client/test/outbox.test.ts`

- 첫 envelope를 재전송 때 그대로 재사용
- 같은 nonce와 키로 다른 평문을 암호화하면 `nonce_key_reused`

`apps/client/test/backup.test.ts`

- 백업 복원과 잘못된 복구 비밀
- nonce, tag, ciphertext 변경과 잘못된 키는 평문을 반환하지 않음
- 숨김 입력 불일치는 비밀을 출력하지 않음
- 복구 파일은 명시적 승인, 백업과 다른 경로, 평문 경고, 한 번만 내보내기
- `recoverySecretFileText` 전체와 한 줄 base64url은 32바이트로 해석하고, 잘린 파일·짧은 값·비정규 인코딩은 `recovery_secret_invalid`

`apps/client/test/key-backup-cli.test.ts`

- `backup key` 파일에 서버 토큰과 데이터 키 원문이 없고, 잘못된 복구 비밀은 `authentication_failed`
- `recovery export` 결과는 문서의 여러 줄 형식이고 stdout과 stderr에 비밀이 없다
- 기기 기록이 없거나 DPAPI가 실패하면 백업 파일을 만들지 않는다
- 이미 있는 목적지는 덮어쓰지 않는다

`apps/client/test/device-store-scripts.test.ts`

- 복구 파일 전체를 표준 입력으로 넣어도 데이터 키를 복원한다
- 이미 있는 `device-secrets.dpapi`는 덮어쓰지 않는다

`apps/client/test/failure-scenarios.test.ts`의 이벤트 백업은 목적지가 이미 있으면 `backup_destination_exists`이고 그 안의 파일을 지우지 않는다.

`apps/worker/test/print-token-hash.test.ts`

- base64url을 디코드한 바이트의 SHA-256이 `tokenHash`와 같다
- base64url 문자열 자체의 SHA-256과는 다르다
- 잘못된 인코딩은 `token_invalid`이고 토큰을 출력하지 않는다

`apps/client/test/seal.test.ts`의 식별자 불일치 테스트도 계속 실행한다.

## mock SecretStore

`apps/client/test/mock-secret-store.test.ts`

- 테스트 파일 안의 mock만 왕복한다
- 프로덕션 소스는 mock을 만들지 않는다

이 mock은 DPAPI가 아니다.

## Windows DPAPI

`apps/client/test/dpapi.integration.test.ts`

- 인자 배열에 `-NoProfile`이 있고 비밀값이 없다
- 이 PC의 CurrentUser DPAPI로 기기 기록을 저장하고 복원한다
- 디스크의 보호 파일에 데이터 키가 없다
- 평문 파일을 읽지 않고 실패한다

## Worker 계약

`apps/worker/test/api.test.ts`

- 저장, 중복 `event_id`, 다른 vault 거부
- 두 `project_id`가 한 페이지에 `server_seq` 순으로 함께 반환
- `limit=11` 거부
- `DELETE`는 405
- 65536바이트의 잘못된 JSON은 400, 65537바이트는 413이며 저장되지 않음
- `DB` 바인딩이 없을 때만 진입점이 `remote_store_not_configured`다. 로컬 D1 테스트는 `apps/worker/test/d1-api.test.ts`다.

`apps/worker/test/boundary.test.ts`

- protocol, core, worker 소스에 `node:` import가 없는지
- 클라이언트는 sqlite와 압축 모듈을 import하지 않는지. `node:sqlite`는 `apps/client/src/vault-db.ts`만 사용한다.

## 로컬 SQLite

`apps/client/test/vault-db.test.ts`

- 기본 경로는 `%LOCALAPPDATA%\CursorMemoryBridge`이며 테스트는 그 폴더를 만들지 않는다
- 소스 저장소와 클라우드 동기화 경로는 거부한다
- 한글·공백 임시 경로에서 재삽입, 격리, pending-key, 커서, 복원 완료 거부를 확인한다
- 민감한 평문 문자열이 DB와 WAL에 없다
- 읽기 전용 파일에 쓰면 `store_write_failed`이고 본문은 오류에 없다
- Hook 프로세스가 동시에 삽입하고 같은 이벤트를 다시 넣는다
- 로컬 저장 직후, ACK 직후, 다운로드 트랜잭션 중 프로세스를 종료한 뒤 WAL을 다시 연다
- 프로젝트 절대경로는 DPAPI 파일에만 있고 SQLite에는 없다

## Hook 수집

`apps/client/test/hook-collect.test.ts`

- junction, 대소문자, 끝 구분자가 같은 경로로 합쳐지고, 같은 remote URL만으로 다른 폴더가 합쳐지지 않는다
- remote URL의 사용자 이름과 비밀번호는 저장되지 않는다
- 등록하지 않은 프로젝트와 multi-root 모호성은 본문을 저장하지 않고 경고 코드를 남긴다
- 잘못된 JSON, 누락 필드, 중복, 별도 generation, 빈 대화 ID, 큰 입력, 한글 경로를 확인한다
- 비밀 패턴은 암호문 저장 전에 마스킹되고 SQLite 파일에 원문이 없다. 패턴 필터는 완전하지 않다
- PowerShell stdin으로 한글 프롬프트를 전달하면 `{"continue":true}`가 나오고 그 프롬프트가 암호문으로 저장된다
- 설치 계획은 기존 Hook을 유지하고 파일을 수정하지 않는다. 소유 명령은 절대 경로 `node.exe`와 `hook-entry.js`로 적는다

이 테스트의 프로젝트 등록은 메모리 SecretStore를 사용한다. PowerShell stdin 테스트만 실제 CurrentUser DPAPI로 기기 비밀과 경로 매핑을 저장한다. 두 결과를 같은 보호 수준으로 보지 않는다.

## 같은 계약

`test/vault-contract.test.ts`

- 클라이언트가 봉인한 envelope를 Worker 핸들러가 받는다
- 나중에 관측된 이벤트를 먼저 저장해도 다운로드 순서는 `server_seq`다
- 응답은 protocol의 list 스키마로 파싱하고, 클라이언트 키로 다시 연다

## 로컬 D1

`apps/worker/test/d1-api.test.ts`는 Wrangler `getPlatformProxy`의 D1 바인딩을 사용한다. `remoteBindings`는 꺼져 있고 상태는 임시 폴더에만 만든다. `MemoryVaultStore`로 이 테스트를 대체하지 않는다.

- 정상 저장, 같은 envelope의 재전송, 다른 vault 읽기·쓰기, 위조 `device_id`, revoke
- 같은 이벤트의 다른 내용, nonce 재사용, 병렬 업로드, 10개 페이지 경계
- SQL 조각이 들어간 쿼리, 큰 본문, `Content-Length`가 없는 스트림
- 테이블이 없을 때 500이며 `server_seq`가 없고 이벤트도 남지 않음
- 응답의 `served_by`에 로컬 D1 표시가 있음

인증 실패 카운터는 이 테스트 프로세스 안의 격리 카운터다. 전역 제한 테스트가 아니다.

## Windows 동기화

`apps/client/test/sync-engine.test.ts`

- 프로덕션 HTTP와 테스트 모드의 비루프백 HTTP를 거부한다
- ACK를 유실하거나 저장 후 소켓을 끊어도 같은 envelope를 다시 보내 한 행만 남긴다
- 중복 수신과 offline queue는 outbox를 성공으로 지우지 않거나, 같은 이벤트를 두 번 저장하지 않는다
- 401과 409는 대기 없이 사용자 조치 상태가 된다
- `quota_exceeded` 429는 다시 시도하지 않고 `user_action`에 남으며, outbox는 유지되고 다운로드는 계속된다
- `rate_limited` 429는 기존 backoff로 다시 시도한다
- 다른 vault가 만든 `server_seq` 공백은 `cursor_gap`이 아니다
- 서버 순번이 로컬 커서보다 뒤로 가면 커서를 유지하고 경고한다
- redirect 대상 서버에는 요청이 도착하지 않는다
- 동기화 프로세스를 저장 후 종료하면 outbox가 남고, 재실행하면 한 이벤트로 끝난다
- 두 프로세스가 동시에 올려도 서버 행은 하나다
- Windows mutex가 두 번째 프로세스를 막는다
- 자동 실행 스크립트는 승인 없이 스케줄러 작업을 만들지 않는다

## 로컬 MCP

`apps/client/test/mcp-memory.test.ts`는 `@modelcontextprotocol/client` 2.4.0으로 stdio 서버를 실제로 호출한다.

- 다른 프로젝트 본문은 고정된 `project_id` 밖으로 나가지 않는다
- 큰 출력은 잘리고, 과거 지시문은 참고 데이터 경고와 함께만 반환된다
- 서로 다른 기기의 체크포인트는 함께 표시된다
- 기록이 없으면 요약 완료로 말하지 않는다
- 다른 키의 이벤트는 복호화하지 않는다
- 서버 확인이 없으면 동기화가 오래되었다고 표시한다
- 체크포인트 revision과 현재 git commit이 다르면 경고하고 파일 본문은 반환하지 않는다
- 검색은 정규식을 실행하지 않고 평문 검색 DB를 만들지 않는다
- 최신 50개와 최신 200개 밖의 오래된 본문은 recall·search에 나오지 않고, 최신 본문은 나온다
- 출력이 길면 `truncated: true`이며 최신 체크포인트 본문은 남는다
- MCP 계획 명령은 원격 `url`과 `env`를 유지하고 파일을 수정하지 않는다. 깨진 JSON은 `mcp_plan_invalid`다

## 1단계 probe

루트 `test/hook-probe.test.ts`와 `test/mcp-probe.test.ts`는 계속 실행한다.

## 이 계획으로 확인하지 않는 것

이 자동 테스트가 증명하지 않는 범위다. 별도로 실행한 원격 배포와 PC B 확인은 `docs/STATUS.md`에 있다.

- Worker 스크립트를 workerd 격리 안에서 직접 실행하는 것. D1 바인딩은 로컬 workerd가 제공한다
- 원격 D1 생성, 배포, read replication
- Cursor 앱 안에서의 Hook 실행
- Node.js 24.22.3과 26.13.1
