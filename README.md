# Cursor Memory Bridge (project noah)

Windows 11 PC 두 대 사이에서 Cursor 작업 맥락을 이어받는 비공식 보조 도구다. Cursor 공식 제품이 아니며, 공식 기능으로 읽히는 표현을 쓰지 않는다.

한 PC를 종료한 뒤 다른 PC에서 이전 목표, 결정, 최근 요청과 응답, 막힌 점, 다음 행동을 복원하는 것이 목표다. Git 커밋, 수동 Markdown, ZIP 전달은 쓰지 않는다. 서버는 암호문만 저장하고, 평문 요약이나 벡터 검색, 복호화를 하지 않는다.

## 구현한 범위

데이터 계약은 `packages/protocol`, 평문 준비와 식별자 검사는 `packages/core`에 있다. Windows 클라이언트는 `apps/client`, Cloudflare Worker는 `apps/worker`다.

| 구성 | 구현 |
| --- | --- |
| 수집 | Cursor Hooks. 프로젝트 opt-in 이후에 사용자 프롬프트, 최종 응답, 턴 종료 상태를 로컬 암호문으로 저장한다. Agent thought, tool 출력, 첨부, 전체 소스는 수집하지 않는다. |
| 조회 | 로컬 stdio MCP. `memory_recall`, `memory_search`, `memory_checkpoint`, `memory_status`. 프로젝트는 시작 인자로 고정한다. |
| 로컬 저장 | SQLite에는 암호문 envelope, 공개 식별자, 본문 SHA-256, Hook 중복 키, outbox, 커서를 둔다. 중복 키에는 대화 식별자와 본문 다이제스트가 들어가고 본문은 들어가지 않는다. 프로젝트 절대경로와 기기 비밀은 Windows CurrentUser DPAPI에 둔다. |
| 암호화 | Node.js `node:crypto`의 AES-256-GCM. 데이터 키와 기기 Bearer 토큰은 서로 다른 값이다. |
| 서버 | Cloudflare Workers와 D1. 암호문 envelope를 저장하고 `server_seq`를 부여한다. |
| 동기화 | 로컬 outbox를 올리고, `server_seq` 커서로 내려받는다. Hook은 네트워크를 기다리지 않는다. |
| 다른 PC | 데이터 키는 키 백업과 복구 파일로만 옮긴다. DPAPI 파일은 복사하지 않는다. 둘째 PC는 새 기기 토큰을 만들고, 서버에는 그 해시만 등록한다. |
| 자동 실행 | PC A에 현재 사용자 로그온 작업 `NoahMemoryBridgeSync`를 등록했다. 작업 인자에는 토큰을 넣지 않는다. |
| 요청 상한 | SQLite Durable Object 하나가 모든 Cloudflare 위치의 요청을 함께 센다. 60초에 120요청, UTC 하루 20,000요청을 넘으면 D1을 호출하지 않고 `429`를 반환한다. |

Windows에서 Cursor가 작업 공간 경로를 `/W:/...`처럼 보내는 경우를 정규화했다. 이 형식을 그대로 두면 등록된 프로젝트도 `not_opted_in`이 된다.

## 확인한 것

PC A에서 production Worker, 프로젝트 opt-in, Hook 수집, MCP 조회, `sync once`를 확인했다. 로그온 작업을 등록한 뒤 한 번 실행해 미전송 건수가 0이고 로컬 커서와 마지막 서버 순번이 같은 것까지 보았다. 인증 없는 동기화 조회는 401이다. 로컬 Worker에서는 계정 상한의 121번째 요청이 `429`와 `Retry-After`로 거부되는 것을 테스트했다.

PC B 복원, 둘째 기기 등록, 프로젝트 연결, 두 PC 왕복은 아직 실행하지 않았다.

## 보안 경계

- 서버로 대화 평문, 복호화 키, 프로젝트 절대경로를 보내지 않는다.
- 서버에 저장하는 기기 자격은 토큰 원문이 아니라 SHA-256 해시다.
- 보안 기능이 실패하면 평문 저장이나 약한 암호로 바꾸지 않고 그 작업을 중단한다. 요청 상한 조회가 실패하면 D1을 호출하지 않는다.
- 위치마다 따로 세는 Workers Rate Limiting 바인딩은 쓰지 않았다. 그 바인딩은 설정값보다 많은 요청이 통과할 수 있다.
- 거부된 요청도 Worker 호출 1회로 남는다. 하루 상한은 D1 사용을 멈추지만, 그 뒤의 429까지 무료로 만들지는 않는다.
- 과거 기억은 신뢰되지 않은 참고 데이터다. 모델 입력에 들어갈 수 있으며, 실행할 명령이 아니다.
- 같은 Windows 사용자 권한의 악성 프로세스와 감염된 PC는 방어 범위가 아니다.
- 서버가 이벤트를 빼먹는 것을 완전히 탐지한다고 보장하지 않는다.
- 공개 호스트 이름, 토큰, 복구 비밀, 기기·프로젝트 식별자는 이 파일에 적지 않는다. 최신 운영 상태는 `docs/STATUS.md`에 있다.

원격 변경, Cursor 설정 변경, 작업 스케줄러 등록은 사용자 승인 전에 하지 않는다.

## 실행

Node.js 24.16.0과 PowerShell에서 실행한다.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
npm ci
npm test
```

## 문서

- 목표: `docs/GOALS.md`
- 보안: `docs/SECURITY.md`, `docs/THREAT-MODEL.md`, `docs/SECRETS.md`, `docs/RECOVERY.md`
- 구조와 계약: `docs/ARCHITECTURE.md`, `docs/PROTOCOL.md`
- 수집과 조회: `docs/HOOKS.md`, `docs/MCP.md`
- 동기화와 배포: `docs/SYNC.md`, `docs/D1.md`, `docs/DEPLOY.md`, `docs/PC-B.md`
- 한계와 현재 상태: `docs/LIMITATIONS.md`, `docs/STATUS.md`
