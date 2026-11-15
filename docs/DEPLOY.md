# 배포 준비

Cursor Memory Bridge(project noah)는 Cursor 공식 제품이 아니다. 이 문서는 절차만 적는다. 원격 D1 생성, migration, Worker 배포, Cursor 설정 변경, 작업 스케줄러 등록은 하지 않았다. 한 스크립트로 묶지 않는다. 각 단계는 따로 승인한 뒤에만 실행한다.

실제 배포 준비 완료가 아니다. 두 물리 PC와 새 Windows 계정 복원은 아직 실행하지 않았다. 전역 rate limit도 없다.

고정 버전: Wrangler 4.162.0, `compatibility_date` `2026-11-15`. `--latest`로 compatibility date를 바꾸지 않는다.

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

이 환경에서는 Cloudflare 계정에 로그인하지 않았다. 따라서 현재 계정 사용량을 조회하지 않았다.

승인 후 계정에서 확인할 곳:

- Workers & Pages에서 해당 Worker의 요청과 CPU
- D1 데이터베이스 화면의 저장 용량과 행 읽기·쓰기
- 쿼리 결과 `meta`의 `rows_read`, `rows_written`
- 유료 구독 후에만 Billing > Spend Management

Cloudflare API 토큰은 이 앱과 Worker에 넣지 않는다. 사용량 조회에 토큰이 필요하면 사용자 프로필의 Wrangler 로그인만 쓰고, 저장소나 클라이언트 배포물에 복사하지 않는다.

## Rate limiting

지금 Worker에 Cloudflare Rate Limiting 바인딩은 없다. 그 바인딩은 2026-11-12 문서 기준으로 Cloudflare 위치마다 따로 집계되고, 설정값보다 많은 요청이 통과할 수 있다. 위치 전체를 아우르는 엄격한 제한이 아니다. 엄격한 제한은 Durable Objects가 필요한데, 그것도 프로비저닝하지 않았다.

클라이언트의 429 재시도는 한 프로세스에서 시도 횟수와 30초 상한만 갖는다. 계정 전체의 비용 제한이 아니다. 공개 인터넷에 이 Worker를 두는 배포는 이 상태로 하지 않는다.

## 로그와 소스맵

새 Worker는 Observability가 기본으로 켜질 수 있다. invocation log에는 요청과 응답, 관련 메타데이터가 들어갈 수 있으므로 `observability.enabled`와 `invocation_logs`를 둘 다 끈다. Worker 소스에는 `console.log`가 없다. `upload_source_maps`는 false다.

로컬 `tsc`가 만드는 `apps/worker/dist/*.map`은 업로드하지 않는다. `dist/`는 Git에서 제외된다. dry-run 출력 디렉터리에는 source map 파일이 없었다.

## dev와 prod

| 환경 | database_name | 설정상의 id | 실제 원격 DB |
| --- | --- | --- | --- |
| 기본(로컬) | `noah-local-test` | `00000000-0000-4000-8000-000000000001` | 없음. placeholder |
| `production` | `noah-prod` | `00000000-0000-4000-8000-000000000002` | 없음. placeholder |

두 id를 같은 원격 데이터베이스로 바꾸지 않는다. `remote: true`를 넣지 않는다. `--remote` 없는 로컬 명령만 이 단계에서 실행했다.

## 이 PC에서 실행한 검사

`npm test`는 종료 코드 0, 테스트 80개 통과, `duration_ms` 9332.1409였다.

`wrangler deploy --dry-run --outdir <임시 디렉터리> --upload-source-maps false`는 업로드 없이 끝났다. 출력은 `Total Upload: 792.02 KiB / gzip: 125.76 KiB`이고 binding은 로컬 이름 `noah-local-test`였다. `--dry-run: exiting now` 뒤에 배포하지 않았다. 번들에서 `node:` import, 개인 키, 토큰 원문은 찾지 못했다. `Bearer ` 문자열은 인증 헤더를 읽는 코드다.

빈 로컬 DB에 `0001_initial.sql`을 적용해 명령 5개가 성공했다. 같은 migration이 적용된 DB에 vault 행을 넣은 뒤 다시 적용하면 `No migrations to apply`였고, 그 행은 남아 있었다. `production` 환경의 로컬 DB `noah-prod`에도 같은 migration이 적용됐다. 모두 `--local`이며 `--remote`는 쓰지 않았다.

기기 저장 스크립트 테스트는 토큰을 stdout에 찍지 않았고, 키 백업으로 다른 device id를 만들면서 데이터 키는 복원했다. 약 1628.9997ms, 실제 DPAPI다.

## 단계별 수동 절차

작업 디렉터리는 저장소 루트다.

```powershell
Set-Location -LiteralPath "W:\side_projects\cursor trailer"
```

아래 단계는 한 스크립트로 이어서 실행하지 않는다.

### 1. Cloudflare 로그인

승인 후에만 실행한다. 이 세션에서는 로그인하지 않았다.

```powershell
npx wrangler login
```

Wrangler는 사용 텔레메트리를 수집한다고 안내했다. 끄려면 Wrangler telemetry 문서의 환경 변수를 확인한 뒤 그 단계에서만 설정한다. Cloudflare API 토큰을 저장소나 Worker 변수에 넣지 않는다.

### 2. D1 생성

승인 후에만 실행한다. 만들 대상은 `noah-prod` 하나다. 로컬 placeholder id로 이 명령을 실행하지 않는다.

```powershell
Set-Location -LiteralPath "W:\side_projects\cursor trailer\apps\worker"
npx wrangler d1 create noah-prod
```

출력된 `database_id`를 메모한다. 토큰이나 계정 API 키는 출력에 남지 않아야 한다.

### 3. DB binding

승인 후에만 `apps/worker/wrangler.jsonc`의 `env.production` 안 `database_id`를 2단계 값으로 바꾼다. `database_name`은 `noah-prod`, binding 이름은 `DB`로 둔다. 기본 환경의 `noah-local-test` id는 바꾸지 않는다.

### 4. 원격 migration

3단계를 저장한 뒤에만 실행한다. `--local`을 빼면 원격이다.

```powershell
Set-Location -LiteralPath "W:\side_projects\cursor trailer\apps\worker"
npx wrangler d1 migrations apply noah-prod --remote --env production
```

### 5. vault와 토큰 해시 등록

토큰 원문을 명령 인자, SQL 파일, 셸 기록에 넣지 않는다. 표준 입력으로만 넘긴다.

```powershell
Set-Location -LiteralPath "W:\side_projects\cursor trailer"
$secure = Read-Host -AsSecureString "기기 토큰"
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  $hash = $plain | node ".\apps\worker\scripts\print-token-hash.mjs"
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}
$sql = Join-Path $env:TEMP "noah-device-register.sql"
@(
  "INSERT INTO vaults (vault_id, created_at) VALUES ('<vault-uuid>', '2026-11-15T00:00:00.000Z');"
  "INSERT INTO devices (device_id, vault_id, token_hash, revoked_at, created_at) VALUES ('<device-uuid>', '<vault-uuid>', '$hash', NULL, '2026-11-15T00:00:00.000Z');"
) | Set-Content -LiteralPath $sql -Encoding utf8
Set-Location -LiteralPath "W:\side_projects\cursor trailer\apps\worker"
npx wrangler d1 execute noah-prod --remote --env production --file $sql
Remove-Item -LiteralPath $sql
```

`$hash`는 해시이며 토큰이 아니다. `<vault-uuid>`와 `<device-uuid>`는 PC의 DPAPI 기록과 같아야 한다. 이 SQL을 저장소에 커밋하지 않는다.

### 6. Worker 배포

4단계와 5단계가 끝난 뒤에만 실행한다.

```powershell
Set-Location -LiteralPath "W:\side_projects\cursor trailer\apps\worker"
npx wrangler deploy --env production
```

`--latest`, `--upload-source-maps`, `--logpush`를 붙이지 않는다.

### 7. HTTPS 확인

배포된 `https://` 주소만 연다. loopback HTTP는 테스트 모드 전용이다.

```powershell
Invoke-WebRequest -Uri "https://<worker-host>/v1/sync-state" -Method GET
```

인증이 없으면 401이어야 한다. 토큰을 이 명령에 붙이지 않는다. 토큰 포함 확인은 8단계 파일에서 읽은 값을 `Authorization` 헤더로 보내고, 그 명령을 셸 기록에 남기지 않는 별도 스크립트로 한다.

### 8. PC A 비밀 저장

로컬만 실행한다. 토큰 파일은 저장소 밖에 만들고, 평문이라는 경고가 stderr에 나온다. stdout에는 device id만 나온다.

```powershell
Set-Location -LiteralPath "W:\side_projects\cursor trailer"
node ".\apps\client\scripts\init-device-store.mjs" --store "$env:LOCALAPPDATA\CursorMemoryBridge" --vault-id "<vault-uuid>" --key-id "<key-uuid>" --token-file "$env:LOCALAPPDATA\CursorMemoryBridge-token.txt"
```

이 토큰은 기기 Bearer 토큰이다. Cloudflare API 토큰이 아니다.

### 9. PC B 키 복원

PC A의 DPAPI 파일을 복사하지 않는다. 키 백업 파일과 복구 비밀만 쓴다. 복구 비밀은 표준 입력이다.

```powershell
Set-Location -LiteralPath "W:\side_projects\cursor trailer"
Get-Content -LiteralPath "<복구-비밀-파일>" -Raw | node ".\apps\client\scripts\restore-device-store.mjs" --store "$env:LOCALAPPDATA\CursorMemoryBridge" --key-backup "<키-백업-파일>" --token-file "$env:LOCALAPPDATA\CursorMemoryBridge-token.txt"
```

새 device id와 새 서버 토큰이 만들어진다. 데이터 키만 백업과 같다. PC B의 해시는 5단계를 B의 값으로 다시 승인해야 등록된다.

### 10. 프로젝트 연결

```powershell
node ".\apps\client\dist\cli.js" project register --store "$env:LOCALAPPDATA\CursorMemoryBridge" --path "<프로젝트 경로>"
```

경로는 canonicalize된다. Git remote만으로 합치지 않는다.

### 11. 테스트 왕복

프로덕션 origin을 HTTPS로 저장한 뒤 한 번만 동기화한다. 토큰은 DPAPI에서 읽는다.

```powershell
node ".\apps\client\dist\cli.js" sync origin --store "$env:LOCALAPPDATA\CursorMemoryBridge" --origin "https://<worker-host>" --mode production
node ".\apps\client\dist\cli.js" sync once --store "$env:LOCALAPPDATA\CursorMemoryBridge"
```

두 물리 PC에서 이 단계를 실행하지 않았다.

### 12. Hook과 MCP

계획만 출력한다. 파일을 쓰지 않는다. 설치는 별도 승인 뒤 사용자가 직접 복사한다.

```powershell
node ".\apps\client\dist\cli.js" hooks plan --hooks "<기존-hooks.json>" --command "node .\apps\client\dist\hook-entry.js noah-memory-bridge-hook"
node ".\apps\client\dist\cli.js" mcp plan --mcp "<기존-mcp.json>" --store "$env:LOCALAPPDATA\CursorMemoryBridge" --command "node" --project-id "<project-uuid>"
```

### 13. 자동 실행

등록하지 않는다. `-Approved` 없이 실행하면 `approval_required`로 끝난다. 등록과 제거는 서로 다른 승인이다.

```powershell
# 등록은 승인 후에만 -Approved 를 붙인다.
# powershell.exe -NoProfile -NonInteractive -File ".\apps\client\scripts\sync-task.ps1" -Action register -Approved -Executable "<node.exe>" -Argument "<따옴표로 감싼 인자>"
# 제거도 별도 승인 후에만 실행한다.
# powershell.exe -NoProfile -NonInteractive -File ".\apps\client\scripts\sync-task.ps1" -Action remove -Approved
```

## 승인 대기

지금 실행하지 않은 원격·사용자 변경은 다음뿐이다.

- `wrangler login`
- `wrangler d1 create noah-prod`
- production `database_id` 교체
- `wrangler d1 migrations apply noah-prod --remote --env production`
- 원격 `vaults`·`devices` 해시 등록
- `wrangler deploy --env production`
- 사용자 `hooks.json`과 `mcp.json` 수정
- 작업 스케줄러 등록

이 중 승인한 단계만 따로 실행한다.
