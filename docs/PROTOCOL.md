# 프로토콜

Cursor Memory Bridge(project noah)의 2단계 데이터 계약이다. 이 저장소는 Cursor 공식 제품이 아니다. 이 문서는 배포 절차가 아니다. 배포 상태는 `docs/STATUS.md`에 있다.

## 범위

- 사용자 1명, 기기 2대, vault 하나.
- vault 안에 프로젝트와 작업이 여러 개 있을 수 있다.
- 서버의 읽기 범위는 vault 전체다. `project_id`는 무작위 식별자일 뿐 권한 경계가 아니다.
- 프로젝트별 보안 격리는 없다.
- 삭제 API는 없다.

## 평문 이벤트

암호화되는 JSON이다. 키 순서는 아래와 같고, 공백 없이 `JSON.stringify`한 UTF-8 바이트가 암호문 평문이다.

1. `schema_version` — `1`
2. `event_id`
3. `vault_id`
4. `project_id`
5. `task_id`
6. `device_id`
7. `source_conversation_id`
8. `source_generation_id`
9. `event_type`
10. `observed_at`
11. `parent_event_ids`
12. `payload`
13. `code_context` — 있을 때만

식별자는 소문자 UUID다. 버전 니블은 1–8, variant 니블은 8, 9, a, b다. 대문자는 거부한다. 다른 표기로 바꿔 저장하지 않는다.

`observed_at`은 `YYYY-MM-DDTHH:mm:ss.sssZ`다. 오프셋과 존재하지 않는 날짜는 거부한다. 다운로드 순서는 이 값을 쓰지 않는다.

`parent_event_ids`는 UUID 배열이며 최대 16개다. 중복은 거부한다.

`event_type`은 `user_prompt`, `assistant_response`, `turn_end`, `checkpoint`, `decision` 중 하나다.

수집 상태는 `payload.collection`에 둔다.

| status | 필드 | 의미 |
| --- | --- | --- |
| `collected` | `text` | 수집한 본문 |
| `omitted` | `reason` | `plaintext_exceeds_32kib`, `not_opted_in`, `unsupported_content` |
| `failed` | `reason` | `collector_error`, `source_unavailable` |

`turn_end`는 `turn_status`로 `completed`, `aborted`, `error`를 추가로 가진다.

`checkpoint.facts`의 각 항목은 `source`와 `statement`다. `source`는 `agent_reported` 또는 `machine_observed`다. Agent가 테스트 성공을 말했다는 이유만으로 `machine_observed`가 되지 않는다.

선택적 `code_context.revision`은 소문자 40자 Git SHA다. `relative_path`는 슬래시로 구분한 상대 경로다. 드라이브 문자, 역슬래시, 절대 경로, `.`와 `..` 조각은 거부한다. 한글 상대 경로는 허용한다.

평문 canonical JSON의 UTF-8 길이는 32768바이트를 넘을 수 없다. 넘치면 원문을 잘라 저장하지 않고 `plaintext_exceeds_32kib` 생략으로 남긴다. 생략 결과에는 원문 조각이 들어가지 않는다.

## 암호문 envelope

서버가 보는 필드다. 키 순서는 고정이지만, 서버 파서는 키 순서와 관계없이 스키마로 검증한다.

1. `protocol_version` — `1`
2. `vault_id`
3. `project_id`
4. `device_id`
5. `event_id`
6. `key_id`
7. `nonce` — base64url, 디코드하면 12바이트
8. `ciphertext` — base64url, 디코드하면 1바이트 이상 32768바이트 이하
9. `auth_tag` — base64url, 디코드하면 16바이트

base64url은 `A–Z`, `a–z`, `0–9`, `-`, `_`만 허용하고 패딩 `=`는 거부한다. 디코드 결과가 다시 같은 문자열로 인코드되지 않으면 거부한다.

프로젝트 이름, 작업 제목, 절대 경로, 대화 ID, 생성 ID, `observed_at`은 이 객체에 없다. 추가 필드는 거부한다.

`protocol_version` 1은 `schema_version` 1과 묶여 있다. 다른 PC는 envelope만으로 스키마 버전을 알 수 있다.

## AAD

AES-256-GCM의 AAD는 envelope JSON이 아니다. 고정된 줄 순서의 UTF-8 텍스트다.

```text
noah-aad/1
protocol_version:1
schema_version:1
vault_id:<uuid>
project_id:<uuid>
device_id:<uuid>
event_id:<uuid>
key_id:<uuid>
```

마지막 줄 뒤에도 줄바꿈이 있다. `schema_version`은 서버 컬럼이 아니고, `protocol_version`에서 결정한다.

GCM은 복호화 전에 AAD가 필요하다. 다른 PC가 받는 것은 envelope뿐이므로, AAD에 넣을 수 있는 식별자와 버전은 envelope와 프로토콜 표에서 다시 만들 수 있는 값뿐이다. `task_id`, `source_conversation_id`, `source_generation_id`, `observed_at`은 암호문 안에만 있다.

복호화 뒤 평문의 `schema_version`, `vault_id`, `project_id`, `device_id`, `event_id`는 envelope 및 AAD와 같아야 한다. 다르면 평문을 성공한 이벤트로 반환하지 않는다.

암호화는 Windows 클라이언트의 `node:crypto` `createCipheriv("aes-256-gcm")`만 사용한다. 키는 32바이트다. 길이가 다르면 짧은 키로 진행하지 않는다. Worker는 복호화하지 않는다.

## HTTP

한 요청에 이벤트 하나다.

- `POST /v1/events`
- `GET /v1/events?after=<server_seq>&limit=<n>`
- `GET /v1/sync-state`

`Content-Type`은 `application/json`이다. 본문 바이트가 65536을 넘으면 JSON으로 해석하지 않고 `request_too_large`를 반환한다. 65536바이트 이하의 잘못된 JSON은 `invalid_json`이다.

`after`는 0 이상의 안전 정수다. `limit`는 1 이상 10 이하다. `11`이나 `010`은 10으로 낮추지 않고 거부한다. 응답 순서는 `server_seq` 오름차순이다. PC 시각이나 UUID로 정렬하지 않는다. 다음 요청의 `after`는 마지막으로 받은 `server_seq`다.

`server_seq`는 D1 전체의 `AUTOINCREMENT`다. 다른 vault의 행 때문에 한 vault의 연속 페이지 사이에 정수가 비어도, 그 페이지가 오름차순이고 모두 그 vault이면 클라이언트는 받는다. 커서는 그 페이지의 마지막 `server_seq`로 올라간다. 이전 커서보다 작거나 같은 번호, 페이지 안에서 순서가 뒤집힌 목록, 다른 vault의 envelope는 거부한다.

`POST`의 첫 저장은 `201`과 `{ "event_id", "server_seq" }`다. 같은 `event_id`와 같은 envelope를 다시 보내면 `200`과 기존 `server_seq`를 반환하고 행을 바꾸지 않는다. 클라이언트는 ACK의 `event_id`가 보낸 이벤트와 같은지 확인한다. 같은 `event_id`인데 envelope가 다르면 `409` `event_id_conflict`다. 같은 vault에서 같은 `key_id`와 `nonce`로 다른 이벤트가 오면 `409` `nonce_reused`다. ACK는 행이 저장된 뒤에만 반환한다. envelope의 `vault_id` 또는 `device_id`가 인증된 기기와 다르면 저장하지 않는다.

모든 응답은 `Cache-Control: no-store`다. 본문은 최대 64 KiB까지 스트림으로 읽고, `Content-Length`가 없어도 그 한도를 넘으면 저장하지 않는다.

`GET /v1/sync-state`는 `{ "vault_id", "latest_server_seq" }`다. 비어 있으면 `latest_server_seq`는 0이다.

`DELETE`는 `405`다.

오류 본문은 `error`와, 필요할 때만 `issues`의 `path`와 `code`다. 거부된 입력값은 오류에 넣지 않는다. 이슈가 50개를 넘으면 앞 50개와 `issues_truncated: true`를 보낸다.

## 서버가 볼 수 있는 것

계약상 서버는 평문을 복호화하지 않는다. 그래도 수신 시각, 요청 크기, 접속 IP, TLS 메타데이터, 그리고 envelope의 공개 식별자를 볼 수 있다. Cloudflare의 로그와 D1이 그 메타데이터를 보존할 수 있다. 이것은 플랫폼 운영자가 암호문 크기와 식별자, 접근 정보를 아는 한계이며, 프로젝트 이름이나 대화 본문을 공개 메타데이터로 넣지 않는다는 말과 별개다.

## 숫자 범위

`server_seq`는 1부터 `Number.MAX_SAFE_INTEGER`까지다. D1 정수는 이 범위보다 넓다. 안전 정수를 넘는 값은 반올림해 반환하지 않고 `server_seq_exhausted`로 남긴다.

## 인증

기기는 `Authorization: Bearer <base64url>`로 인증한다. 토큰은 32바이트 이상의 무작위 값이며 JSON 본문에 넣지 않는다. 서버 데이터베이스에는 토큰 원문 대신 그 바이트의 SHA-256만 저장한다. 토큰으로 `device_id`와 `vault_id`를 찾고, 본문의 두 값이 다르면 거부한다.

토큰 누락, 형식 오류, 알 수 없는 토큰, 폐기된 기기는 같은 `401` `{ "error": "unauthorized" }`다. 폐기된 기기는 읽기와 쓰기를 모두 거부한다. 기기 폐기와 등록은 공개 HTTP API가 아니고 로컬 관리 스크립트만 사용한다. 접근 범위는 vault 전체다. `project_id`는 라우팅용 무작위 값이며 권한 경계가 아니다.

로컬 보관과 백업은 `docs/SECRETS.md`에 있다. 남용 제한의 한계는 `docs/D1.md`에 있다.
