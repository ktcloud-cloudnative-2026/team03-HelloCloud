# user API (심화 변경분)

[← API 명세](README.md) · 원본: [기본 프로젝트 user API](../../api/user.md)

user API는 [기본 프로젝트 user API](../../api/user.md)를 그대로 따르고, 심화에서는 아래만 더합니다.

| 주소 | 호출하는 곳 | 하는 일 | 성공 | 에러 | 요구사항 |
|---|---|---|---|---|---|
| `POST /internal/users/emails` | notification | 사용자 ID 목록을 받아 이메일 목록을 돌려줌 | 200 | | US-17, US-18 |
| `PUT /api/users/me/avatar` | 본인 | (선택) 프로필 사진 올리기, 256px로 줄여 저장 | 200 | 400, 413 | US-29 |
| `GET /api/users/{id}/avatar?orgId=` | 같은 조직 멤버 | (선택) 프로필 사진 조회 | 200 | 403, 404 | US-29 |

`POST /internal/users/emails`

```json
{ "userIds": ["3f2c8e1a-...", "9b1d..."] }
```

```json
{ "items": [{ "userId": "3f2c8e1a-...", "email": "a@example.com" }] }
```

- 로그인 사용자가 없는 호출이라 토큰 대신 메시 허용 정책으로 notification만 받습니다.
- 프로필 사진은 포함 여부를 #293에서 정합니다.
