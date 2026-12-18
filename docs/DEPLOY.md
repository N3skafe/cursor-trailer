# 배포 준비

Cursor Memory Bridge(project noah)는 Cursor 공식 제품이 아니다. 이 문서는 절차와, PC A에서 이미 실행한 범위와 아직 실행하지 않은 범위를 구분한다. 한 스크립트로 묶지 않는다. 각 단계는 따로 승인한 뒤에만 실행한다.

PC A에서는 원격 D1 `noah-prod` 생성, migration, production Worker 배포, 프로젝트 등록, 사용자 Hook·MCP 연결, `sync origin`과 `sync once`, 로그온 작업 `NoahMemoryBridgeSync` 등록, 계정 전체 요청 상한까지 실행했다. 2026-12-12에 PC B에서도 키 복원, 기기 등록, `project link`, 사용자 Hook·MCP, 양방향 동기화, 로그온 작업 등록을 실행했다. 공개 호스트 이름, 토큰, 토큰 해시는 이 문서에 적지 않는다. PC B 작업은 2026-12-12 같은 세션에서 처음 시작되어 실행 중이다. 최신 상태는 `docs/STATUS.md`다.

고정 버전: Wrangler 4.173.1, `compatibility_date` `2026-11-15`. `--latest`로 compatibility date를 바꾸지 않는다.

## 무료 한도

2026-10-30 D1 limits, 2026-11-15 조회한 Workers limits·pricing, 2026-09-01 D1 무료 한도 적용 공지, 2026-11-12 Workers Logs 문서를 기준으로 한다.

| 항목 | Workers Free |
| --- | --- |
| 요청 | 하루 100,000 |
| CPU | 요청당 10 ms |
| 메모리 | 128 MB |
| 서브리퀘스트 | 요청당 50 |
| D1 데이터베이스 | 계정당 10개, 하나당 500 MB, 계정 합계 5 GB |
| D1 행 읽기 | 하루 5,000,000 |
| D1 행 쓰기 | 하루 100,000 |
| Worker 호출당 D1 쿼리 | 50. `batch()`는 한 쿼리로 계산 |

D1 무료 한도는 00:00 UTC에 초기화된다. 넘으면 쿼리가 실패하며, 저장 데이터는 지워지지 않는다. 유료 전환은 사용자가 Workers Paid를 구독할 때 일어난다. 한도를 넘긴다고 요금제가 자동으로 바뀌지는 않는다. 대시보드의 Upgrade 안내는 닫는다. Workers Paid를 구독하지 않는다.

유료로 올린 뒤에만 Billing의 Spend Management 한도가 사용량 요금에 적용된다. 그 한도는 정확한 최대 청구액이 아니다. 반영이 늦어 한도를 지난 사용이 남을 수 있고, 월 구독료는 그대로다. 무료 상태를 유지하는 방법은 그 한도를 켜는 것이 아니라 Paid 구독을 하지 않는 것이다.

## 사용량 확인

계정 사용량 숫자는 이 문서에 적지 않는다.

승인 후 계정에서 확인할 곳:

- Workers & Pages에서 해당 Worker의 요청과 CPU
- D1 데이터베이스 화면의 저장 용량과 행 읽기·쓰기
- 쿼리 결과 `meta`의 `rows_read`, `rows_written`
- 유료 구독 후에만 Billing > Spend Management

Cloudflare API 토큰은 이 앱과 Worker에 넣지 않는다. 사용량 조회에 토큰이 필요하면 사용자 프로필의 Wrangler 로그인만 쓰고, 저장소나 클라이언트 배포물에 복사하지 않는다.

## Rate limiting

Cloudflare Rate Limiting 바인딩은 쓰지 않는다. 2026-12-07 공식 문서 기준으로 그 바인딩은 Cloudflare 위치마다 따로 집계되고, 설정값보다 많은 요청이 통과할 수 있다. 위치 전체를 아우르는 엄격한 제한이 아니다.

계정 전체 상한은 SQLite Durable Object `AccountRequestGate` 하나다. 모든 요청이 이름 `account`로 같은 객체를 호출한다. 한도는 60초에 120요청, UTC 하루 20,000요청이다. 넘으면 `429` `{ "error": "rate_limited" }`와 `Retry-After`를 반환하고 D1을 호출하지 않는다. 객체 조회가 실패하거나 응답이 형식이 아니면 `503` `{ "error": "store_failed" }`로 멈추고 D1을 호출하지 않는다. 거부된 요청도 Worker 호출 1회로 남는다. 이 상한은 그 호출 자체를 무료로 만들지 않는다.

Workers Free의 Durable Object는 SQLite 저장만 쓸 수 있다. 무료 한도를 넘기면 그 종류의 연산이 실패하며, 요금제가 자동으로 바뀌지는 않는다. 기존 isolate 인증 실패 카운터는 그대로이고, 그것을 계정 전체 상한이라고 부르지 않는다.

클라이언트의 429 재시도는 한 프로세스에서 시도 횟수와 30초 상한만 갖는다.

## 로그와 소스맵

새 Worker는 Observability가 기본으로 켜질 수 있다. invocation log에는 요청과 응답, 관련 메타데이터가 들어갈 수 있으므로 `observability.enabled`와 `invocation_logs`를 둘 다 끈다. Worker 소스에는 `console.log`가 없다. `upload_source_maps`는 false다.

로컬 `tsc`가 만드는 `apps/worker/dist/*.map`은 업로드하지 않는다. `dist/`는 Git에서 제외된다. dry-run 출력 디렉터리에는 source map 파일이 없었다.

## dev와 prod

| 환경 | database_name | database_id | 실제 원격 DB |
| --- | --- | --- | --- |
| 기본(로컬) | `noah-local-test` | `00000000-0000-4000-8000-000000000001` | 없음. placeholder |
| `production` | `noah-prod` | gitignore된 `apps/worker/wrangler.production.local.jsonc` | 있음. 원격 migration을 적용했다 |

커밋되는 `apps/worker/wrangler.jsonc`의 production `database_id`는 로컬 placeholder `00000000-0000-4000-8000-000000000001`이다. 원격 id는 그 gitignore 파일에만 둔다. `remote: true`를 넣지 않는다.

## 이 PC에서 실행한 검사

아래 수치와 “배포하지 않았다”는 2026-11-15와 2026-11-16의 로컬 검사 기록이다. 그 이후 PC A에서 승인한 원격 생성, migration, 배포는 끝났다. 최신 상태는 `docs/STATUS.md`다.

2026-11-15의 `npm test`는 종료 코드 0, 테스트 80개 통과, `duration_ms` 9332.1409였다. 2026-11-16에 다시 실행한 결과는 `docs/STATUS.md`에 있다.

`wrangler deploy --dry-run --outdir <임시 디렉터리> --upload-source-maps false`는 업로드 없이 끝났다. 출력은 `Total Upload: 792.02 KiB / gzip: 125.76 KiB`이고 binding은 로컬 이름 `noah-local-test`였다. `--dry-run: exiting now` 뒤에 배포하지 않았다. 번들에서 `node:` import, 개인 키, 토큰 원문은 찾지 못했다. `Bearer ` 문자열은 인증 헤더를 읽는 코드다.

빈 로컬 DB에 `0001_initial.sql`을 적용해 명령 5개가 성공했다. 같은 migration이 적용된 DB에 vault 행을 넣은 뒤 다시 적용하면 `No migrations to apply`였고, 그 행은 남아 있었다. `production` 환경의 로컬 DB `noah-prod`에도 같은 migration이 적용됐다. 모두 `--local`이며 `--remote`는 쓰지 않았다.

2026-11-15에 실행한 기기 저장 스크립트 테스트는 토큰을 stdout에 찍지 않았고, 키 백업으로 다른 device id를 만들면서 데이터 키를 복원했다. 약 1628.9997ms, 실제 DPAPI였다. 2026-11-16 수정 뒤의 `npm test` 결과는 `docs/STATUS.md`에 있다. 그 실행은 복구 파일 전체로 복원하고, 이미 있는 기기 저장과 이벤트 백업 목적지를 지우지 않는 검사를 포함한다. 그날의 로컬 재실행에서는 원격 D1과 Worker 배포를 다시 하지 않았다.

## 단계별 수동 절차

작업 디렉터리는 저장소 루트다.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
```

아래 단계는 한 스크립트로 이어서 실행하지 않는다.

### 1. Cloudflare 로그인

승인 후에만 실행한다. PC A 배포 때는 로그인한 계정으로 실행했다. 이 문서의 절차를 다시 밟을 때만 새로 로그인한다.

```powershell
npx wrangler login
```

Wrangler는 사용 텔레메트리를 수집한다고 안내했다. 끄려면 Wrangler telemetry 문서의 환경 변수를 확인한 뒤 그 단계에서만 설정한다. Cloudflare API 토큰을 저장소나 Worker 변수에 넣지 않는다.

### 2. D1 생성

승인 후에만 실행한다. 만들 대상은 `noah-prod` 하나다. 로컬 placeholder id로 이 명령을 실행하지 않는다.

```powershell
Set-Location -LiteralPath "<저장소 경로>\apps\worker"
npx wrangler d1 create noah-prod
```

출력된 `database_id`를 메모한다. 토큰이나 계정 API 키는 출력에 남지 않아야 한다.

### 3. DB binding

승인 후에만 `apps/worker/wrangler.jsonc`를 `wrangler.production.local.jsonc`로 복사하고, 그 복사본의 production `database_id`만 2단계 값으로 둔다. 그 파일은 커밋하지 않는다. 커밋되는 `wrangler.jsonc`의 production id는 placeholder로 둔다. PC A는 원격 id를 이 로컬 파일로 옮겼다. `database_name`은 `noah-prod`, binding 이름은 `DB`로 둔다. 기본 환경의 `noah-local-test` id는 바꾸지 않는다.

### 4. 원격 migration

3단계를 저장한 뒤에만 실행한다. `--local`을 빼면 원격이다.

```powershell
Set-Location -LiteralPath "<저장소 경로>\apps\worker"
npx wrangler --config wrangler.production.local.jsonc d1 migrations apply noah-prod --remote --env production
```

### 5. PC A 기기 저장

로컬만 실행한다. 원격 등록보다 먼저 한다. 7단계 해시는 여기서 만든 토큰 파일이어야 한다. 토큰 파일은 저장소 밖에 만들고, 평문이라는 경고가 stderr에 나온다. stdout에는 device id만 나온다.

`device-secrets.dpapi`가 이미 있으면 `device_secrets_exist`로 멈추고 덮어쓰지 않는다. 토큰 파일이 이미 있으면 `token_file_exists`로 멈추고, 그 전에 DPAPI 파일을 쓰지 않는다.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
node ".\apps\client\scripts\init-device-store.mjs" --store "$env:LOCALAPPDATA\CursorMemoryBridge" --vault-id "<vault-uuid>" --key-id "<key-uuid>" --token-file "$env:LOCALAPPDATA\CursorMemoryBridge-token.txt"
```

`<vault-uuid>`와 `<key-uuid>`는 소문자 UUID다. stdout의 device id를 7단계에 쓴다. 이 토큰은 기기 Bearer 토큰이다. Cloudflare API 토큰이 아니다.

### 6. 키 백업과 복구 비밀

PC A의 DPAPI 파일은 다른 PC에서 열 수 없다. 백업에는 데이터 키만 넣고 서버 토큰은 넣지 않는다. 복구 비밀은 짧은 비밀번호가 아니라 32바이트 난수의 base64url이다. 명령 인자에 넣지 않는다. 각 명령이 숨김으로 두 번 묻는다. 두 명령에 같은 값을 입력한다. 백업 파일과 복구 파일은 다른 경로여야 한다. 이미 있는 파일은 덮어쓰지 않는다.

기기 기록이 없거나 DPAPI가 실패하면 파일을 만들지 않는다.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
node ".\apps\client\dist\cli.js" backup key --store "$env:LOCALAPPDATA\CursorMemoryBridge" --dest "$env:LOCALAPPDATA\CursorMemoryBridge-key-backup.json"
node ".\apps\client\dist\cli.js" recovery export --store "$env:LOCALAPPDATA\CursorMemoryBridge" --dest "$env:LOCALAPPDATA\CursorMemoryBridge-recovery.txt" --backup "$env:LOCALAPPDATA\CursorMemoryBridge-key-backup.json"
```

`recovery export`의 stderr에는 `recovery_file_is_plaintext_secret`이 나온다. stdout에는 비밀을 쓰지 않는다. 복구 파일은 헤더, 한글 경고, base64url 비밀이 이어진 여러 줄이다.

### 7. vault와 토큰 해시 등록

4단계 migration이 끝난 뒤에만 실행한다. 토큰 원문을 명령 인자, SQL 파일, 셸 기록에 넣지 않는다. 표준 입력으로만 넘긴다.

입력은 5단계 토큰 파일의 base64url 문자다. 그 파일을 파이프하거나, 같은 문자를 표준 입력에 붙인다. 스크립트는 그 문자의 SHA-256을 계산하지 않는다. 패딩 없는 base64url을 디코드한 바이트의 SHA-256 hex만 stdout에 한 줄로 쓴다. 형식 오류, 디코드 결과가 32바이트 미만, 비정규 인코딩은 stderr에 `token_invalid`만 남긴다. 토큰은 출력하지 않는다. stderr에 `token_invalid`가 나오면 SQL을 실행하지 않는다.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
$hash = (Get-Content -LiteralPath "$env:LOCALAPPDATA\CursorMemoryBridge-token.txt" -Raw -Encoding utf8 | node ".\apps\worker\scripts\print-token-hash.mjs").Trim()
$sql = Join-Path $env:TEMP "noah-device-register.sql"
@(
  "INSERT INTO vaults (vault_id, created_at) VALUES ('<vault-uuid>', '<created-at>') ON CONFLICT (vault_id) DO NOTHING;"
  "INSERT INTO devices (device_id, vault_id, token_hash, revoked_at, created_at) VALUES ('<device-uuid>', '<vault-uuid>', '$hash', NULL, '<created-at>');"
) | Set-Content -LiteralPath $sql -Encoding utf8
Set-Location -LiteralPath "<저장소 경로>\apps\worker"
npx wrangler --config wrangler.production.local.jsonc d1 execute noah-prod --remote --env production --file $sql
Remove-Item -LiteralPath $sql
Remove-Item -LiteralPath "$env:LOCALAPPDATA\CursorMemoryBridge-token.txt"
```

`$hash`는 해시이며 토큰이 아니다. `<vault-uuid>`와 `<device-uuid>`는 5단계 DPAPI 기록과 같아야 한다. `<created-at>`은 `2026-11-16T00:00:00.000Z` 같은 UTC 시각이다. vault가 이미 있으면 그 행은 그대로 둔다. 이 SQL을 저장소에 커밋하지 않는다.

`d1 execute`가 성공한 뒤에만 평문 토큰 파일을 지운다. 긴 수명의 토큰은 DPAPI `device-secrets.dpapi`에만 둔다. 동기화는 그 DPAPI 토큰만 읽는다. 평문 파일을 남겨 두지 않는다. 해시가 `token_invalid`이거나 SQL이 실패하면 토큰 파일을 지우지 않고, 그 파일 내용을 출력하지 않는다.

### 8. 호스트 이름과 Worker 배포

4단계와 7단계가 끝난 뒤에만 실행한다. 기본 환경은 `workers_dev: false`이고 route가 없다. production은 승인 뒤 `workers_dev: true`, `preview_urls: false`다. route는 없다. 이 설정으로 배포하면 주소는 `https://<worker-name>.<account-subdomain>.workers.dev`다. account subdomain은 로그인한 계정에서만 알 수 있다. 그 호스트 이름을 이 문서나 `docs/STATUS.md`에 적지 않는다. 클라이언트 origin은 로컬 sync 설정에만 둔다.

사용자 도메인이나 route를 쓰려면 그 변경을 따로 승인한 뒤에만 production에 추가한다. Preview URL은 켜지 않는다.

실제 `wrangler deploy` 전에 production dry-run을 본다. `--env production`이 없는 dry-run은 로컬 바인딩만 본다.

```powershell
Set-Location -LiteralPath "<저장소 경로>\apps\worker"
npx wrangler --config wrangler.production.local.jsonc deploy --dry-run --env production --upload-source-maps false
npx wrangler --config wrangler.production.local.jsonc deploy --env production
```

`--latest`, `--upload-source-maps`, `--logpush`를 붙이지 않는다. dry-run이 로그인이나 원격 변경을 요구하면 멈추고 승인 뒤에만 다시 실행한다.

2026-11-16의 production dry-run은 로그인 없이 끝났고, 그 시점에는 배포하지 않았다. 이후 승인한 `wrangler deploy --env production`은 성공했다. 그 실행은 원격 id가 커밋된 설정에 있던 때다. 이후의 원격 명령은 `--config wrangler.production.local.jsonc`를 붙인다. 공개 호스트와 Worker 버전은 여기에 반복하지 않는다. PC A는 그 배포본으로 `sync once`까지 확인했다.

### 9. HTTPS 확인

배포된 `https://` 주소만 연다. loopback HTTP는 테스트 모드 전용이다. 7단계에서 평문 토큰 파일을 지운 뒤이므로 그 파일을 다시 읽지 않는다.

```powershell
Invoke-WebRequest -Uri "https://<worker-host>/v1/sync-state" -Method GET
```

인증이 없으면 401이어야 한다. 토큰을 이 명령에 붙이지 않는다. 토큰이 있는 확인은 클라이언트가 DPAPI에서 읽게 하고, 그 값을 셸 기록에 남기지 않는다.

### 10. PC B 키 복원과 기기 등록

PC B에서 따라 하는 순서는 `docs/PC-B.md`에 있다. PC A의 DPAPI 파일을 복사하지 않는다. 6단계 키 백업 파일과 복구 파일만 쓴다. 표준 입력은 복구 파일 전체다. 스크립트는 그 파일에서 비밀 줄만 읽고, 파일 전체를 base64url로 디코드하지 않는다. 출력이 UTF-8이 아니면 한글 경고가 깨져 `recovery_secret_invalid`가 된다.

`device-secrets.dpapi`가 이미 있으면 `device_secrets_exist`이며 덮어쓰지 않는다. 복구 파일이 잘렸거나 비밀이 두 줄이거나 32바이트가 아니면 `recovery_secret_invalid`다. 비밀이 백업과 다르면 `authentication_failed`이며 기기 저장을 만들지 않는다.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
$OutputEncoding = [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Get-Content -LiteralPath "$env:LOCALAPPDATA\CursorMemoryBridge-recovery.txt" -Raw -Encoding utf8 | node ".\apps\client\scripts\restore-device-store.mjs" --store "$env:LOCALAPPDATA\CursorMemoryBridge" --key-backup "$env:LOCALAPPDATA\CursorMemoryBridge-key-backup.json" --token-file "$env:LOCALAPPDATA\CursorMemoryBridge-token.txt"
```

위 할당은 이 셸의 출력 인코딩을 BOM 없는 UTF-8로 둔다. stdout에는 새 device id만 나온다. 새 서버 토큰이 토큰 파일에 생긴다. 데이터 키만 백업과 같다.

PC B 등록은 7단계와 같은 SQL이다. vault id는 PC A와 같고, device id와 해시는 PC B의 값이다. `ON CONFLICT (vault_id) DO NOTHING`이라 기존 vault 때문에 기기 행 삽입이 실패하지 않는다. PC B 토큰 파일을 7단계와 같이 파이프해 해시를 만든다. 그 SQL을 저장소에 커밋하지 않는다. SQL이 성공하면 PC B의 평문 토큰 파일도 지운다.

```powershell
Remove-Item -LiteralPath "$env:LOCALAPPDATA\CursorMemoryBridge-token.txt"
```

이후 동기화는 PC B의 DPAPI 토큰만 사용한다.

### 11. 프로젝트 연결

PC A는 새 프로젝트 id를 만든다.

```powershell
node ".\apps\client\dist\cli.js" project register --store "$env:LOCALAPPDATA\CursorMemoryBridge" --path "<프로젝트 경로>"
```

PC B는 `project register`로 새 id를 만들지 않는다. PC A가 출력한 `projectId`를 그 PC의 경로에 연결한다.

```powershell
node ".\apps\client\dist\cli.js" project link --store "$env:LOCALAPPDATA\CursorMemoryBridge" --project-id "<PC A project id>" --path "<PC B 프로젝트 경로>"
```

경로는 canonicalize된다. Git remote만으로 합치지 않는다.

### 12. 테스트 왕복

프로덕션 origin을 HTTPS로 저장한 뒤 한 번만 동기화한다. 토큰은 DPAPI에서 읽는다.

```powershell
node ".\apps\client\dist\cli.js" sync origin --store "$env:LOCALAPPDATA\CursorMemoryBridge" --origin "https://<worker-host>" --mode production
node ".\apps\client\dist\cli.js" sync once --store "$env:LOCALAPPDATA\CursorMemoryBridge"
```

PC A와 PC B에서 이 명령을 실행했다. PC B는 checkpoint를 올린 뒤 맞았고, PC A는 그 문장을 찾았다고 알렸다. 식별자와 호스트 이름은 여기에 적지 않는다.

### 13. Hook과 MCP

계획만 출력한다. 파일을 쓰지 않는다. 설치는 별도 승인 뒤 사용자가 직접 복사한다.

```powershell
$node = (Get-Command node).Source
node ".\apps\client\dist\cli.js" hooks plan --hooks "<기존-hooks.json>" --command "noah-memory-bridge-hook"
node ".\apps\client\dist\cli.js" mcp plan --mcp "<기존-mcp.json>" --store "$env:LOCALAPPDATA\CursorMemoryBridge" --command "$node" --project-id "<project-uuid>"
```

Hook `--command`는 소유 표시만 넘긴다. 공백이 있는 실행 파일 경로는 `"$node"`처럼 한 인자로 넘긴다. PowerShell이 공백에서 나누면 계획이 `C:\Program`만 담는다.

### 14. 자동 실행

`-Approved` 없이 실행하면 `approval_required`로 끝난다. 등록과 제거는 서로 다른 승인이다. PC A는 2026-12-07에 이 스크립트로 `NoahMemoryBridgeSync`를 등록했다. 실행 파일은 `node.exe`이고, 인자는 `sync autostart`가 만든 `sync watch --store`다. 토큰은 인자에 없다. 같은 이름의 작업이 있으면 이 스크립트는 덮어쓰지 않는다.

```powershell
# 등록은 승인 후에만 -Approved 를 붙인다.
# powershell.exe -NoProfile -NonInteractive -File ".\apps\client\scripts\sync-task.ps1" -Action register -Approved -Executable "<node.exe>" -Argument "<따옴표로 감싼 인자>"
# 제거도 별도 승인 후에만 실행한다.
# powershell.exe -NoProfile -NonInteractive -File ".\apps\client\scripts\sync-task.ps1" -Action remove -Approved
```

## 실행 범위

PC A에서 승인 후 이미 실행한 항목:

- `wrangler d1 create noah-prod`
- production `database_id` 교체
- `wrangler d1 migrations apply noah-prod --remote --env production`
- 원격 `vaults`·`devices` 해시 등록
- `wrangler deploy --env production` (`AccountRequestGate` 포함)

이 목록은 당시 실행한 명령이다. 같은 원격 명령을 다시 실행할 때는 `--config wrangler.production.local.jsonc`를 붙인다.
- 사용자 `hooks.json`과 `mcp.json` 수정
- `sync origin`과 `sync once`
- PC A 작업 스케줄러 `NoahMemoryBridgeSync` 등록

2026-12-12에 PC B에서 승인 후 실행한 항목:

- 키 복원과 새 기기 토큰 생성
- PC A에서 원격 기기 해시 등록
- `project link`, `sync origin`, `sync once`, checkpoint 왕복
- 사용자 `hooks.json`과 `mcp.json` 작성
- PC B 작업 스케줄러 `NoahMemoryBridgeSync` 등록
- PC B 로그온 작업의 첫 실행. 2026-12-12에 이 세션에서 시작했다. 등록 내용(실행 파일, 인자, 로그온 트리거)은 바꾸지 않았다.

아직 실행하지 않은 항목:

- 작업 제거. 제거는 등록과 다른 승인이다.
- 새 Windows 계정 복원

승인한 단계만 따로 실행한다.
