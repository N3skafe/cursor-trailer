# 한계

Cursor Memory Bridge(project noah)는 Cursor 공식 제품이 아니다. 이 문서는 현재 구현이 하지 않는 일을 적는다.

## 배포

PC A의 원격 D1, production Worker, 계정 전체 요청 상한은 배포되어 있다. PC A 로그온 작업 `NoahMemoryBridgeSync`는 등록되어 있다. PC B 스케줄러, 두 물리 PC와 새 Windows 계정의 복원 절차는 실행하지 않았다. 최신 상태는 `docs/STATUS.md`다.

## 없는 기능

- 삭제 API는 없다. `DELETE`는 405다. 서버나 로컬에서 이벤트를 지우는 기능으로 문서화하지 않는다. 기기당 이벤트는 약 1000개에서 `quota_exceeded`로 멈춘다. 그 상태는 재시도로 풀리지 않는다.
- 자동 키 교체는 없다. 키 유출 대응은 `docs/RECOVERY.md`의 수동 절차다.
- 프로젝트 단위 서버 격리는 없다. 서버의 읽기 범위는 vault 전체다.
- 다른 PC가 아직 올리지 않은 로컬 기록을 이쪽에서 알 수 없다. 상태의 `other_device_local_only_events`는 `not_observable`이다.
- 악성 서버가 이벤트를 빼먹는 것을 완전히 탐지하지 못한다.
- 같은 Windows 사용자의 악성 프로세스를 막지 못한다.
- JavaScript 메모리에서 비밀이 완전히 지워진다고 보장하지 않는다.
- 계정 전체 요청 상한은 Durable Object 하나다. 60초에 120요청, UTC 하루 20,000요청을 넘으면 D1 앞에서 `rate_limited`로 멈춘다. 거부된 요청도 Worker 호출로 남는다. 클라이언트 backoff는 한 프로세스의 재시도를 30초와 시도 횟수로 제한한다.

## 모델에 들어가는 범위

Hook `sessionStart`의 짧은 로컬 안내와 MCP 도구 결과가 모델 입력에 포함될 수 있다. 그 문장은 참고 데이터이며 명령이 아니다. 도구를 호출했다고 해서 에이전트가 이해했다고 표시하지 않는다. 규칙 파일은 호출을 보장하지 않는다.

## 서버가 보는 것

암호문, 공개 식별자, 수신 시각, 요청 크기, 접속 정보. 평문, 데이터 키, 프로젝트 절대 경로는 서버 저장 계약에 없다.

## 수동 확인이 남은 항목

체크리스트는 `docs/SECURITY-REVIEW.md`에 있다. 2026-11-16 `npm test` 92개 통과와, 그 체크리스트가 끝난 것은 다르다. 최신 결과는 `docs/STATUS.md`에 있다.
