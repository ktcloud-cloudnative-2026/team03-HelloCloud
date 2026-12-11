# chat 데이터 구조 (심화 변경분)

[← ERD](README.md) · 원본: [기본 프로젝트 chat 데이터 구조](../../erd/chat.md)

chat DB는 [기본 프로젝트 chat 데이터 구조](../../erd/chat.md)를 그대로 따르고, 심화에서는 아래만 바뀝니다.

| 컬렉션 | 바뀌는 것 | 이유 |
|---|---|---|
| `messages` | `senderType`에 `SYSTEM` 추가 | 장애 알림을 시스템 메시지로 저장(US-19) |
| `messages` | `alertFingerprint` 추가(시스템 메시지만) | 같은 장애 알림이 다시 와도 한 번만 저장 |

| 컬렉션 | 인덱스 | 이유 |
|---|---|---|
| `messages` | `channelId + alertFingerprint` 중복 금지(값이 있을 때만) | 재시도 · 재전송으로 메시지가 늘지 않음 |
