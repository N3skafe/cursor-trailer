# API 호환성

확인 날짜: 2026-11-15

Cursor Memory Bridge(project noah)의 1단계 스파이크다. 이 저장소는 Cursor 공식 제품이 아니다. 아래 스키마는 공식 문서와 이 PC에 설치된 패키지에서 확인했다. Cursor 앱에 probe를 연결한 결과는 아니다.

## 이 PC에서 확인한 환경

| 항목 | 결과 |
| --- | --- |
| OS | Windows 11 Home, 64비트, 버전 10.0.26200. CIM `Caption` 기준이다. |
| 레지스트리 `ProductName` | `Windows 10 Home`. `DisplayVersion`은 25H2, `CurrentBuild`는 26200, `UBR`은 9974다. |
| PowerShell | 5.1.26100.9818, Desktop |
| Node.js | 24.16.0. `C:\Program Files\nodejs\node.exe` |
| npm | 12.2.3. 2026-11-15에는 12.0.2였다. `engines`는 Node.js만 잠그므로 두 npm이 같은 lockfile을 설치한다. |
| Node 모듈 ABI | 137 |
| OpenSSL | 3.5.6 |
| 번들 SQLite | 3.53.0 |
| Cursor | 3.29.15, x64. `cursor --version`과 `Cursor.exe` 파일 버전이 같다. 커밋 `86776fcb52ca505783155631089b65d646f9b030` |

Cursor 버전을 다시 확인하는 명령:

```powershell
(Get-Item -LiteralPath "$env:LOCALAPPDATA\Programs\cursor\Cursor.exe").VersionInfo.ProductVersion
cursor --version
```

두 번째 명령은 Cursor의 `cursor.cmd`가 PATH에 있을 때 동작한다. 이 PC에서는 파일 버전과 같은 `3.29.15`를 출력했다.

선택한 Node.js와 패키지 잠금은 `docs/adr/0001-runtime-and-storage.md`에 있다.

## 확인한 공식 주소

요청한 주소는 모두 열려 있었다. D1의 용량 한도는 Workers 한도 페이지에 없고, 공식 D1 문서 안의 현재 주소로 확인했다.

| 문서 | 주소 | 상태 |
| --- | --- | --- |
| Cursor Hooks | https://cursor.com/docs/hooks | 요청 주소 유지 |
| Cursor MCP | https://cursor.com/docs/context/mcp | 요청 주소 유지 |
| D1 Database API | https://developers.cloudflare.com/d1/worker-api/d1-database/ | 요청 주소 유지 |
| Workers limits | https://developers.cloudflare.com/workers/platform/limits/ | 요청 주소 유지. 페이지 표기 갱신일 2026-11-13 |
| D1 limits | https://developers.cloudflare.com/d1/platform/limits/ | 현재 주소. 페이지 표기 갱신일 2026-10-30 |
| Node.js crypto | https://nodejs.org/api/crypto.html | 요청 주소 유지. 모듈 Stability 2 |
| Node.js 24 SQLite | https://nodejs.org/docs/latest-v24.x/api/sqlite.html | 24.22.3 문서. 실행 바이너리는 24.16.0 |
| Node.js 26 SQLite | https://nodejs.org/api/sqlite.html | 26.13.1 문서. 이 PC에는 설치되지 않음 |
| MCP TypeScript SDK | https://github.com/modelcontextprotocol/typescript-sdk | 설치 버전 2.4.0 |

## Node.js SQLite

24.x 문서의 이력은 v24.15.0에서 SQLite가 릴리스 후보가 되었다고 적는다. v22.13.0과 v23.4.0부터 `--experimental-sqlite` 없이 불러오며, 그때는 아직 실험 기능이었다. 26.13.1 문서의 표기는 Stability 1.2, Release candidate다.

24.16.0에서 `require("node:sqlite")`의 export는 `DatabaseSync`, `StatementSync`, `Session`, `backup`, `constants`다. 표준 오류에는 실험 경고가 없었다. 메모리 데이터베이스에 한 행을 넣고 읽는 호출은 성공했다.

26.13.1 문서는 클래스 이름을 `Database`로 두고 `DatabaseSync`를 호환 별칭으로 설명한다. 24.22.3 문서는 여전히 `DatabaseSync`다. 이 저장소의 잠금 런타임은 24.16.0이므로 이후 코드는 `DatabaseSync`를 본다.

제품 파일을 열 때 유지할 옵션은 ADR 0001에 적었다. 이 스파이크는 그 파일을 만들지 않는다.

`better-sqlite3` 13.2.0은 임시 디렉터리에서 Windows 설치와 `SELECT 1`에 성공했다. 그 패키지의 SQLite는 3.54.1이었다. 프로젝트에는 추가하지 않았다. 13.0.x의 Windows node-gyp 실패 이슈는 이 PC에서 재현하지 않았다.

## Node.js crypto

`node:crypto` 모듈은 Stability 2다. 이 PC에서 `aes-256-gcm`은 `crypto.getCiphers()`에 있고, `createCipheriv`, `randomBytes`, `hkdf`, `hkdfSync`는 함수다.

이후 암호화는 이 안정 API로 제한한다.

- 암호문은 `createCipheriv("aes-256-gcm", ...)`와 대응되는 `createDecipheriv`로 만든다.
- GCM 인증 태그는 문서 기본값 16바이트를 사용한다.
- 키와 IV는 `randomBytes`로 만든다. 문자열 비밀번호를 암호 키로 넘기지 않는다.
- 키 파생이 필요하면 `hkdf` 또는 `hkdfSync`를 사용한다.
- `createCipher`처럼 비밀번호로 키를 만드는 구 API는 사용하지 않는다.
- `createMac`과 `getMacs`는 Stability 1.2다. 사용하지 않는다.

이 단계에서는 암호 함수를 호출해 키를 만들지 않았다. Windows CurrentUser DPAPI는 `node:crypto`에 없다. DPAPI 보호는 이후 단계의 별도 구현이며, 실패하면 평문 저장으로 대체하지 않는다.

## Cursor Hooks

문서 기준 명령 훅은 stdin으로 JSON을 받고 stdout으로 JSON을 돌려준다. Windows 데스크톱은 훅 명령을 PowerShell로 실행하고, PowerShell 스크립트는 `$input`, 그 외 프로그램은 stdin으로 읽는다. 프로젝트 훅은 프로젝트 루트에서 실행된다.

종료 코드 `0`은 성공이다. 종료 코드 `2`는 동작을 막는다. 다른 종료 코드는 기본적으로 실패 후 허용이다. 권한 훅이 아닌 훅의 잘못된 JSON이 제출을 막는지 이 문서만으로 확정하지 못했다. probe는 처리할 수 있는 입력과 잘못된 입력 모두 종료 코드 0과 JSON 객체를 출력한다.

공통 입력 필드는 `conversation_id`, `generation_id`, `model`, 선택적 `model_id`, 선택적 `model_params`, `hook_event_name`, `cursor_version`, `workspace_roots`, `user_email`, `transcript_path`다.

### beforeSubmitPrompt

추가 입력은 `prompt` 문자열과 `attachments` 배열이다. 첨부 항목은 `type`이 `file` 또는 `rule`이고 `file_path`를 가진다.

문서의 출력 스키마는 다음과 같다.

| 필드 | 타입 | 의미 |
| --- | --- | --- |
| `continue` | boolean | 제출을 계속할지 여부 |
| `user_message` | 선택적 string | 제출을 막을 때 사용자에게 보이는 메시지 |

probe의 정상 허용 응답은 이 스키마의 `continue: true`만 담는다. `user_message`는 넣지 않는다.

```json
{"continue":true}
```

### afterAgentResponse

추가 입력은 `text`다. 문서에는 출력 필드가 없다. probe는 `{}`를 출력한다.

### stop

추가 입력은 `status`(`completed`, `aborted`, `error`)와 `loop_count`다. 선택적 출력 `followup_message`가 비어 있지 않으면 Cursor가 다음 사용자 메시지로 자동 제출한다. 기본 반복 한도는 스크립트당 5이고 `loop_limit`로 바꾼다.

probe는 `followup_message`를 만들지 않는다. 출력은 `{}`다.

### sessionStart

새 composer 대화가 만들어질 때 호출된다. 문서는 이 훅을 fire-and-forget으로 설명한다. 에이전트 루프는 응답을 기다리거나 차단 응답을 적용하지 않는다. `continue: false`여도 세션 생성은 막히지 않는다.

추가 입력은 `session_id`, `is_background_agent`, 선택적 `composer_mode`다. 출력은 선택적 `env`와 `additional_context`다.

probe는 환경을 바꾸거나 대화 맥락을 주입하지 않는다. 출력은 `{}`이고 프로세스는 그 객체를 쓴 뒤 종료한다. 클라우드 에이전트는 `sessionStart`를 실행하지 않는다. 이 프로젝트의 대상은 로컬 Windows 데스크톱이다. 클라우드 에이전트에서 세션 시작 훅이 동작한다고 보지 않는다.

### 등록하지 않는 훅

`afterAgentThought`는 등록하지 않는다. 문서의 입력은 `text`와 선택적 `duration_ms`이고, 출력 필드는 없다. probe가 그 이벤트를 받아도 생각 본문을 저장하지 않고 `registered: false`와 `{}`만 낸다.

`transcript_path`와 `CURSOR_TRANSCRIPT_PATH`가 가리키는 파일은 열지 않는다. 진단의 `transcript_opened`는 `false`다.

### probe 동작

`src/hook-probe.ts`는 stdout에 프로토콜 JSON 한 줄만 쓴다. 진단은 필드 존재 여부, 타입, 길이만 담으며 문자열 값은 넣지 않는다. `user_email`, 첨부 경로, 인증정보, 프롬프트와 응답 본문은 진단에 남기지 않는다. 기본 진단은 stderr다. `NOAH_HOOK_DIAG_FILE`이 있으면 같은 JSON을 그 파일에 쓰고 stderr에는 쓰지 않는다.

잘못된 JSON의 구문 오류 문장은 출력하지 않는다. 오류 코드만 `invalid_json`, `empty_input`, `invalid_input`, `probe_failed` 중 하나로 남긴다.

이 PC의 PowerShell 5.1에서 픽스처 파이프와 한글이 포함된 한 줄 JSON 파이프는 `beforeSubmitPrompt`로 해석되었고, 본문과 경로는 stderr에 없었다. 이 확인은 Cursor가 훅을 띄운 결과가 아니다.

## Cursor MCP

문서의 로컬 전송은 `stdio`다. `mcp.json`의 stdio 항목은 문서의 필드 표에서 `type`과 `command`가 필수다. `args`, `env`, `envFile`은 선택이다. 프로젝트 파일은 `.cursor/mcp.json`, 사용자 파일은 `~/.cursor/mcp.json`이다. 값 치환에는 `${workspaceFolder}`, `${env:NAME}`, `${userHome}` 등이 있다.

공식 TypeScript SDK의 현재 서버·클라이언트 패키지는 `@modelcontextprotocol/server`와 `@modelcontextprotocol/client`다. npm에서 확인한 버전은 2.4.0이고, Node.js 엔진은 `>=20`이다. 예전 단일 패키지 `@modelcontextprotocol/sdk`는 v1 라인이다. 이 저장소는 v1을 설치하지 않았다.

설치한 2.4.0 타입 정의에서 확인한 호출은 다음과 같다.

- 서버: `serveStdio(factory)`와 `McpServer.registerTool(name, config, callback)`
- 클라이언트: `new Client({ name, version })`, `StdioClientTransport`, `connect`, `listTools`, `callTool`, `close`

stdio 문서는 stdout을 JSON-RPC 채널로 두고 일반 로그는 stderr에 쓰라고 한다. probe 서버는 stdout과 stderr 모두에 일반 로그를 쓰지 않는다. 테스트는 SDK 클라이언트가 자식 프로세스를 띄워 `memory_probe`를 호출했다. 대화형 `npx @modelcontextprotocol/inspector`는 실행하지 않았다.

도구는 `memory_probe` 하나다. 입력 `{ "probe": "memory-bridge-spike" }`의 출력 본문은 `memory_probe_ok`다. 다른 문자열은 `memory_probe_rejected`이며 입력값을 응답에 다시 넣지 않는다. 이 도구는 대화를 읽거나 저장하지 않는다. 도구 설명에는 호스트가 결과를 모델 입력에 넣을 수 있다고 적혀 있다.

2026-11-15 스파이크에서는 Cursor의 MCP 설정 파일을 만들지 않았다. 문서상 Cursor는 MCP 도구 실행 전에 승인을 묻는다. 그 승인 창은 여기서 확인하지 않았다. 이후 PC A와 PC B의 사용자 `mcp.json`은 승인 뒤 작성했고, PC B는 재시작 후 `memory_search`로 방금 저장한 프롬프트를 찾았다. 최신 상태는 `docs/STATUS.md`다.

## D1과 Workers

D1 바인딩에서 확인한 메서드는 `prepare`, `batch`, `exec`, `withSession`, `dump`다. `dump`는 D1 알파 시기에 만든 데이터베이스에서만 동작한다고 문서가 적는다. 로컬 Worker는 `prepare().bind()` 뒤 `run`, `all`, `first`와 `batch`, `exec`를 호출한다. `withSession`과 `dump`는 호출하지 않는다. 이 호환성 확인에서는 원격 D1을 만들지 않았다. 이후 PC A 배포 상태는 `docs/STATUS.md`에 있다.

이후 구현에 영향을 주는 한도:

| 한도 | 값 | 출처 |
| --- | --- | --- |
| D1 데이터베이스 크기 | Free 500 MB, Paid 10 GB | D1 limits |
| 문자열, BLOB, 행 크기 | 2,000,000바이트 | D1 limits |
| SQL 문 길이 | 100,000바이트 | D1 limits |
| 바인딩 매개변수 | 쿼리당 100개 | D1 limits |
| SQL 실행 시간 | 30초 | D1 limits |
| 쿼리 결과 | 50 MB | D1 limits |
| Worker 호출당 D1 쿼리 | Free 50, Paid 1,000. `batch()`는 한 쿼리로 계산 | D1 limits |
| Worker 메모리 | isolate당 128 MB | Workers limits |
| Worker CPU | Free 요청당 10 ms, Paid 최대 5분, 기본 30초 | Workers limits |
| 동시 연결 | 호출당 헤더 대기 6개. D1도 이 한도에 포함 | Workers limits, D1 limits |
| Worker 크기 | 비압축 64 MiB | Workers limits |
| 서브리퀘스트 | Free 50, Paid 기본 10,000 | Workers limits |

암호문 한 행은 2 MB를 넘길 수 없다. 그 분할은 아직 구현하지 않는다. Worker는 복호화 키를 받지 않는다.

## 아직 확인하지 않은 것

2026-11-15 스파이크 기준으로 확인하지 않은 항목이다. 이후 배포와 PC B 실행은 `docs/STATUS.md`에 있다.

- Cursor 3.29.15가 2026-11-15 문서의 훅 스키마와 같은 필드를 보내는지. 이 문서의 probe를 Cursor 앱이 실행하는지는 여전히 확인하지 않았다. PC B는 probe가 아니라 `hook-entry.js`로 프롬프트를 저장했다.
- Cursor가 저장소의 `.cursor/mcp.json`으로 probe 서버를 띄우는지. 그 파일은 만들지 않았다. 사용자 `mcp.json`의 `noah-memory-bridge`는 PC B에서 도구 호출에 성공했다.
- Node.js 24.22.3과 26.13.1에서 probe가 동작하는지
- 2026-11-15 시점의 원격 D1 쿼리와 Workers 배포. 이후 production 배포는 끝났다.
- 2026-11-15 시점의 DPAPI 호출. 이후 클라이언트 테스트와 PC B 복원에서 CurrentUser DPAPI를 사용했다.
