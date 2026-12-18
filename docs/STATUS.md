# STATUS

일시: 2026-12-12

현재 단계: PC B에서 키 복원, 기기 등록, 프로젝트 연결, 양방향 동기화, 사용자 Hook·MCP, 로그온 작업 등록을 마쳤다. 2026-12-12에 그 로그온 작업을 이 세션에서 처음 시작했고, 대기 중이던 로컬 암호문을 서버로 올렸다. 작업 등록 내용(실행 파일, 인자, 트리거)은 바꾸지 않았다.

완료 상태: production Worker, sync, MCP, Windows Hook opt-in, PC A와 PC B의 작업 스케줄러, Durable Object `AccountRequestGate`가 있다. 공개 호스트 이름, vault·key·device·project 식별자, D1 id, 토큰 해시는 이 문서에 적지 않는다. D1 id는 gitignore된 `apps/worker/wrangler.production.local.jsonc`에만 있다. 커밋되는 `wrangler.jsonc`의 production `database_id`는 로컬 placeholder다. project id와 클라이언트 origin은 로컬 설정에만 있다. 상태 문서를 맞춘 뒤 같은 날짜에 `README.md`를 포트폴리오 문서로 다시 썼다. 영어 포트폴리오와 한국어 포트폴리오를 맨 위에 두고, 그 아래에 영어 기록과 한국어 기록을 두었다. 두 PC 확인 결과, 2026-11-15 자동 테스트와 물리 왕복의 차이, 남은 한계를 적었다. 공개 호스트, 토큰, 복구 비밀, vault·device·project 식별자는 넣지 않았다.

## 1. 변경 파일

앞선 PC B 문서 갱신에서는 Worker 코드와 `README.md`를 바꾸지 않았다. 2026-12-12 후속 확인에서도 코드, Hook, MCP, 작업 등록 내용은 바꾸지 않았고, 상태 문장만 고쳤다. 그 뒤 포트폴리오 작업에서 `README.md`와 이 상태 문장만 고쳤다. 코드, Hook, MCP, 작업 등록 내용은 바꾸지 않았다. 후속으로 고친 파일은 `docs/STATUS.md`, `docs/PC-B.md`, `docs/DEPLOY.md`, `docs/LIMITATIONS.md`, `docs/SYNC.md`, `docs/SECURITY-REVIEW.md`다.

- `docs/STATUS.md`
- `docs/PC-B.md`
- `docs/DEPLOY.md`
- `docs/LIMITATIONS.md`
- `docs/SYNC.md`
- `docs/SECURITY-REVIEW.md`
- `docs/RECOVERY.md`
- `docs/INSTALL.md`
- `docs/HOOKS.md`
- `docs/MCP.md`
- `docs/D1.md`
- `docs/API-COMPATIBILITY.md`
- `docs/TEST-PLAN.md`
- `docs/THREAT-MODEL.md`
- `docs/adr/0001-runtime-and-storage.md`
- `docs/DEVELOPMENT.md`

## 2. 구현 사항

- Cloudflare Rate Limiting 바인딩은 넣지 않았다. 그 바인딩은 위치마다 따로 세고, 한도를 넘길 수 있다.
- 계정 전체 상한은 SQLite Durable Object `AccountRequestGate` 하나다. 모든 요청은 이름 `account`로 같은 객체를 호출한다.
- 한도는 60초에 120요청, UTC 하루 20,000요청이다. 넘으면 `429` `{ "error": "rate_limited" }`와 `Retry-After`를 반환하고 D1을 호출하지 않는다.
- 상한 조회가 실패하거나 응답 형식이 아니면 `503` `{ "error": "store_failed" }`로 멈추고 D1을 호출하지 않는다.
- 배포된 진입점은 `DB` 또는 `REQUEST_GATE`가 없으면 `remote_store_not_configured`를 반환한다.
- 거부된 요청도 Worker 호출 1회로 남는다. 이 상한은 그 호출 자체를 무료로 만들지 않는다.
- `README.md`를 포트폴리오용으로 다시 썼다. 공개 호스트, 토큰, 복구 비밀, 기기·프로젝트 식별자는 넣지 않았다.
- 2026-12-12 후속 README는 PC B 키 복원, 원격 SQL 기기 등록, `project link`, 양방향 동기화, Hook·MCP, 로그온 작업의 첫 실행을 현재 상태로 적는다. PC B 미실행으로 남아 있던 문장은 뺐다. 새 Windows 계정 복원과 GitHub 공개 전환은 하지 않은 채로 적었다.
- `docs/PC-B.md`는 둘째 PC 순서를 적는다. 비밀값, 공개 호스트, vault·project 식별자는 넣지 않고 로컬 파일에서 읽게 했다.
- PC A의 npm은 12.2.3이다. Node.js 잠금은 24.16.0이고, `package-lock.json`의 lockfileVersion 3은 그대로다. `npm ls`에 버전 충돌은 없었다.
- 2026-12-12에 PC B 절차를 실행했다. 자세한 결과와 이번 문서 갱신은 아래 3절과 4절에 있다.
- 같은 날 높음 항목을 고쳤다. `cross-spawn`은 루트 `overrides`로 7.1.2다. `wrangler`는 4.173.1이고, 그 트리는 `ws` 8.23.1과 `workerd` 1.20261208.1을 쓴다. `allowScripts`는 그 `workerd` 버전만 허용한다. 7.1.0은 Windows 명령 주입 권고의 남은 범위에 들어 있어 7.1.2로 올렸다.
- production D1 식별자는 gitignore된 `apps/worker/wrangler.production.local.jsonc`로 옮겼다. 커밋되는 `wrangler.jsonc`의 production `database_id`는 로컬 placeholder다. 원격 배포와 Git 이력 재작성은 하지 않았다.

## 3. 실행한 명령과 실제 결과

- `npm test`는 빌드, 타입 검사, lint를 통과했다. 테스트 96개 중 95개가 통과했다.
- 실패한 1개는 `one Windows mutex blocks a second sync process`다. 실행 중인 `NoahMemoryBridgeSync`가 `Local\NoahMemoryBridgeSync`를 잡고 있어 테스트의 첫 프로세스가 잠금을 얻지 못했다. 스케줄러는 멈추지 않았다.
- 로컬 Worker 테스트는 서로 다른 인증 헤더 120회를 통과시킨 뒤 121회째를 `429`와 `Retry-After`로 거부했다.
- `wrangler deploy --env production`은 성공했다. Durable Object `AccountRequestGate`를 새로 만들었다. Worker 버전 식별자는 이 문서에 적지 않는다.
- 인증 없는 `/v1/sync-state`는 401이었다.
- 2026-12-12 보안 수정 뒤 `npm install`은 끝났다. 설치 스크립트 거부는 없었다. `npm audit`는 moderate 7건이고 high와 critical은 0건이었다.
- 같은 시점의 `npm test`는 빌드, 타입 검사, lint를 통과했다. 테스트 96개 중 95개가 통과했다. 실패한 1건은 다시 `one Windows mutex blocks a second sync process`다. 첫 프로세스가 8초 안에 `acquired`를 출력하지 못했다. 스케줄러는 멈추지 않았다.
- 새 `workerd`는 로컬 프록시에서 `AccountRequestGate` 클래스가 Worker export에 없다는 경고를 냈다. 그 경고 뒤 D1 테스트는 통과했다.

2026-12-12 PC B에서 실행한 결과:

- Windows 11 Home 10.0.26300, PowerShell 5.1.26100.10068, Node.js v24.16.0, npm 11.13.0이었다. `npm ci`와 `npm run build`는 끝났다. 이 PC에서 `npm test`는 실행하지 않았다.
- 키 백업과 복구 파일로 로컬 기기 저장을 만들었다. 복원 종료 코드는 0이고 stderr는 `token_file_is_plaintext`였다. 데이터 키만 PC A와 같다.
- PC B의 `wrangler whoami`는 로그인되어 있지 않았다. 토큰 해시는 `token_invalid`가 아니었다. 원격 기기 SQL은 PC A에서 실행했고, 사용자는 성공했다고 알렸다. 그 뒤 PC B `sync once`는 401이 아니었다. 평문 토큰 파일은 그 동기화 뒤에 지웠다.
- `project register`는 하지 않았다. 내려받은 기록의 프로젝트가 하나여서 그 식별자를 이 PC 경로에 `project link`했다.
- production origin은 저장소 이력에 있던 Worker 주소 하나를 로컬 sync 설정에 저장했다. 첫 `sync once`는 `unsent` 0, `aligned_with_last_check` true, 격리 0, pending key 0이었다.
- PC B checkpoint를 올린 뒤 `sync once`는 업로드 ACK가 있고 `unsent` 0이었다. PC A는 그 문장을 `memory_search`로 찾았다고 알렸다. 이 PC는 PC A의 검색 화면을 직접 보지 않았다.
- 사용자 `hooks.json`과 `mcp.json`을 계획 결과로 썼다. 저장소의 `.cursor/hooks.json`과 `.cursor/mcp.json`은 없다. Cursor 재시작 뒤 새 프롬프트가 로컬 암호문으로 남았고, MCP `memory_search`가 그 프롬프트를 찾았다. `memory_status`는 이 프로젝트에 연결되어 있었다. 이어서 `sync once`도 `unsent` 0, `aligned_with_last_check` true였다.
- `NoahMemoryBridgeSync`를 등록했다. 등록 직후 상태는 Ready, 트리거는 현재 사용자 로그온, 실행 파일은 `node.exe`, 인자는 `sync watch`와 저장 디렉터리다. 토큰은 인자에 없다. 등록한 시점에는 작업을 시작하지 않았다.
- 2026-12-12 같은 세션에서 그 작업을 시작했다. 시작 전 마지막 실행 시각은 없었고 마지막 결과는 한 번도 실행되지 않은 상태였다. 수집 경고는 0건, 업로드 시도는 0, 미전송은 18건이었다. 시작 뒤 작업 상태는 Running이고 `sync watch` 프로세스는 1개다. 동기화 종료 시 미전송은 0, `aligned_with_last_check`는 true, 서버 순번은 136이었다. 격리와 pending key는 0이다.

## 4. 남은 오류와 제약

- PC B 로그온 작업은 이 세션에서 실행 중이다. 트리거는 여전히 로그온 한 번뿐이다. watch는 약 24시간 뒤 그 프로세스에서 끝나고, 절전 해제만으로는 다시 시작하지 않는다. 그 뒤 다음 로그온 전까지는 Hook이 로컬에만 남긴다. 심각도 중간.
- 거부된 요청도 Workers 무료 요청 수에 포함된다. 하루 20,000건에서 D1 호출은 멈추지만, 그 뒤의 429도 Worker 호출이다.
- `getPlatformProxy`는 Worker 스크립트를 실행하지 않으므로 이 Durable Object를 그 프록시 안에서 실행하지 못한다. D1 테스트는 그 경고 뒤에도 통과했다.
- 스케줄러가 켜져 있으면 같은 mutex 테스트는 실패한다.
- 이 작업은 다음 로그온에도 시작된다. 한 번 실행된 watch는 약 24시간 뒤 그 프로세스에서 끝난다.
- GitHub 공개 전환은 하지 않았다. 운영 호스트와 식별자는 이 저장소 이력에서 지웠다. 예전 clone은 pull로 잇지 않고 새 이력으로 맞춘다.

## 5. 다음 단계 진입 가능 여부

PC A와 PC B의 승인된 연결 절차는 실행했다. PC B의 `NoahMemoryBridgeSync`는 이 세션에서 처음 실행되어 미전송을 비웠다. PC A는 자기 로컬 저장을 다시 받아야 그 문장을 검색할 수 있다. 새 Windows 계정 복원과 GitHub 공개 전환은 하지 않았다. 원격 스키마 변경, Cursor 설정 변경, 작업 스케줄러 등록 변경은 새 승인 없이 반복하지 않는다.

## 6. 2026-12-12 마감

- `AccountRequestGate.check`는 `blockConcurrencyWhile` 안에서 카운터를 읽고 저장한다.
- `handleWorkerFetch`는 `DB` 또는 `REQUEST_GATE`가 없으면 `503` `remote_store_not_configured`를 반환하고 D1을 호출하지 않는다. D1 테스트는 허용 스텁을 넘긴다.
- 고정 버전: `cross-spawn` 7.1.2, `wrangler` 4.173.1, `ws` 8.23.1, `workerd` 1.20261208.1, `typescript-eslint` 8.75.0, `minimatch` 11.0.12. `npm audit`는 취약점 0건이었다.
- 같은 시점 `npm test`는 빌드, 타입 검사, lint를 통과했다. 테스트 96개 중 95개가 통과했다. 실패한 1건은 `one Windows mutex blocks a second sync process`다. 첫 프로세스가 8초 안에 `acquired`를 출력하지 못했다. 스케줄러는 멈추지 않았다.
- HEAD의 `wrangler.jsonc`는 placeholder `database_id`만 가진다. `workers.dev`의 구체 주소는 이 이력에 없다. 원격 id 파일은 gitignore된다. 운영 주소와 식별자는 이 저장소 이력에서 지웠다. 예전 clone은 새 이력으로 맞춘다. 원격 배포와 공개 전환은 하지 않았다.
- `README.md`는 위 사실로 영어와 한국어를 맞췄다. 그 파일의 UUID는 placeholder 둘뿐이고, 구체 호스트와 토큰 원문은 없다. `Bearer`는 토큰 종류를 가리키는 단어다.
- 이 기록을 저장한 뒤 `shutdown /s /f /t 60`으로 이 PC를 종료한다.
