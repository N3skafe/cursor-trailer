# 선택 설치 가이드

이 문서는 로컬 probe를 실행하는 방법과, 승인 뒤 사용한 연결 예를 적는다. 저장소의 `.cursor/hooks.json`과 `.cursor/mcp.json`은 없다. PC A와 PC B의 사용자 설정은 승인 뒤 작성했다.

Cursor Memory Bridge(project noah)는 Cursor 공식 제품이 아니다.

## 버전 확인

```powershell
Set-Location -LiteralPath "<저장소 경로>"
Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version, BuildNumber
$PSVersionTable.PSVersion
node -v
npm -v
(Get-Item -LiteralPath "$env:LOCALAPPDATA\Programs\cursor\Cursor.exe").VersionInfo.ProductVersion
cursor --version
```

이 PC에서 2026-11-15에 확인한 값은 Windows 11 Home 10.0.26200, PowerShell 5.1.26100.9818, Node.js v24.16.0, npm 12.0.2, Cursor 3.29.15다. 2026-12-11에 이 PC의 npm만 12.2.3으로 올렸다. 잠금 런타임은 Node.js 24.16.0이다. `engines`는 npm 버전을 잠그지 않으므로 12.0.2와 12.2.3이 같은 `package-lock.json`을 설치한다. 24.22.3과 26.13.1은 설치하거나 실행하지 않았다.

의존성을 다시 설치할 때:

```powershell
Set-Location -LiteralPath "<저장소 경로>"
npm ci
```

## Hook probe

stdout에는 프로토콜 JSON만 나온다. 진단은 stderr에 나오며 본문, 이메일, 경로를 포함하지 않는다.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
Get-Content -LiteralPath ".\test\fixtures\before-submit-prompt.json" -Raw -Encoding utf8 | node ".\src\hook-probe.ts"
```

다른 픽스처도 같은 방식으로 바꿀 수 있다.

- `.\test\fixtures\after-agent-response.json`
- `.\test\fixtures\stop.json`
- `.\test\fixtures\session-start.json`
- `.\test\fixtures\after-agent-thought.json`
- `.\test\fixtures\invalid-input.txt`

진단을 파일로 보내려면:

```powershell
$env:NOAH_HOOK_DIAG_FILE = Join-Path (Get-Location) "hook-diag.json"
Get-Content -LiteralPath ".\test\fixtures\stop.json" -Raw -Encoding utf8 | node ".\src\hook-probe.ts"
Remove-Item Env:NOAH_HOOK_DIAG_FILE
```

`hook-diag.json`은 본문 없는 진단이다. 필요 없으면 지운다. 이 환경 변수는 위 명령이 끝난 뒤 제거한다.

테스트:

```powershell
Set-Location -LiteralPath "<저장소 경로>"
npm test
```

## MCP probe

서버는 일반 로그를 stdout에 쓰지 않는다. 아래 명령은 클라이언트가 붙을 때까지 stdin을 기다린다. 자동 호출 테스트는 `npm test`가 SDK 클라이언트로 수행한다.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
node ".\src\mcp-probe-server.ts"
```

서버를 직접 띄웠다면 Ctrl+C로 종료한다. 공식 문서의 대화형 검사 도구는 `npx @modelcontextprotocol/inspector`다. 이 스파이크에서는 그 도구를 실행하지 않았고, `@modelcontextprotocol/client` 2.4.0으로 `memory_probe`를 호출했다.

호출에 쓰는 고정 입력은 `{ "probe": "memory-bridge-spike" }`다. 성공 본문은 `memory_probe_ok`다.

## Cursor 연결 예

아래 probe JSON은 승인 전 검토용 예시다. 저장소의 `.cursor/hooks.json`과 `.cursor/mcp.json`은 만들지 않았다. PC A와 PC B의 사용자 설정에는 승인 뒤 `hook-entry.js`와 `noah-memory-bridge`를 넣었다. 그 결과는 `docs/STATUS.md`다. 프로젝트 루트의 `.cursor/hooks.json`은 신뢰된 작업 폴더에서 Cursor가 실행할 수 있다.

프로젝트 훅은 프로젝트 루트가 작업 디렉터리다. 이 저장소 경로는 공백을 포함한다. 상대 경로 `.\src\hook-probe.ts`에는 공백이 없다.

```json
{
  "version": 1,
  "hooks": {
    "sessionStart": [{ "command": "node .\\src\\hook-probe.ts" }],
    "beforeSubmitPrompt": [{ "command": "node .\\src\\hook-probe.ts" }],
    "afterAgentResponse": [{ "command": "node .\\src\\hook-probe.ts" }],
    "stop": [{ "command": "node .\\src\\hook-probe.ts" }]
  }
}
```

`afterAgentThought`는 넣지 않는다. `stop` 설정에 `followup_message`를 만드는 명령도 넣지 않는다. `sessionStart`는 문서상 fire-and-forget이다.

수집 Hook의 설치 계획은 파일을 쓰지 않는다. 소유 표시는 `noah-memory-bridge-hook`이며, 그 표시가 없는 기존 명령은 계획에서 유지한다. 프로젝트 코드 실행을 허용하는 설정을 이 명령으로 바꾸지 않는다.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
node ".\apps\client\dist\cli.js" hooks plan --hooks ".\docs\examples\hooks.json" --command "noah-memory-bridge-hook"
```

위 예시는 계획만 출력한다. 대상 파일이 없으면 빈 계획이고, 파일을 새로 만들지 않는다.

로컬 D1 기기 등록은 HTTP가 아니다. `--remote`와 `--production`은 거부한다. 토큰은 표준 입력으로만 넣고, 출력하지 않는다. 이 명령은 원격 데이터베이스를 만들지 않는다.

기기 저장을 만든 뒤 키 백업과 복구 파일을 만든다. 복구 비밀은 인자로 넘기지 않는다. 각 명령이 숨김으로 두 번 묻는다. 두 명령에 같은 32바이트 base64url을 입력한다. 자세한 순서와 PC B 복원은 `docs/RECOVERY.md`와 `docs/DEPLOY.md`에 있다.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
node ".\apps\client\dist\cli.js" backup key --store "$env:LOCALAPPDATA\CursorMemoryBridge" --dest "$env:LOCALAPPDATA\CursorMemoryBridge-key-backup.json"
node ".\apps\client\dist\cli.js" recovery export --store "$env:LOCALAPPDATA\CursorMemoryBridge" --dest "$env:LOCALAPPDATA\CursorMemoryBridge-recovery.txt" --backup "$env:LOCALAPPDATA\CursorMemoryBridge-key-backup.json"
```

동기화 자동 실행 스크립트는 `apps/client/scripts/sync-task.ps1`이다. `-Approved` 없이는 등록하지 않으며, 이 저장소의 테스트도 그 스위치를 넘기지 않는다.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
$token | node ".\apps\worker\scripts\provision-local.ts" --vault-id "<vault-uuid>" --device-id "<device-uuid>"
```

Cursor가 사용자 환경의 `node`를 찾지 못하면 승인 후 다음 형태를 검토한다. 이 문자열은 Cursor 안에서 실행해 보지 않았다.

```powershell
& "C:\Program Files\nodejs\node.exe" ".\src\hook-probe.ts"
```

MCP probe 예시다. 문서의 stdio 표는 `type`과 `command`를 필수로 둔다. 이 probe 파일은 만들지 않는다. `mcp plan`은 병합 결과와 rollback만 출력한다. 수집 서버의 사용자 `mcp.json`은 승인 뒤에 작성했다.

```json
{
  "mcpServers": {
    "noah-memory-probe": {
      "type": "stdio",
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["${workspaceFolder}\\src\\mcp-probe-server.ts"]
    }
  }
}
```

자동 테스트는 공백이 있는 프로젝트 경로에서 `process.execPath`와 스크립트 절대 경로를 인자 배열로 넘겨 호출에 성공했다. Cursor가 위 probe `mcp.json`을 읽는지는 확인하지 않았다. PC B는 사용자 `mcp.json`의 `noah-memory-bridge`로 `memory_search`를 호출했다.

probe 예시의 연결 확인은 사용자가 설정을 승인한 뒤의 수동 검증으로 남긴다. 수집 Hook과 MCP의 실행 결과는 `docs/STATUS.md`에 있다.
