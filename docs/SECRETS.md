# 비밀 저장

Cursor Memory Bridge(project noah)의 Windows 클라이언트 비밀 처리다. Cursor 공식 제품이 아니다. JavaScript 메모리에서 비밀이 완전히 지워진다고 보장하지 않는다.

## 이벤트 암호화

평문은 `node:crypto`의 AES-256-GCM으로 봉인한다. 데이터 키는 32바이트, nonce는 12바이트, authentication tag는 16바이트다. AAD는 `docs/PROTOCOL.md`의 canonical 텍스트다. 압축은 하지 않는다.

첫 로컬 저장이 envelope를 확정한다. 같은 이벤트를 다시 보내면 그 파일을 그대로 재사용하고 다시 암호화하지 않는다. 같은 키와 nonce로 다른 평문을 암호화하면 `nonce_key_reused`이며 새 암호문을 만들지 않는다.

인증에 실패하면 평문을 반환하지 않는다. 암호문과 복호화된 JSON은 32 KiB를 넘으면 거부한다.

## 기기와 키

vault 데이터 키는 두 PC가 공유한다. `device_id`와 서버 인증 토큰은 PC마다 `randomBytes`로 따로 만든다. 토큰은 데이터 키에서 HKDF로 파생하지 않는다. 해시 등록이 성공하면 평문 토큰 파일을 지운다. 그 다음 동기화는 DPAPI 안의 토큰만 읽는다.

각 PC의 DPAPI 파일은 그 PC의 CurrentUser로만 연다. PC A의 DPAPI 파일을 PC B로 복사하는 복구 기능은 없다. 데이터 키는 키 백업과 복구 비밀로만 옮긴다. 암호문 이벤트 백업은 그와 별도이며 서버 토큰과 데이터 키를 담지 않는다. 절차는 `docs/RECOVERY.md`다. 자동 키 교체는 없다.

## DPAPI

`apps/client/scripts/dpapi.ps1`은 고정된 스크립트다. 사용자 입력을 스크립트 소스에 넣지 않는다. 클라이언트는 `powershell.exe`를 인자 배열로 실행한다.

- `-NoProfile`
- `-NonInteractive`
- `-File`
- 설치 경로의 `dpapi.ps1`
- `protect` 또는 `unprotect`

비밀 바이트는 stdin으로 들어가고 결과 바이트는 stdout으로 나온다. 인자, 환경 변수, 오류 문장에는 비밀을 넣지 않는다. 스크립트 해시가 코드에 고정된 값과 다르면 실행하지 않는다.

이 PC의 Windows PowerShell 5.1에서 CurrentUser `ProtectedData` 왕복은 성공했다. 실행 정책의 CurrentUser 값은 RemoteSigned였고, 로컬 스크립트 실행을 위해 사용자 정책을 바꾸지 않았다. 실패하면 평문 파일로 저장하지 않는다.

mock SecretStore는 `apps/client/test/mock-secret-store.test.ts` 안에만 있다. 프로덕션 진입점은 그것을 내보내지 않는다.

## 복구 비밀

초기 복구 비밀은 짧은 비밀번호가 아니라 32바이트 난수다. 입력은 숨김이고 두 번 같아야 한다. 불일치 오류에는 입력값을 넣지 않는다.

백업 키는 `hkdfSync("sha256", recoverySecret, salt, info, 32)`다.

- salt는 `noah-backup-salt/1`과 백업마다 다른 32바이트 난수를 이은 값이다
- info는 `noah-backup-context/1`이다
- 백업 파일에 버전, KDF 이름, salt 버전, context 버전, 난수 salt가 평문으로 있다
- 암호문 안에는 vault의 데이터 키만 있다
- 서버 인증 토큰은 백업에 넣지 않는다

복구 비밀 파일은 사용자가 경로를 지정하고 승인한 뒤 한 번만 만든다. 파일에는 평문 비밀이라는 경고가 있다. 백업 파일과 같은 경로면 거부한다. 클립보드 복사는 제공하지 않는다. 키 백업은 `backup key`, 복구 비밀 파일은 `recovery export`로 만든다. 명령은 `docs/RECOVERY.md`에 있다.

복구 파일은 그 자체로 비밀이다. 백업과 다른 곳에 보관해야 한다.
