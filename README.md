# Cursor Memory Bridge (project noah)

Windows 11에서 Cursor 작업 맥락을 이어받기 위한 비공식 보조 도구다. Cursor 공식 제품이 아니다.

2단계부터 데이터 계약은 `packages/protocol`에 있고, Windows 클라이언트와 Worker가 그 계약을 함께 쓴다. 원격 D1과 Cursor 설정은 바꾸지 않았다.

## 실행

Node.js 24.16.0과 PowerShell에서 실행한다.

```powershell
Set-Location -LiteralPath "W:\side_projects\cursor trailer"
npm ci
npm test
Get-Content -LiteralPath ".\test\fixtures\before-submit-prompt.json" -Raw -Encoding utf8 | node ".\src\hook-probe.ts"
```

계약은 `docs/PROTOCOL.md`, 비밀 저장은 `docs/SECRETS.md`, 패키지 경계는 `docs/ARCHITECTURE.md`, Hook 수집은 `docs/HOOKS.md`, 로컬 D1은 `docs/D1.md`, Windows 동기화는 `docs/SYNC.md`, 로컬 MCP는 `docs/MCP.md`, 한계는 `docs/LIMITATIONS.md`, 배포 절차는 `docs/DEPLOY.md`, 테스트 범위는 `docs/TEST-PLAN.md`에 있다. 배포 준비 완료가 아니다. 원격 변경은 사용자 승인 전에 하지 않는다. 선택 설치는 `docs/INSTALL.md`에 있다. 사용자 `hooks.json`은 수정하지 않았고, 원격 D1도 만들지 않는다.

## 문서

- `docs/API-COMPATIBILITY.md`
- `docs/THREAT-MODEL.md`
- `docs/adr/0001-runtime-and-storage.md`
- `docs/HOOKS.md`
- `docs/D1.md`
- `docs/SYNC.md`
- `docs/MCP.md`
- `docs/STATUS.md`
