# STATUS

일시: 2026-12-11

현재 단계: PC B 절차 문서 `docs/PC-B.md`를 추가했다. PC B 실행은 아직이다.

완료 상태: production Worker, sync, MCP, Windows Hook opt-in, PC A 작업 스케줄러, Durable Object `AccountRequestGate`가 배포되어 있다. 공개 호스트 이름, vault·key·device·project 식별자, D1 id, 토큰 해시는 이 문서에 적지 않는다. D1 id는 `apps/worker/wrangler.jsonc`의 production 설정에 있다. project id와 클라이언트 origin은 로컬 설정에만 있다.

## 1. 변경 파일

- `apps/worker/src/account-gate.ts`
- `apps/worker/src/entry.ts`
- `apps/worker/src/worker.ts`
- `apps/worker/src/http.ts`
- `apps/worker/src/index.ts`
- `apps/worker/wrangler.jsonc`
- `apps/worker/test/account-gate.test.ts`
- `apps/worker/test/d1-api.test.ts`
- `docs/DEPLOY.md`
- `docs/D1.md`
- `docs/LIMITATIONS.md`
- `docs/ARCHITECTURE.md`
- `docs/STATUS.md`
- `docs/PC-B.md`
- `README.md`

## 2. 구현 사항

- Cloudflare Rate Limiting 바인딩은 넣지 않았다. 그 바인딩은 위치마다 따로 세고, 한도를 넘길 수 있다.
- 계정 전체 상한은 SQLite Durable Object `AccountRequestGate` 하나다. 모든 요청은 이름 `account`로 같은 객체를 호출한다.
- 한도는 60초에 120요청, UTC 하루 20,000요청이다. 넘으면 `429` `{ "error": "rate_limited" }`와 `Retry-After`를 반환하고 D1을 호출하지 않는다.
- 상한 조회가 실패하거나 응답 형식이 아니면 `503` `{ "error": "store_failed" }`로 멈추고 D1을 호출하지 않는다.
- 배포된 진입점은 `DB` 또는 `REQUEST_GATE`가 없으면 `remote_store_not_configured`를 반환한다.
- 거부된 요청도 Worker 호출 1회로 남는다. 이 상한은 그 호출 자체를 무료로 만들지 않는다.
- `README.md`를 포트폴리오용으로 다시 썼다. 공개 호스트, 토큰, 복구 비밀, 기기·프로젝트 식별자는 넣지 않았다.
- `docs/PC-B.md`는 둘째 PC 순서를 적는다. 비밀값, 공개 호스트, vault·project 식별자는 넣지 않고 로컬 파일에서 읽게 했다. 이 순서는 실행하지 않았다.
- 이 PC의 npm은 12.2.3이다. Node.js 잠금은 24.16.0이고, `package-lock.json`의 lockfileVersion 3은 그대로다. `npm ls`에 버전 충돌은 없었다.

## 3. 실행한 명령과 실제 결과

- `npm test`는 빌드, 타입 검사, lint를 통과했다. 테스트 96개 중 95개가 통과했다.
- 실패한 1개는 `one Windows mutex blocks a second sync process`다. 실행 중인 `NoahMemoryBridgeSync`가 `Local\NoahMemoryBridgeSync`를 잡고 있어 테스트의 첫 프로세스가 잠금을 얻지 못했다. 스케줄러는 멈추지 않았다.
- 로컬 Worker 테스트는 서로 다른 인증 헤더 120회를 통과시킨 뒤 121회째를 `429`와 `Retry-After`로 거부했다.
- `wrangler deploy --env production`은 성공했다. Durable Object `AccountRequestGate`를 새로 만들었다. Worker 버전 식별자는 이 문서에 적지 않는다.
- 인증 없는 `/v1/sync-state`는 401이었다.

## 4. 남은 오류와 제약

- PC B 키 복원, 기기 등록, project link, PC B 스케줄러 미실행. 심각도 높음.
- 거부된 요청도 Workers 무료 요청 수에 포함된다. 하루 20,000건에서 D1 호출은 멈추지만, 그 뒤의 429도 Worker 호출이다.
- `getPlatformProxy`는 Worker 스크립트를 실행하지 않으므로 이 Durable Object를 그 프록시 안에서 실행하지 못한다. D1 테스트는 그 경고 뒤에도 통과했다.
- 스케줄러가 켜져 있으면 같은 mutex 테스트는 실패한다.
- 이 작업은 다음 로그온에도 시작된다. 한 번 실행된 watch는 약 24시간 뒤 그 프로세스에서 끝난다.
- GitHub 공개 전환은 하지 않았다. 과거 커밋에 운영 호스트와 식별자가 남아 있고, HEAD에서 지운 것은 그 이력을 지우지 않는다.

## 5. 다음 단계 진입 가능 여부

PC A의 계정 전체 요청 상한은 배포되었다. PC B 절차는 별도 승인 후에만 진행한다.
