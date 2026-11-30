# Hook 수집과 프로젝트 연결

이 도구는 Cursor 공식 제품이 아니다. 5단계는 사용자가 명시적으로 등록한 프로젝트에서 관찰된 요청과 최종 응답을 로컬 암호문으로 남긴다. 내부 대화 전체, Agent thought, tool 출력, 첨부 파일 내용과 경로는 수집하지 않는다.

사용자 `hooks.json`은 수정하지 않는다. 설치는 `--dry-run` 계획만 만든다.

## 프로젝트 연결

프로젝트 경로는 끝 구분자를 정리하고, junction과 symlink를 실제 디렉터리로 푼 뒤 등록한다. 같은 실제 경로는 대소문자와 끝 구분자가 달라도 같은 `project_id`다. 새 경로에는 무작위 `project_id`를 부여한다.

다른 PC에서는 기존 `project_id`와 그 PC의 로컬 경로를 `project link`로 직접 연결한다. Git remote URL이 같아도 프로젝트를 합치지 않는다. remote URL을 넘기면 사용자 이름과 비밀번호를 제거한 주소만 저장하고, URL로 해석할 수 없으면 저장하지 않는다.

multi-root 작업 공간에서 등록된 프로젝트가 둘 이상이면 이벤트를 저장하지 않고 `ambiguous_workspace` 경고만 남긴다. 등록되지 않은 작업 공간은 `not_opted_in`이며 프롬프트를 저장하지 않는다.

`task_id`는 Cursor `conversation_id`와 별도다. `task select`로 현재 작업을 고른다. 고르지 않으면 프로젝트마다 고정된 미선택 작업 ID를 쓰며, 매 턴마다 수동 입력을 요구하지 않는다.

## Hook

| Hook | 수집 | 응답 |
| --- | --- | --- |
| `beforeSubmitPrompt` | `prompt` 텍스트만 | `{"continue":true}` |
| `afterAgentResponse` | 최종 `text`만 | `{}` |
| `stop` | `status`와 턴 종료 | `{}`. `followup_message`를 만들지 않는다 |
| `sessionStart` | 저장하지 않음 | 짧은 로컬 상태와 MCP 조회 안내를 선택적으로 넣는다 |

로컬 기록이 실패해도 Cursor 응답은 그대로 두고 `record_failed` 경고만 남긴다. 이 Hook은 비밀정보 유출을 막기 위한 차단 장치가 아니다. `beforeSubmitPrompt`에서 비밀이 보여도 프롬프트를 거부하지 않는다.

`sessionStart`는 네트워크를 기다리지 않는다. 추가 맥락은 최신 기억 주입이 성공했다고 말하지 않는다. `transcript_path`는 열지 않는다. `user_email`, `model_params`, attachments는 버린다.

`conversation_id` 또는 `generation_id`가 비어 있으면 다른 대화의 ID를 빌려 합치지 않는다. 각 이벤트는 자신의 ID에서 파생한 식별자를 받는다.

## 중복과 크기

중복 판단은 Hook 종류, 원본 대화 ID, 원본 generation ID, 정규화한 본문의 SHA-256을 함께 본다. 정규화는 NFC, 앞뒤 공백 제거, 연속 공백 축소만 하며 대소문자는 바꾸지 않는다. 본문이 같아도 generation이 다르면 별도 요청으로 저장한다.

평문이 32 KiB를 넘으면 본문을 저장하지 않고 `oversized_omitted` 경고를 남긴다. 본문을 잘라 저장하지 않는다.

## 마스킹

암호화 전에 일부 비밀 패턴을 `[redacted]`로 바꾼다. 대상은 PEM private key, `github_pat_`, `ghp_`, `sk-`, `AKIA`로 시작하는 키 형태, Bearer 토큰, `api_key`/`token`/`password`/`secret` 할당이다.

이 필터는 완전하지 않다. 패턴에 없는 비밀, 분할된 비밀, 다른 언어로 적힌 비밀은 남을 수 있다. 마스킹은 저장 전 위생이며 유출 차단이 아니다.

## 수동 checkpoint

`checkpoint`는 현재 목표, 완료, 막힌 점, 다음 행동, 결정, 출처(`agent_reported` 또는 `machine_observed`)를 한 번에 저장한다. 모든 턴에 요구하지 않는다. checkpoint가 없으면 복원 fallback은 최근 요청과 최종 응답이다. 에이전트가 보고한 사실과 기계가 관찰한 사실은 구분한다.

## 설치 계획

`hooks plan`은 기존 파일을 읽기만 한다. 우리가 소유한 명령은 `noah-memory-bridge-hook` 표시가 있는 명령이다. 그 표시가 없는 기존 Hook은 유지하고, 소유한 항목만 계획에서 바꾸거나 뺀다. `failClosed` 같은 기존 보안 설정을 끄지 않는다. 출력에는 병합 결과와 원래 문서의 rollback 계획이 들어 있다.

Cursor는 이 저장소를 작업 디렉터리로 두고 Hook을 실행하지 않는다. 계획의 명령은 `node.exe` 절대 경로와 `hook-entry.js` 절대 경로다. 공백이나 한글이 있으면 따옴표로 감싼다. 상대 경로 `node .\apps\client\dist\hook-entry.js`를 사용자 Hook에 넣지 않는다.

```powershell
Set-Location -LiteralPath "W:\side_projects\cursor trailer"
$node = (Get-Command node).Source
$hook = (Resolve-Path -LiteralPath ".\apps\client\dist\hook-entry.js").Path
$hookCommand = "`"$node`" `"$hook`" noah-memory-bridge-hook"
node ".\apps\client\dist\cli.js" hooks plan --hooks ".\docs\examples\hooks.json" --command $hookCommand
```

소유 표시가 있는 명령은 계획 안에서 이 프로세스의 `node.exe`와 CLI 옆 `hook-entry.js` 절대 경로로 바뀐다. 예제 파일이 없어도 명령은 계획을 출력하고 파일을 만들지 않는다. 실제 Cursor `hooks.json`에는 적용하지 않는다.
