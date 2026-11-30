# STATUS

일시: 2026-11-30

현재 단계: C단계 PC A 공개 호스트·sync 완료. Hook opt-in 경로 정규화 수정. PC B와 작업 스케줄러는 아직이다.

완료 상태: production Worker·sync·MCP는 동작한다. Cursor Hook이 Windows `workspace_roots` 형식(`/W:/...`) 때문에 `not_opted_in`이던 문제를 `canonicalize-path`에서 정규화해 고쳤다. 앱에서 새 채팅으로 재확인이 필요하다. 작업 스케줄러와 PC B는 하지 않았다.

## 1. 변경 파일

- `apps/worker/wrangler.jsonc` (`workers_dev: true`, `preview_urls: false`)
- `apps/client/src/canonicalize-path.ts` (Cursor Windows `workspace_roots` 정규화)
- `apps/client/src/index.ts` (`normalizeWorkspaceRootPath` export)
- `apps/client/test/hook-collect.test.ts`
- `docs/STATUS.md`
- 저장소 밖: sync settings / hooks / mcp

## 2. 구현 사항

- `wrangler deploy --env production` 성공. Version `00000000-0000-4000-8000-000000000001`.
- Preview URL 기본 활성 경고를 피하려고 production에 `preview_urls: false`를 넣었다.
- `sync origin` / 무토큰 401 / `sync once` 성공.
- MCP `noah-memory-bridge` Connected, `memory_status`로 등록 projectId 확인.
- Hook은 project 등록이 있어도 Cursor가 `/W:/side_projects/cursor trailer` 형태 roots를 보내 `not_opted_in`이었다. 선행 `/`와 `file://`를 정규화하도록 수정.
- Hook 수집·원격 sync는 동작 확인: `hook test 816`이 로컬 recall/search와 D1 `server_seq`에 존재. `sync once` 후 `unsent:0`, `aligned_with_last_check:true`, `local_cursor`=`server_latest_seq`.
- 에이전트가 sessionStart의 pending upload를 “sync 실패/stale”로 오해하지 않도록 sessionStart·`memory_status` 안내 문구를 고침.

## 3. 실행한 명령과 실제 결과

공개 호스트:

- `https://<worker-name>.<account-subdomain>.workers.dev`

로컬 ID:

- vault_id: `00000000-0000-4000-8000-000000000001`
- key_id: `00000000-0000-4000-8000-000000000001`
- device_id: `00000000-0000-4000-8000-000000000001`
- project_id: `00000000-0000-4000-8000-000000000001`
- token_hash: (redacted)

원격:

- D1: `noah-prod` / `00000000-0000-4000-8000-000000000001`
- Worker version: `00000000-0000-4000-8000-000000000001`

## 4. 남은 오류와 제약

- 전역 rate limit 없음. 공개 workers.dev URL이 활성화됨. 심각도 높음.
- 작업 스케줄러 미등록. 심각도 중간.
- PC B 키 복원·기기 등록·project link 미실행. 심각도 높음.
- Cursor 앱 안 Hook/MCP 실사용은 재시작 후 수동 확인. 심각도 중간.

## 5. 다음 단계 진입 가능 여부

PC A sync 경로는 열렸다. 스케줄러 등록과 PC B 절차는 별도 승인 후에만 진행한다.
