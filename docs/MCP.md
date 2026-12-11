# 로컬 MCP 기억

이 서버는 Cursor 공식 제품이 아니다. stdio MCP이며 stdout은 프로토콜만 사용한다. 도구 결과는 모델 입력에 포함될 수 있다.

프로세스 시작 인자로 `project_id`를 고정한다. 도구 입력으로 vault나 다른 프로젝트를 고르지 않는다. 연결되지 않은 프로젝트는 거부한다. 임의 파일 읽기, shell, URL fetch 도구는 없다. 같은 Windows 사용자 권한의 악성 프로세스에 대한 강한 격리라고 보지 않는다.

## 도구

이름은 공식 SDK의 `^[A-Za-z0-9._-]{1,128}$` 규칙을 따른다.

- `memory_recall`: 체크포인트, 관련 결정, 최근 요청·응답. 보는 범위는 그 프로젝트의 최신 200개 이벤트다. 체크포인트가 없으면 최근 기록만 반환하고 요약 완료로 말하지 않는다. 기기별로 다른 체크포인트는 함께 보여 주고 시계로 하나를 지우지 않는다. 순서는 서버 `server_seq`가 있을 때만 수신 순서로 설명한다. parent 참조와 서버 수신 순서는 빠진 이벤트를 모두 보여 주지 않는다. 출력이 길면 `truncated: true`로 줄이고, 기록이 있으면 최신 체크포인트나 턴 본문을 남긴다.
- `memory_search`: 암호문을 로컬 메모리에서만 복호화한 뒤 일반 텍스트로 찾는다. 기본 범위는 최신 50개이며 그 안에서 최신 이벤트부터 본다. 정규식을 실행하지 않는다. 조회 개수, 출력 길이, 시간에 상한이 있다. 평문 검색 DB는 만들지 않는다.
- `memory_checkpoint`: 구조화 입력을 검사하고 새 이벤트를 만든다. 이전 이벤트를 수정하지 않는다. `agent_reported`와 `machine_observed`를 구분한다. 키나 인증정보를 바꾸거나 지우는 명령으로는 저장하지 않는다.
- `memory_status`: 기록을 에이전트에 반환할 수 있다는 뜻이다. 에이전트가 이해했다는 뜻은 아니다.

출력에는 참고 데이터라는 고정 경고, `event_id`, 길이 제한, 비밀 패턴 재검사가 있다.

## 코드 상태

git은 인자 배열과 timeout으로 `branch`, `commit`, `dirty`만 본다. remote URL, 파일 본문, diff는 가져오지 않는다. git이 없어도 프로젝트는 동작한다. 체크포인트의 revision과 현재 commit이 다르면 `code_revision_differs`다. 파일 해시는 `relative_file`을 명시했을 때만, 프로젝트 안의 상대 경로와 크기 제한 안에서 계산한다.

## 설정

`mcp plan`은 기존 MCP 설정을 병합한 계획과 rollback, 작업 시작 안내를 출력하고 파일을 쓰지 않는다. PowerShell에서는 `--command`에 `node.exe` 경로를 한 인자로 넘긴다. 소유 이름 `noah-memory-bridge`만 바꾼다. PC A와 PC B의 사용자 `mcp.json`은 승인 뒤에 작성했다. 저장소의 `.cursor/mcp.json`은 없다. 최신 상태는 `docs/STATUS.md`다. 다른 서버의 `url`, `headers`, `env`, `envFile`은 병합 결과와 rollback에 남긴다. 기존 JSON이 깨졌거나 서버 항목이 객체가 아니면 `mcp_plan_invalid`로 멈추고 빈 계획으로 덮어쓰는 출력을 내지 않는다. 안내의 "이전 작업 불러오기" 예시는 호출을 보장하지 않는다.
