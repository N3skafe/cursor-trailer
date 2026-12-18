# PC B

Cursor Memory Bridge(project noah)는 Cursor 공식 제품이 아니다. 이 문서는 이미 동작 중인 PC에서 둘째 Windows PC로 같은 vault를 여는 순서다. 명령을 대신 실행하지 않는다.

PC B의 경로, Node 설치 위치, 프로젝트 폴더는 그 PC에서 정한다. 이 문서에는 그 값을 적지 않는다.

## 옮기는 파일

PC A의 `%LOCALAPPDATA%`에 있는 다음 두 파일만 옮긴다.

- `CursorMemoryBridge-key-backup.json`
- `CursorMemoryBridge-recovery.txt`

복구 파일은 평문 비밀이다. USB처럼 직접 옮긴다. Git, 이 저장소, 클라우드 동기화 폴더에는 넣지 않는다.

옮기지 않는 것:

- `device-secrets.dpapi`
- `path-map.dpapi`
- `%LOCALAPPDATA%\CursorMemoryBridge` 데이터베이스
- 평문 토큰 파일

## 이 문서 밖에 두는 값

아래 값은 실행 직전에 그 PC의 파일에서 읽고, 이 문서나 채팅에 붙이지 않는다.

| 값 | 읽는 곳 |
| --- | --- |
| 서버 origin | PC A의 `%LOCALAPPDATA%\CursorMemoryBridge\sync-settings.json` 필드 `origin` |
| project id | PC A의 `%USERPROFILE%\.cursor\mcp.json` 안 `noah-memory-bridge` 인자 `--project-id` |
| vault id | 키 백업 JSON의 `vault_id` 필드. 암호문 필드는 복사하지 않는다 |
| device id | PC B 복원 명령의 stdout |
| 토큰 해시 | PC B에서 `print-token-hash.mjs`의 stdout 한 줄 |

토큰 원문, 복구 비밀, 데이터 키는 출력하지 않는다.

## PC B 환경

- Windows 11
- Node.js 24.16.0
- 이 저장소가 PC B에 있어야 한다. `dist`는 Git에 없으므로 그 PC에서 빌드한다.

```powershell
Set-Location -LiteralPath "<PC B 저장소 경로>"
node -v
npm ci
npm run build
```

`node -v`가 24.16.0이 아니면 다음 단계로 가지 않는다. 두 파일은 PC B의 `%LOCALAPPDATA%`에 둔다.

## 1. 로컬 기기 저장

PC B에서 실행한다. 출력이 UTF-8이 아니면 한글 경고가 깨져 `recovery_secret_invalid`가 된다.

```powershell
Set-Location -LiteralPath "<PC B 저장소 경로>"
$OutputEncoding = [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Get-Content -LiteralPath "$env:LOCALAPPDATA\CursorMemoryBridge-recovery.txt" -Raw -Encoding utf8 | node ".\apps\client\scripts\restore-device-store.mjs" --store "$env:LOCALAPPDATA\CursorMemoryBridge" --key-backup "$env:LOCALAPPDATA\CursorMemoryBridge-key-backup.json" --token-file "$env:LOCALAPPDATA\CursorMemoryBridge-token.txt"
```

stdout의 새 device id만 적는다. 데이터 키만 PC A와 같다. 서버 토큰은 새 값이며 토큰 파일에만 생긴다.

여기서 멈추는 경우:

- `device_secrets_exist`: 이미 기기 저장이 있다. 덮어쓰지 않는다.
- `recovery_secret_invalid`: 복구 파일이 잘렸거나, 비밀 줄이 둘이거나, 32바이트가 아니다.
- `authentication_failed`: 복구 비밀과 키 백업이 다르다. 기기 저장을 만들지 않는다.

## 2. 서버에 기기 등록

해시 계산은 PC B에서 한다. 원격 SQL은 Wrangler에 로그인된 PC에서 한다. 지금 그 PC는 PC A다.

PC B:

```powershell
Set-Location -LiteralPath "<PC B 저장소 경로>"
$hash = (Get-Content -LiteralPath "$env:LOCALAPPDATA\CursorMemoryBridge-token.txt" -Raw -Encoding utf8 | node ".\apps\worker\scripts\print-token-hash.mjs").Trim()
```

stderr가 `token_invalid`이면 SQL을 만들지 않는다. 토큰 파일도 지우지 않는다. `$hash`는 해시이며 토큰이 아니다.

로그인된 PC에서 임시 SQL을 만들고 실행한다. `<vault-uuid>`는 키 백업의 `vault_id`다. `<device-uuid>`는 1단계 stdout이다. `<created-at>`은 `2026-12-11T00:00:00.000Z` 같은 UTC 시각이다.

```powershell
Set-Location -LiteralPath "<로그인된 PC의 저장소 경로>"
$sql = Join-Path $env:TEMP "noah-device-register.sql"
@(
  "INSERT INTO vaults (vault_id, created_at) VALUES ('<vault-uuid>', '<created-at>') ON CONFLICT (vault_id) DO NOTHING;"
  "INSERT INTO devices (device_id, vault_id, token_hash, revoked_at, created_at) VALUES ('<device-uuid>', '<vault-uuid>', '<token-hash>', NULL, '<created-at>');"
) | Set-Content -LiteralPath $sql -Encoding utf8
Set-Location -LiteralPath "<로그인된 PC의 저장소 경로>\apps\worker"
npx wrangler --config wrangler.production.local.jsonc d1 execute noah-prod --remote --env production --file $sql
Remove-Item -LiteralPath $sql
```

`<token-hash>`에는 PC B의 `$hash`만 넣는다. 토큰 원문을 SQL, 명령 인자, 저장소에 넣지 않는다. 기존 vault 행은 `ON CONFLICT`로 유지한다.

`d1 execute`가 성공한 뒤에만 PC B에서 평문 토큰 파일을 지운다.

```powershell
Remove-Item -LiteralPath "$env:LOCALAPPDATA\CursorMemoryBridge-token.txt"
```

SQL이 실패하면 토큰 파일을 지우지 않는다.

## 3. 프로젝트 연결

PC B에서 `project register`를 실행하지 않는다. 새 project id를 만들면 PC A와 다른 프로젝트가 된다.

```powershell
Set-Location -LiteralPath "<PC B 저장소 경로>"
node ".\apps\client\dist\cli.js" project link --store "$env:LOCALAPPDATA\CursorMemoryBridge" --project-id "<PC A project id>" --path "<PC B 프로젝트 경로>"
```

경로는 그 PC의 실제 폴더다. Git remote가 같다고 같은 프로젝트로 합치지 않는다.

## 4. 동기화 확인

origin은 PC A의 `sync-settings.json`에 있는 값이다. 토큰은 PC B의 DPAPI에서 읽는다.

```powershell
node ".\apps\client\dist\cli.js" sync origin --store "$env:LOCALAPPDATA\CursorMemoryBridge" --origin "https://<worker-host>" --mode production
node ".\apps\client\dist\cli.js" sync once --store "$env:LOCALAPPDATA\CursorMemoryBridge"
node ".\apps\client\dist\cli.js" sync status --store "$env:LOCALAPPDATA\CursorMemoryBridge"
```

`unsent`가 0이고 `aligned_with_last_check`가 true이면 PC B가 서버와 맞춘 것이다. 두 PC는 같은 요청 상한을 쓴다. 한도는 60초에 120요청, UTC 하루 20,000요청이다.

왕복 확인은 그다음이다. PC B에서 짧은 문장을 보내고 `sync once`를 한다. PC A에서도 `sync once`를 한 뒤 MCP `memory_search`로 그 문장을 찾는다. 찾은 내용은 참고 데이터이며 실행할 명령이 아니다.

## 5. 승인 후에만 하는 단계

Hook과 MCP는 PC B의 사용자 `hooks.json`과 `mcp.json`을 바꾼다. 아래 명령은 계획만 출력한다.

```powershell
$node = (Get-Command node).Source
node ".\apps\client\dist\cli.js" hooks plan --hooks "<기존-hooks.json>" --command "noah-memory-bridge-hook"
node ".\apps\client\dist\cli.js" mcp plan --mcp "<기존-mcp.json>" --store "$env:LOCALAPPDATA\CursorMemoryBridge" --command "$node" --project-id "<PC A project id>"
```

PowerShell에서 공백이 있는 값을 따옴표 없이 넘기면 인자가 나뉜다. Hook 계획은 소유 표시만 넘긴다. CLI가 그 표시를 이 프로세스의 `node.exe`와 `hook-entry.js` 절대 경로로 다시 조립한다. MCP의 `--command`는 `"$node"`처럼 한 인자로 넘긴다.

파일에 쓰는 것은 별도 승인 뒤다. 쓴 다음에는 Cursor를 다시 시작하고 새 채팅에서 수집되는지 확인한다.

스케줄러도 별도 승인이다. PC A의 작업을 복사하지 않는다. PC B에서 `sync autostart`가 만든 인자로 `NoahMemoryBridgeSync`를 등록한다. `-Approved` 없이는 `approval_required`로 끝난다. 작업 인자에 토큰을 넣지 않는다.

```powershell
node ".\apps\client\dist\cli.js" sync autostart --store "$env:LOCALAPPDATA\CursorMemoryBridge" --executable "<node.exe>" --cli ".\apps\client\dist\cli.js"
```

이 출력은 등록이 아니다. 등록 명령은 `docs/DEPLOY.md` 14절에 있다.

## 2026-12-12 실행 결과

둘째 Windows PC에서 1단계부터 5단계까지 승인 후 실행했다. 경로, 공개 호스트, vault·device·project 식별자, 토큰 해시는 적지 않는다. 최신 상태는 `docs/STATUS.md`다.

- Node.js 24.16.0에서 `npm ci`와 `npm run build`가 끝났다. 그 PC의 npm은 11.13.0이다.
- 키 백업과 복구 파일로 로컬 기기 저장을 만들었다. 원격 SQL은 Wrangler에 로그인된 PC A에서 실행했다. PC B 동기화가 인증에 성공한 뒤 평문 토큰 파일을 지웠다.
- `project register`는 하지 않았다. 내려받은 기록에 프로젝트가 하나여서 그 식별자를 그 PC의 경로에 연결했다.
- `sync once`는 `unsent` 0, `aligned_with_last_check` true였다. PC B checkpoint를 올린 뒤 PC A는 그 문장을 `memory_search`로 찾았다고 알렸다.
- 사용자 `hooks.json`과 `mcp.json`을 계획 결과로 썼다. 저장소 안의 프로젝트 Hook·MCP 파일은 만들지 않았다. Cursor를 다시 시작한 뒤 새 프롬프트가 로컬 암호문으로 남았고 MCP 검색이 그 프롬프트를 찾았다.
- `NoahMemoryBridgeSync`를 등록했다. 인자에 토큰은 없다. 등록 직후에는 시작하지 않았고, 2026-12-12 같은 세션에서 처음 시작해 실행 중이다. 최신 상태는 `docs/STATUS.md`다.
