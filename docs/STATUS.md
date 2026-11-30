# STATUS

일시: 2026-11-16

현재 단계: 루트 probe TypeScript 프로젝트 연결. 에디터가 `src/hook-probe.ts`와 `src/mcp-probe-server.ts`를 Node 타입 없는 고아 파일로 보지 않게 했다.

완료 상태: `src/tsconfig.json`이 두 probe를 `NodeNext`와 `@types/node`로 검사한다. `npm run typecheck`와 `npm test`는 통과했다. probe 동작, 원격 D1, Worker 배포, Cursor 설정은 바꾸지 않았다. 실제 배포 준비 완료가 아니다.

## 1. 변경 파일

- `src/tsconfig.json`
- `docs/STATUS.md`

## 2. 구현 사항

루트 `tsconfig.json`은 `"files": []`인 solution이고 `packages/*`, `apps/*`만 참조한다. `src/**/*.ts`는 `tsconfig.tests.json`에만 들어 있어서 `tsc -p tsconfig.tests.json`은 통과하고, 에디터는 가장 가까운 `tsconfig.json`이 없어 파일을 고아 프로젝트로 열었다.

`src/tsconfig.json`을 추가했다. `../tsconfig.base.json`을 상속하고 `noEmit: true`, `types: ["node"]`, `include: ["./**/*.ts"]`다. `hook-probe.ts`와 `mcp-probe-server.ts`가 이 프로젝트에 들어간다. solution `references`에는 넣지 않았다. `composite`와 emit을 켜면 `tsc -b` 쪽 설정이 바뀐다.

`tsconfig.tests.json`의 `src/**/*.ts` include는 유지했다. probe 소스, 진단 내용, stdout 프로토콜은 바꾸지 않았다. `noUncheckedIndexedAccess`에서 새 색인 접근 오류는 나오지 않았다.

## 3. 실행한 명령과 실제 결과

```powershell
Set-Location -LiteralPath "W:\side_projects\cursor trailer"
npx tsc -p src/tsconfig.json --noEmit --pretty false
npm run typecheck
npm test
```

세 명령 모두 종료 코드 0.

`tsc -p src/tsconfig.json`은 출력이 없고 종료 코드 0이었다. `npm run typecheck`는 `tsc -b`와 `tsc -p tsconfig.tests.json --noEmit`까지 종료 코드 0이었다.

`npm test`는 빌드, typecheck, lint 뒤에 테스트 92개 통과, 0개 실패, `duration_ms` 38317.3771.

에디터 진단에서 `src/hook-probe.ts`, `src/mcp-probe-server.ts`, `src/tsconfig.json` 오류는 0개였다.

`npm`은 `devdir` 환경 설정 경고를 출력했다. 테스트 실패는 아니다.

## 4. 남은 오류와 제약

이 변경으로 아래 배포 제약이 줄지는 않았다.

- 두 물리 PC 왕복 미실행. 심각도 높음.
- 새 Windows 계정 또는 다른 PC 복원 미실행. 심각도 높음.
- 공개 호스트가 없다. `workers_dev` 또는 사용자 도메인은 승인 전이다. 심각도 높음.
- production database id는 placeholder다. 원격 적용 전에 승인된 생성 결과로 바꿔야 한다.
- 전역 rate limit 없음. 기기 할당량 1000은 그 기기의 하드 스톱이며 Durable Objects가 아니다. 심각도 높음.
- Cursor 앱 안에서 Hook·MCP 미실행. 심각도 중간.
- 문서의 PowerShell UTF-8 파이프로 복구 파일을 넣는 절차는 자동 테스트에서 실행하지 않았다. 심각도 중간.
- 이벤트 백업을 만든 뒤 중간에 실패시켜 새 디렉터리만 지우는 분기는 별도 테스트가 없다. 심각도 낮음.
- `sync watch`는 24시간 뒤 프로세스 안에서 끝난다. 그 종료를 이번 단계에서 따로 고치지 않았다.

## 5. 다음 단계 진입 가능 여부

루트 probe의 에디터 타입 연결은 끝났다. 원격 변경은 사용자 승인을 기다린다. 승인되지 않은 `wrangler login`, `d1 create`, 원격 migration, 해시 등록, `deploy`, `workers_dev` 또는 route 변경, Cursor 설정 수정, 작업 스케줄러 등록은 실행하지 않는다. 실제 배포 준비 완료로 판정하지 않는다.
