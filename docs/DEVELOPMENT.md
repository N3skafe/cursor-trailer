# 개발 규칙

Cursor Memory Bridge(project noah)는 현재 단계에서 요청한 범위만 구현한다.

## 구현 전 확인

구현 전에 관련 기존 코드와 `docs/STATUS.md`를 읽는다. 기존 저장소가 있으면 변경 전에 충돌 여부를 확인한다. 기존 사용자 파일은 덮어쓰지 않는다.

패키지 이름, 버전, Cursor Hook 스키마, MCP API를 추측하지 않는다. 공식 문서와 실제 설치 버전을 확인한다. 확인할 수 없으면 불확실성을 문서화하고 막히는 지점을 보고한다.

## 검증과 보고

실제 구현 없이 mock 테스트만 통과시켜 완료로 보고하지 않는다. 테스트 미실행을 성공으로 표현하지 않는다. 오류를 숨기거나 실패 테스트를 삭제하지 않는다.

## 실행 환경

모든 CLI와 README 실행 예시는 Windows PowerShell 기준으로 작성한다. 한글과 공백이 있는 경로를 지원한다.

```powershell
Set-Location -LiteralPath "<저장소 경로>"
Get-ChildItem -LiteralPath "<저장소 경로>" -Force
```

## 승인 없이 하지 않는 작업

실제 배포, 원격 DB 변경, 사용자 Cursor 설정 변경, 자동 실행 등록은 명시적인 승인 전에 수행하지 않는다.

## 초기 범위 밖

공개 회원가입, 웹 대시보드, WebSocket, R2, 외부 요약 AI는 초기 범위에서 제외한다.

## 단계 종료 보고

각 단계의 종료 보고는 다음 다섯 가지를 포함한다.

1. 변경 파일
2. 구현 사항
3. 실행한 명령과 실제 결과
4. 남은 오류와 제약
5. 다음 단계 진입 가능 여부

완료 상태는 `docs/STATUS.md`에 저장한다. 비밀값은 기록하지 않는다.

## 문서 위치

| 내용 | 사람용 문서 | Cursor 프로젝트 규칙 |
| --- | --- | --- |
| 목표와 범위 | `docs/GOALS.md` | `.cursor/rules/project-goals.mdc` |
| 보안 원칙 | `docs/SECURITY.md` | `.cursor/rules/security-principles.mdc` |
| 개발 규칙 | `docs/DEVELOPMENT.md` | `.cursor/rules/development-rules.mdc` |
| 완료 상태 | `docs/STATUS.md` | 해당 없음 |
| API 호환성 | `docs/API-COMPATIBILITY.md` | 해당 없음 |
| 위협 모델 초안 | `docs/THREAT-MODEL.md` | 해당 없음 |
| 런타임·저장소 결정 | `docs/adr/0001-runtime-and-storage.md` | 해당 없음 |
| 선택 설치 | `docs/INSTALL.md` | 해당 없음 |
| 데이터 계약 | `docs/PROTOCOL.md` | 해당 없음 |
| 패키지 구조 | `docs/ARCHITECTURE.md` | 해당 없음 |
| 테스트 계획 | `docs/TEST-PLAN.md` | 해당 없음 |
| 비밀 저장 | `docs/SECRETS.md` | 해당 없음 |
| 로컬 저장 | `docs/ARCHITECTURE.md` | 해당 없음 |
| Hook 수집 | `docs/HOOKS.md` | 해당 없음 |
| 로컬 D1 API | `docs/D1.md` | 해당 없음 |
| Windows 동기화 | `docs/SYNC.md` | 해당 없음 |
| 로컬 MCP 기억 | `docs/MCP.md` | 해당 없음 |
| 보안 검토 | `docs/SECURITY-REVIEW.md` | 해당 없음 |
| 복구 | `docs/RECOVERY.md` | 해당 없음 |
| 한계 | `docs/LIMITATIONS.md` | 해당 없음 |
| 배포 준비 | `docs/DEPLOY.md` | 해당 없음 |
| 둘째 PC | `docs/PC-B.md` | 해당 없음 |
