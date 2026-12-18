# 구조

Cursor Memory Bridge(project noah)는 비공식 Windows 보조 도구다. 2단계 패키지는 데이터 계약과 그 계약을 쓰는 두 런타임을 나눈다.

## 패키지

| 패키지 | 런타임 | 의존 |
| --- | --- | --- |
| `packages/protocol` | Node 24와 Workers 모두에서 실행 가능한 순수 모듈 | `zod` 4.6.7 |
| `packages/core` | 같은 순수 모듈. 평문 준비, 크기 생략, 식별자 일치, checkpoint 출처 | `@noah/protocol` |
| `apps/client` | Windows의 Node.js 24.16.0 | protocol, core, `node:crypto` |
| `apps/worker` | Cloudflare Workers 타입과 Web `Request` | `@noah/protocol`만 |

npm workspaces가 이 네 패키지를 연결한다. 1단계 Hook·MCP probe는 루트 `src`와 `test`에 남아 있다. probe용 MCP SDK는 Worker 의존성이 아니다.

`packages/protocol`, `packages/core`, `apps/worker/src`는 `node:` 모듈을 import하지 않는다. Windows 클라이언트는 `node:crypto`로 봉인하고, 로컬 암호문 데이터베이스만 `node:sqlite`의 `DatabaseSync`를 사용한다.

## 런타임 차이

Worker의 D1은 비동기 `prepare().bind()`와 `batch()`다. Node의 `node:sqlite` `DatabaseSync`는 동기 API이고 릴리스 후보다. 저장소 포트 `VaultStore`는 그래서 Promise를 반환한다. `MemoryVaultStore`는 계약 시험용 메모리 저장소다. 로컬 D1 어댑터는 `apps/worker/src/d1-store.ts`다.

D1 정수는 JavaScript 안전 정수보다 넓다. API의 `server_seq`는 안전 정수만 허용한다.

Workers의 `TextDecoder` 타입은 `ignoreBOM`을 요구한다. Node 24 타입은 그렇지 않다. Worker 파서는 `{ fatal: true, ignoreBOM: false }`를 명시한다.

배포된 Worker 진입점과 `handleWorkerFetch`는 `DB` 또는 `REQUEST_GATE`가 없으면 `remote_store_not_configured`를 반환한다. `REQUEST_GATE`는 SQLite Durable Object `AccountRequestGate` 하나이고, 모든 위치가 같은 객체에서 요청 수를 센다. 카운터 갱신은 `blockConcurrencyWhile` 안에서 읽고 쓴다. 상한을 넘기거나 그 조회가 실패하면 D1을 호출하지 않는다. 바인딩이 있으면 D1에는 암호문 envelope만 저장한다. 배포 상태는 `docs/STATUS.md`에 있다. 스키마와 기기 등록은 `batch()`로 실행하고, 여러 await에 걸친 `BEGIN`이나 `INSERT OR REPLACE`는 쓰지 않는다.

로컬 테스트는 Wrangler 4.173.1의 `getPlatformProxy`로 workerd 1.20261208.1 안의 D1 바인딩을 연다. `remoteBindings`는 끄고, 임시 폴더에만 상태를 둔다. 이 로컬 바인딩의 `exec()`는 여러 줄 SQL을 한 문으로 받지 못하고 첫 줄에서 `incomplete input`이 났으므로, 스키마는 문장마다 `batch()`에 넣는다.

계약 테스트의 메모리 저장소는 Node.js 24.16.0의 Web `Request`로 실행한다. D1 테스트는 같은 핸들러를 로컬 D1 바인딩에 연결한다. Worker 스크립트 자체를 workerd 격리 안에서 실행하는 테스트는 아직 없다.

## 데이터 흐름

1. 클라이언트가 평문 이벤트를 검증한다.
2. UTF-8 canonical JSON이 32 KiB를 넘으면 생략 상태를 반환하고 암호문을 만들지 않는다.
3. 클라이언트가 envelope 식별자와 `schema_version`으로 AAD를 만들고 AES-256-GCM으로 봉인한다.
4. Worker는 envelope 스키마, vault 일치, 바이트 한도만 검사하고 `server_seq`를 부여한다.
5. 다른 PC는 `server_seq` 순서로 envelope를 받아 같은 AAD 규칙으로 연다.
6. 평문 식별자가 envelope와 다르면 그 평문은 성공 결과가 아니다.

vault 안의 서로 다른 `project_id`는 한 번의 `GET /v1/events`에 함께 나온다. 이 동작을 프로젝트별 격리라고 부르지 않는다.

## 로컬 저장

프로덕션 기본 디렉터리는 `%LOCALAPPDATA%\CursorMemoryBridge`다. 소스 저장소와 OneDrive, Dropbox, iCloud, Google Drive 같은 클라우드 동기화 폴더 안이면 데이터베이스를 만들지 않는다. 테스트는 임시 폴더만 연다.

SQLite 파일에는 암호문 envelope, 공개 식별자, 본문 SHA-256, Hook 중복 키, outbox, 다운로드 커서, 격리 이유 코드, 복원 상태가 있다. 평문 대화, 검색 인덱스, 복호화 키, 프로젝트 절대경로는 넣지 않는다. 절대경로 매핑은 같은 디렉터리의 DPAPI 파일 `path-map.dpapi`에 따로 둔다.

`journal_mode=WAL`, `synchronous=FULL`, `temp_store=MEMORY`, busy timeout 5초, 쓰기 재시도 5회를 사용한다. 이벤트와 outbox 삽입은 한 트랜잭션이고, 다운로드 페이지와 커서 갱신도 한 트랜잭션이다. outbox 행은 서버 ACK 전에 지우지 않는다. 복호화 실패는 `quarantine`, 모르는 `key_id`는 `pending_key`로 남으며 커서가 앞으로 가도 다시 처리할 수 있다. 격리나 pending 기록이 있으면 복원 상태를 `complete`로 바꾸지 않는다.

Hook 중복 키와 수집 경고 코드도 같은 데이터베이스에 둔다. 중복 키는 종류, 대화 식별자, generation 식별자, 정규화 본문의 digest다. 본문은 포함하지 않는다. 경고 행에는 이유 코드만 있다. 프로젝트 경로와 자격 증명을 제거한 remote URL은 DPAPI 경로 매핑에만 둔다.

이 저장소는 OS 관리자나 같은 Windows 사용자 권한의 악성 프로세스를 막지 못한다. `node:sqlite`는 여전히 릴리스 후보다.

## 빌드와 검사

TypeScript 6.0.3, strict, `NodeNext`다. ESLint 10.15.0과 typescript-eslint 8.75.0, `@eslint/js` 10.0.1을 쓴다. TypeScript 7.0.2는 typescript-eslint 8.75.0의 허용 범위 밖이라 잠그지 않았다. `@types/node`는 24.19.2다. Worker 타입은 `@cloudflare/workers-types` 5.20261114.1이다.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
npm test
```

`npm test`는 빌드, 타입 검사, lint, Node 테스트 러너를 순서대로 실행한다.
