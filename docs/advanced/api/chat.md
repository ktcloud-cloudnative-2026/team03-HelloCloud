# chat API (심화 변경분)

[← API 명세](README.md) · 원본: [기본 프로젝트 chat API](../../api/chat.md)

chat API는 [기본 프로젝트 chat API](../../api/chat.md)를 그대로 따르고, 심화에서는 아래만 더합니다.

| 주소 | 권한 · 호출하는 곳 | 하는 일 | 성공 | 에러 | 요구사항 |
|---|---|---|---|---|---|
| `POST /api/chat/messages/{id}/card` | 멤버 | 메시지로 칸반 카드 만들기. board 내부 API를 부름 | 201, 200 | 403, 404, 503 | US-09 |
| `POST /internal/chat/channels/{channelId}/system-messages` | notification | 시스템 메시지(장애 알림) 저장 · 전달 | 201, 200 | 404 | US-19 |

`POST /api/chat/messages/{id}/card`

```json
{ "boardId": "1" }
```

응답은 board의 카드 응답과 같습니다. 같은 메시지로 다시 요청하면 기존 카드를 200으로 돌려줍니다.

`POST /internal/chat/channels/{channelId}/system-messages`

```json
{ "orgId": "1", "text": "[critical] user-service 에러율 5% 초과", "alertFingerprint": "a1b2c3" }
```

- 저장할 때 `senderType`은 `SYSTEM`입니다.
- 같은 `alertFingerprint`가 다시 오면 새로 만들지 않고 200을 돌려줍니다. notification의 재시도와 Alertmanager의 재전송으로 메시지가 늘지 않게 합니다.
- board가 응답하지 않으면 카드 만들기만 503이고, 채팅 보내기 · 받기에는 영향이 없습니다(RS-03).
