# 복구

Cursor Memory Bridge(project noah)는 Cursor 공식 제품이 아니다. 자동 키 교체는 없다.

복구 재료는 두 개다. 섞지 않는다.

- 키 백업: 데이터 키만 복구 비밀로 감싼 파일. 서버 인증 토큰은 넣지 않는다.
- 이벤트 백업: 암호문 envelope와 manifest. 서버 토큰과 데이터 키는 넣지 않는다.

한도: 이벤트 1000개, 파일당 64 KiB, 합계 32 MiB. zip은 쓰지 않는다. 가져올 때 `..`와 백업 디렉터리 밖의 경로는 거부한다. 모든 파일을 먼저 검증하고, 하나라도 실패하면 데이터베이스를 바꾸지 않는다. 통과한 뒤에만 한 트랜잭션으로 넣는다. 이벤트 백업의 목적지가 이미 있으면 `backup_destination_exists`로 멈추고 그 디렉터리를 지우지 않는다.

## 키 백업과 복구 파일

PC A에서 기기 저장을 만든 뒤에 실행한다. 복구 비밀은 32바이트 난수의 base64url이다. 명령 인자에 넣지 않는다. 각 명령이 숨김 입력을 두 번 묻는다. 두 명령에 같은 값을 넣는다. 백업 파일과 복구 파일은 다른 경로다. 이미 있는 파일은 덮어쓰지 않는다. 기기 기록이 없거나 DPAPI가 실패하면 파일을 만들지 않는다.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
node ".\apps\client\dist\cli.js" backup key --store "$env:LOCALAPPDATA\CursorMemoryBridge" --dest "$env:LOCALAPPDATA\CursorMemoryBridge-key-backup.json"
node ".\apps\client\dist\cli.js" recovery export --store "$env:LOCALAPPDATA\CursorMemoryBridge" --dest "$env:LOCALAPPDATA\CursorMemoryBridge-recovery.txt" --backup "$env:LOCALAPPDATA\CursorMemoryBridge-key-backup.json"
```

`backup key`는 DPAPI 기록의 데이터 키만 담는다. 서버 토큰은 넣지 않는다. `recovery export`는 헤더, 한글 경고, base64url 비밀이 있는 여러 줄 파일을 만든다. stdout에 비밀을 쓰지 않는다. stderr에는 `recovery_file_is_plaintext_secret`이 나온다.

## 복구 파일로 다른 PC의 기기 저장을 만들기

표준 입력은 복구 파일 전체다. 스크립트는 그 형식에서 비밀 줄만 읽고 32바이트로 디코드한다. 파일 전체를 base64url로 디코드하지 않는다. 잘렸거나, 비밀 줄이 둘 이상이거나, 길이가 32바이트가 아니면 `recovery_secret_invalid`로 멈춘다. 비밀이 백업과 다르면 `authentication_failed`이며 데이터 키를 저장하지 않는다. `device-secrets.dpapi`가 이미 있으면 `device_secrets_exist`이며 덮어쓰지 않는다.

출력이 UTF-8이 아니면 한글 경고가 깨진다. 아래 할당은 이 셸의 출력 인코딩을 BOM 없는 UTF-8로 둔다.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
$OutputEncoding = [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Get-Content -LiteralPath "$env:LOCALAPPDATA\CursorMemoryBridge-recovery.txt" -Raw -Encoding utf8 | node ".\apps\client\scripts\restore-device-store.mjs" --store "$env:LOCALAPPDATA\CursorMemoryBridge" --key-backup "$env:LOCALAPPDATA\CursorMemoryBridge-key-backup.json" --token-file "$env:LOCALAPPDATA\CursorMemoryBridge-token.txt"
```

새 device id와 새 서버 토큰이 만들어진다. 데이터 키만 백업과 같다. PC A의 DPAPI 파일은 복사하지 않는다. 서버 등록 SQL은 `docs/DEPLOY.md`의 PC B 절차를 따른다. 기존 vault 행은 `ON CONFLICT (vault_id) DO NOTHING`으로 유지한다. 등록 SQL이 성공하면 PC B의 평문 토큰 파일도 지운다.

이벤트 백업을 다른 기기의 저장소로 가져오면 암호문은 저장하고 그 데이터 키로 열 수 있다. envelope의 `device_id`가 이 PC의 기기 id와 다르면 outbox에 넣지 않는다. 그 이벤트를 이 PC의 업로드로 보내면 Worker가 `device_mismatch`로 거절한다. 같은 기기 id의 로컬 전용 이벤트만 outbox에 다시 넣는다.

같은 D1에 다른 vault가 있으면 `server_seq` 번호가 한 vault 안에서 비연속일 수 있다. 다운로드는 그 vault 페이지의 마지막 번호로 커서를 올린다.

## 키 유출 뒤의 수동 절차

1. 유출된 vault를 계속 쓰지 않는다.
2. 새 vault와 새 데이터 키를 만든다. 이전 키에서 토큰을 파생하지 않는다.
3. 각 PC에서 이전 기기 토큰을 로컬 관리 기능으로 revoke한다. 공개 HTTP 폐기 API는 없다.
4. 이전 암호문을 새 키로 자동 재암호화하지 않는다. 필요한 기록만 사람이 새 vault의 checkpoint로 다시 남긴다.
5. 이전 키 백업과 복구 비밀 파일을 더 이상 복구 수단으로 쓰지 않는다.

이 절차는 이 PC에서 두 번째 Windows 계정으로 실행하지 않았다.

## 이 PC에서 검증한 범위

이벤트 백업을 다른 디렉터리로 가져와 같은 데이터 키로 복호화했다. 백업 파일에는 토큰과 평문 본문이 없었다. 목록에 없는 추가 파일은 가져오기를 거부했다. 잘못된 복구 비밀은 `authentication_failed`이고 데이터 키를 반환하지 않았다.

2026-11-16 자동 테스트는 여기에 더해, 복구 파일 전체를 복원 스크립트 표준 입력으로 넣어 데이터 키를 복원했다. `backup key` 결과에 서버 토큰이 없었다. 이미 있는 이벤트 백업 목적지의 파일은 지워지지 않았다. 이 검사는 두 번째 Windows 계정이나 다른 물리 PC에서 한 것이 아니다.

2026-12-12에 다른 Windows PC에서 키 백업과 복구 파일로 데이터 키를 새 DPAPI 기기 기록에 넣었다. PC A의 DPAPI 파일은 복사하지 않았다. 새 기기 토큰을 서버에 등록한 뒤, 그 PC가 서버의 암호문을 내려받아 복호화했다. 식별자는 `docs/STATUS.md`에 적지 않는다.

## 아직 실행하지 않은 절차

새 Windows 사용자 계정에서는 아래 순서를 확인하지 않았다. 다른 PC의 키 복원과 서버 암호문 복호화는 2026-12-12에 했다.

1. 이벤트 백업을 새 로컬 저장소로 가져온다.
2. 이전 기기는 revoke한다. 공개 HTTP 폐기 API는 없다.
3. 가져온 이벤트 백업의 암호문이 복호화되고, 서버 토큰은 백업 어디에도 없는지 그 계정에서 확인한다.
