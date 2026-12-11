# ADR 0001: 런타임과 저장소

- 상태: 스파이크에서 채택. 이후 원격 배포와 PC B 실행은 이 결정을 바꾸지 않으며 `docs/STATUS.md`에 있다.
- 날짜: 2026-11-15
- 프로젝트: Cursor Memory Bridge (project noah). 비공식 보조 도구다.

## 맥락

두 대의 Windows 11 PC에서 작업 맥락을 이어받는 도구의 첫 실행 기반을 고른다. 서버 저장소는 Cloudflare D1이고 암호문만 둔다. 이 단계에서는 Workers를 배포하지 않고 D1을 만들지 않는다.

로컬 SQLite는 아직 제품 데이터베이스로 열지 않는다. 초기 버전은 평문 영속 캐시를 만들지 않고, 검색이 필요해지면 암호문을 로컬 메모리에서 복호화한다.

## 결정

### 런타임

이 환경에서 실행하고 잠글 Node.js 버전은 **24.16.0**이다. 릴리스 라인 24.x Krypton은 2026-11-15 기준 Maintenance LTS이고, 지원 종료일은 2028-04-30이다.

`package.json`의 `engines.node`는 `24.16.0`이다. 패키지 잠금 파일은 `package-lock.json`이다.

같은 날 확인한 다른 지원 버전은 잠그지 않는다.

| 버전 | 상태 | 이 PC에서 실행 |
| --- | --- | --- |
| 24.16.0 | 설치된 Maintenance LTS 패치 | 예. probe와 테스트를 이 버전으로 실행했다. |
| 24.22.3 | `https://nodejs.org/dist/latest-v24.x/` 의 24.x 최신 패치. 색인 시각 2026-11-11 | 아니오 |
| 26.13.1 | Active LTS Lithium. `https://nodejs.org/dist/latest-v26.x/` | 아니오 |

시스템 Node.js를 바꾸지 않았다. 24.22.3이나 26.13.1로 옮기려면 그 바이너리로 probe를 다시 실행한 뒤 ADR을 갱신한다.

### 직접 의존성

| 패키지 | 잠금 버전 | 역할 |
| --- | --- | --- |
| `@modelcontextprotocol/server` | 2.4.0 | stdio MCP 서버 |
| `@modelcontextprotocol/client` | 2.4.0 | probe 호출 테스트 |
| `zod` | 4.6.7 | 서버 패키지가 요구하는 스키마 라이브러리. 도구 입력 스키마에 직접 사용한다. |

`@modelcontextprotocol/core` 2.4.0은 위 두 패키지의 잠긴 전달 의존성이다. `better-sqlite3`와 Wrangler는 의존성에 넣지 않았다.

### 원격 저장소

원격 저장소는 Cloudflare **D1**이다. Worker 바인딩의 `prepare().bind()`와 `batch()`를 이후 구현의 기본 쿼리 경로로 둔다. `exec()`는 바인딩이 없어 유지보수 쿼리에만 쓴다. 서버는 암호문만 저장하고 복호화, 요약, 벡터 검색을 하지 않는다.

이 결정을 채택할 때 D1 데이터베이스와 Worker는 만들지 않았다. 이후 승인된 원격 생성과 배포는 `docs/STATUS.md`에 있다.

### 로컬 SQLite

이후 단계에서 로컬 암호문 인덱스가 필요하면 Node.js 24.16.0에 포함된 **`node:sqlite`** 를 쓴다.

- 이 PC의 `process.versions.sqlite`는 **3.53.0**이다.
- 이 버전의 export는 `DatabaseSync`, `StatementSync`, `Session`, `backup`, `constants`다.
- 제품 코드는 `DatabaseSync`를 기준으로 작성한다. Node.js 26 문서는 클래스 이름을 `Database`로 바꾸고 `DatabaseSync`를 호환용 별칭으로 두므로, 26으로 올리기 전에 API를 다시 확인한다.

`node:sqlite`는 Node.js 24.15.0부터 릴리스 후보이고, Node.js 26.13.1 문서의 안정성 표기는 Stability 1.2다. 안정(Stability 2) API가 아니다. 이 스파이크는 제품 데이터베이스 파일을 만들지 않는다. 안정성 표기가 바뀌기 전에 스키마를 고정하지 않는다.

비교 대상 `better-sqlite3` **13.2.0**(번들 SQLite 3.54.1)은 임시 디렉터리에서 설치와 메모리 쿼리에 성공했다. 프로젝트 의존성에는 넣지 않았다. 선택 이유는 `node:sqlite`가 잠근 Node.js 안에 있고 네이티브 추가 모듈 없이 이 PC에서 열렸기 때문이다. `better-sqlite3` 13.0.x에는 Windows에서 node-gyp가 실행되며 Python이 없으면 설치가 실패한다는 공개 이슈가 있다. 13.2.0은 이 PC에서 실패하지 않았으므로, `node:sqlite`를 포기할 때의 대안으로 ADR에 버전만 남긴다.

이후 로컬 파일을 열 때 사용할 옵션은 다음과 같다.

- `--experimental-sqlite`는 Node.js 22.13.0 및 23.4.0 이후 필요 없다. 24.16.0에서 모듈을 불러올 때 실험 경고는 출력되지 않았다.
- `defensive`는 24.14.0부터 기본값 `true`다. 끄지 않는다.
- `allowExtension` 기본값 `false`를 유지한다.
- `enableForeignKeyConstraints` 기본값 `true`를 유지한다.
- `readBigInts` 기본값 `false`다. 안전한 정수 범위를 넘는 정수를 저장하게 되면 `true`로 켠다.
- `timeout` 기본값 `0`은 파일 데이터베이스를 여러 프로세스가 쓸 때 즉시 잠금 오류가 난다. 파일을 공유하는 단계에서 대기 시간을 명시한다.

## 결과

- probe와 테스트는 Node.js 24.16.0에서 실행한다.
- MCP SDK와 zod 버전은 잠금 파일이 고정한다.
- 이 결정 시점의 D1은 원격 자원이 없었다. 이후 원격 자원은 `docs/STATUS.md`에 있다.
- 이 결정 시점에는 로컬 SQLite 제품 스키마를 다음 단계로 미뤘다. 이후 클라이언트는 `node:sqlite`를 사용한다.
- 이 결정 시점에는 암호 구현을 하지 않았다. 이후 암호는 `node:crypto`의 안정 API만 사용한다. 자세한 범위는 `docs/API-COMPATIBILITY.md`에 있다.

## 근거로 본 문서

- https://github.com/nodejs/release
- https://nodejs.org/en/about/previous-releases
- https://nodejs.org/dist/latest-v24.x/
- https://nodejs.org/dist/latest-v26.x/
- https://nodejs.org/docs/latest-v24.x/api/sqlite.html
- https://nodejs.org/api/sqlite.html
- https://www.npmjs.com/package/better-sqlite3
- https://github.com/WiseLibs/better-sqlite3/releases/tag/v13.2.0
- https://github.com/WiseLibs/better-sqlite3/issues/1503
- https://github.com/WiseLibs/better-sqlite3/issues/1516
