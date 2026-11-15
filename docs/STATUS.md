# STATUS

일시: 2026-11-15

현재 단계: 10단계 배포 준비.

완료 상태: 로컬 검사, 로컬 D1 migration, Worker dry-run 번들 검사, 배포 절차 문서를 마쳤다. 원격 D1 생성, migration, Worker 배포, Cursor 설정 변경, 작업 스케줄러 등록은 하지 않았다. 실제 배포 준비 완료가 아니다.

## 1. 변경 파일

- `apps/worker/wrangler.jsonc`
- `apps/worker/migrations/0001_initial.sql`
- `apps/worker/scripts/print-token-hash.mjs`
- `apps/client/scripts/init-device-store.mjs`
- `apps/client/scripts/restore-device-store.mjs`
- `apps/client/test/device-store-scripts.test.ts`
- `docs/DEPLOY.md`
- `docs/DEVELOPMENT.md`
- `README.md`
- `docs/STATUS.md`

## 2. 구현 사항

Wrangler 4.162.0과 `compatibility_date` `2026-11-15`를 고정했다. 로컬 DB 이름은 `noah-local-test`, production 이름은 `noah-prod`다. 둘의 database id는 서로 다른 placeholder이며 원격 데이터베이스가 아니다. source map 업로드와 invocation log는 꺼 두었다.

migration `0001_initial.sql`은 vaults, devices, events와 인덱스를 만든다. 토큰 원문 해시는 표준 입력 스크립트로만 만들고, 명령 인자로 토큰을 받지 않는다. 기기 저장과 키 복원 스크립트는 stdout에 device id만 출력한다. Cloudflare API 토큰과 관리 자격 증명은 클라이언트에 넣지 않는다.

원격 작업은 `docs/DEPLOY.md`에 단계별로 나눠 적었다. 한 스크립트로 묶지 않았다.

## 3. 실행한 명령과 실제 결과

`npm test`는 종료 코드 0이었다. 테스트 80개 통과, 0개 실패, `duration_ms` 9332.1409.

그 뒤 기기 저장 스크립트 테스트 1개가 추가로 통과했다. 약 1628.9997ms였고 실제 DPAPI를 사용했다. stdout에는 토큰이 없었다.

`wrangler d1 migrations apply noah-local-test --local`을 빈 로컬 DB에 적용해 `0001_initial.sql` 명령 5개가 성공했다. 행을 넣은 기존 로컬 DB에 다시 적용하면 `No migrations to apply`였고 `vault_id` `00000000-0000-4000-8000-000000000001`은 남아 있었다. `noah-prod`도 `--env production --local`로 따로 적용됐다. `--remote`는 쓰지 않았다.

`wrangler deploy --dry-run --upload-source-maps false`는 업로드하지 않고 끝났다. 번들 크기는 792.02 KiB, gzip 125.76 KiB였다. 출력 디렉터리에는 source map이 없었다. 번들에서 `node:` import와 토큰 원문은 찾지 못했다.

Windows 필수 검증은 이전 단계와 같다. 실제 DPAPI와 PowerShell 한글·공백 경로는 자동 테스트에서 통과했다. 두 물리 PC와 새 Windows 계정 복원은 여전히 미실행이다.

`npm audit`의 moderate 7건은 개발 의존성 `minimatch`이며 런타임 경로가 아니다.

## 4. 남은 오류와 제약

자동 테스트 실패는 없다. 배포를 막는 항목은 남아 있다.

- 두 물리 PC 왕복 미실행. 심각도 높음.
- 새 Windows 계정 또는 다른 PC 복원 미실행. 심각도 높음.
- Cursor 앱 안에서 Hook·MCP 미실행. 심각도 중간.
- 전역 rate limit 없음. 심각도 높음.
- production database id는 placeholder다. 원격 적용 전에 승인된 생성 결과로 바꿔야 한다.
- Wrangler는 dry-run 중 익명 텔레메트리 안내를 출력했다. 계정 데이터는 보내지 않았다.

## 5. 다음 단계 진입 가능 여부

배포 절차와 로컬 검증은 문서화됐다. 원격 변경은 사용자 승인을 기다린다. 승인되지 않은 `wrangler login`, `d1 create`, 원격 migration, 해시 등록, `deploy`, Cursor 설정 수정, 작업 스케줄러 등록은 실행하지 않는다. 실제 배포 준비 완료로 판정하지 않는다.
