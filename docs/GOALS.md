# 목표

Cursor Memory Bridge(임시 이름, 내부 별칭 project noah)는 Windows 11 전용 비공식 보조 도구다. Cursor 공식 제품이 아니며, 문서·인터페이스·저장소 설명에서 공식 제품이나 공식 기능으로 읽히는 표현을 쓰지 않는다.

## 이어받을 맥락

Windows 11 PC 두 대에서 Cursor 작업 맥락을 이어받는다. 예상하는 사용은 대부분 한 PC를 종료한 뒤 다른 PC를 켜는 순서다.

복원하는 내용은 다음이다.

- 이전 목표
- 결정
- 최근 요청과 응답
- 막힌 점
- 다음 행동

## 기록 방식

Git 커밋, 수동 Markdown 정리, ZIP 전달 없이 기록한다.

사용하는 연결은 다음으로 고정한다.

- Cursor 공식 Hooks
- 로컬 stdio MCP
- Cloudflare Workers와 D1. 서버에는 암호문만 저장한다.

서버에서는 AI 요약, 벡터 검색, 복호화를 하지 않는다.

## 복제하지 않는 것

기존 Cursor 채팅창이나 Cursor 내부 실행 상태를 복제하지 않는다. Cursor 내부 DB를 읽거나 수정하지 않는다.

## 초기 범위 밖

공개 회원가입, 웹 대시보드, WebSocket, R2, 외부 요약 AI는 초기 범위에서 제외한다.
