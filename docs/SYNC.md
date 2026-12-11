# Windows 동기화

이 클라이언트는 Cursor 공식 제품이 아니다. 동기화는 사용자가 저장한 origin으로만 암호문 envelope를 보낸다. 토큰은 `Authorization` 헤더에만 두고, 설정 파일과 작업 스케줄러 인자에는 넣지 않는다.

## 연결

프로덕션 origin은 HTTPS만 허용한다. 테스트 모드에서만 `127.0.0.1`, `localhost`, `::1`의 HTTP를 허용한다. origin에 사용자 정보나 경로를 넣지 않는다. redirect는 따라가지 않아 토큰이 다른 origin으로 가지 않는다. TLS 검증을 끄는 옵션은 없다.

요청에는 시간 제한이 있고, 응답은 1 MiB를 넘기면 성공으로 보지 않는다. `rate_limited`이거나 `Retry-After`만 있는 429, 일시적 5xx, 네트워크 오류는 지수 backoff와 jitter로 재시도한다. `Retry-After`는 반영하되 30초를 넘기지 않는다. 401, 403, 409와 `{ "error": "quota_exceeded" }`인 429는 다시 시도하지 않는다. 할당량 초과는 `user_action`이 `quota_exceeded`인 사용자 조치 상태다. 그 업로드는 outbox에 남고, 같은 동기화에서 다운로드는 계속한다. 기기당 약 1000개에서 멈추며 삭제 API는 없다.

## 업로드와 다운로드

outbox에 있는 envelope를 그대로 보낸다. 다시 암호화하지 않는다. ACK의 `event_id`가 보낸 이벤트와 같고 `server_seq`가 안전 정수일 때만 outbox에서 뺀다. 서버가 저장한 뒤 응답이 끊기면 outbox는 남고, 다음 시도가 같은 envelope의 기존 ACK를 받는다.

다운로드는 `server_seq` 커서 다음 페이지다. 페이지는 그 vault의 `server_seq` 오름차순이면 수용한다. 다른 vault가 사이에 번호를 써도 `cursor_gap`으로 보지 않는다. 커서는 그 페이지에서 받은 마지막 `server_seq`가 된다. 순서가 뒤집히거나 vault가 다르거나 커서가 뒤로 가면 거부한다. 스키마와 길이, 인증 태그를 검사하고, 복호화된 식별자가 envelope와 다르면 격리한다. 페이지 저장과 커서 갱신은 한 트랜잭션이다. 서버의 최신 순번이 로컬 커서보다 뒤로 가면 커서를 되돌리지 않고 경고한다.

상태를 맞았다고 말할 때는 마지막 서버 확인 시각과 그때 받은 서버 순번을 함께 보여 준다. 악성 서버가 이벤트를 빼먹는 것을 완전히 탐지한다고 보장하지 않는다. 상태 필드는 `malicious_omission_detection: "not_guaranteed"`다.

## 실행

Hook은 네트워크를 기다리지 않는다. 로컬 저장만 하고, `sessionStart` 안내에 미전송 개수를 적는다. 그 문장은 서버 확인이 아니다.

`sync --once`는 한 번 동기화한다. `sync --watch`는 시작 시 동기화하고, 디렉터리 변경을 주기적으로 확인하며, 60초마다 서버를 조회한다. watch는 24시간이 지나면 그 프로세스에서 끝난다. 로컬 감지는 이 Windows에서 `fs.watch`가 프로세스를 중단시켜 `watchFile` 상태 폴링을 사용한다.

동기화 명령은 토큰을 DPAPI에서 읽는다. 저장 디렉터리 옆에 `<저장폴더이름>-token.txt` 평문 파일이 아직 있으면 stderr에 `plaintext_token_file_present`만 남기고 그 파일은 열지 않는다.

동기화 프로세스는 `Local\NoahMemoryBridgeSync` mutex 하나만 잡는다. 다른 MCP 프로세스가 있어도 daemon을 또 시작하지 않는다. daemon이 없으면 Hook은 로컬 저장과 미전송 표시만 한다.

## 자동 실행

`apps/client/scripts/sync-task.ps1`은 현재 사용자 로그온 트리거로 작업을 등록하거나 제거한다. 관리자와 SYSTEM이 필요 없고 실행 수준은 Limited다. 실행 파일과 인자는 호출자가 넘긴다. 공백과 한글 경로는 따옴표로 감싼다. 시작 실패 시 1분 간격으로 최대 3회 다시 시작한다. 제거는 같은 작업 이름을 지운다.

`-Approved`가 없으면 스케줄러를 호출하지 않고 `approval_required`로 끝난다. PC A와 PC B는 이 스크립트로 `NoahMemoryBridgeSync`를 각각 등록했다. 작업 인자는 `sync watch`와 저장 디렉터리뿐이고 토큰은 없다. PC A의 작업을 PC B로 복사하지 않는다. PC B 작업은 2026-12-12에 등록만 된 상태였고, 같은 날 이 세션에서 처음 시작해 실행 중이다. 최신 상태는 `docs/STATUS.md`다.
