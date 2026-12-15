# user API

[← API 명세](README.md) · 데이터: [ERD](../erd/user.md)

## 1. 정한 것

| 항목 | 결정 | 이유 |
|---|---|---|
| 초대 링크 기한 | 7일 | 링크가 유출되어도 시간이 지나면 쓸 수 없습니다 |
| OWNER 탈퇴 | 나갈 수 없음 | 소유자 없는 조직이 생기지 않습니다. **포기하는 점:** 소유자를 바꾸는 기능이 없습니다 |
| 소속 확인 | 호출한 서비스의 로그인 토큰을 받아 확인합니다 | 서비스 간 호출의 결정입니다 |

## 2. 외부 API

모두 로그인 토큰이 필요합니다. 공통 에러 외에 이 서비스에서 생기는 에러만 적었습니다.

| 주소 | 권한 | 하는 일 | 성공 | 에러 | 요구사항 |
|---|---|---|---|---|---|
| `GET /api/users/me` | 로그인 | 내 프로필 조회. 첫 로그인이면 생성 | 200 | | US-01 |
| `PATCH /api/users/me` | 로그인 | 내 표시 이름 바꾸기. 앞뒤 공백을 빼고 1~50자 | 200 | 400 | US-01 |
| `GET /api/orgs` | 로그인 | 내가 속한 조직 목록 | 200 | | US-02 |
| `POST /api/orgs` | 로그인 | 조직 생성. 프로필이 없으면 먼저 만든다. 만든 사람은 OWNER | 201 | 400 | US-02 |
| `GET /api/orgs/{id}/members` | 멤버 | 멤버 목록 | 200 | 403, 404 | US-05 |
| `POST /api/orgs/{id}/invitations` | OWNER | 초대 링크 생성 | 201 | 403, 404 | US-03 |
| `POST /api/invitations/{token}/accept` | 로그인 | 초대 수락. MEMBER로 가입 | 200 | 404, 409 | US-03 |
| `DELETE /api/orgs/{id}/members/{userId}` | OWNER 또는 본인 | 멤버 제거 또는 탈퇴 | 204 | 403, 404, 409 | US-04 |
| `DELETE /api/orgs/{id}` | OWNER | 조직 삭제. 초대 · 멤버 · 조직을 지우고 멤버마다 4절 알림을 보냅니다 | 204 | 403, 404 | US-02 |

### 요청과 응답 예시

`GET /api/users/me`

```json
{ "id": "3f2c8e1a-...", "email": "a@example.com", "displayName": "김민준" }
```

`PATCH /api/users/me` 요청. 응답은 `GET /api/users/me`와 같은 모양입니다. 처음 로그인 때 정해진 이름(Google 표시 이름, 이메일 가입의 '이름 성' 순서)을 고칠 때 씁니다. 바꾼 이름은 멤버 목록과 채팅 보낸 사람 이름에 함께 쓰입니다.

```json
{ "displayName": "김준형" }
```

`POST /api/orgs`

```json
{ "name": "HelloCloud" }
```

```json
{ "id": "1", "name": "HelloCloud", "role": "OWNER", "createdAt": "2026-11-06T09:00:00+09:00" }
```

조직 이름은 앞뒤 공백을 뺀 1자 이상 100자 이하입니다. `GET /api/orgs`의 항목은 `POST /api/orgs`의 응답과 같습니다.

`GET /api/orgs`와 `GET /api/orgs/{id}/members`는 공통 규칙의 목록 형식(`items`, `page`, `size`, `total`)을 씁니다. 멤버 목록의 항목은 아래와 같습니다.

```json
{ "userId": "3f2c8e1a-...", "displayName": "김민준", "role": "OWNER" }
```

`POST /api/orgs/{id}/invitations`

```json
{ "inviteUrl": "https://도메인/invite/토큰", "expiresAt": "2026-11-13T09:00:00+09:00" }
```

초대 토큰 원문은 이 응답에서 한 번만 보여 줍니다.

`POST /api/invitations/{token}/accept`

```json
{ "orgId": "1", "role": "MEMBER" }
```

### 에러 코드

| 상태 코드 | `code` | 상황 |
|---|---|---|
| 404 | `INVITATION_NOT_FOUND` | 없는 초대 링크 |
| 409 | `INVITATION_ALREADY_USED` | 이미 사용한 링크 |
| 409 | `INVITATION_EXPIRED` | 기한이 지난 링크 |
| 409 | `ALREADY_MEMBER` | 이미 조직 멤버. 링크는 사용 처리하지 않습니다 |
| 409 | `OWNER_CANNOT_LEAVE` | OWNER는 나갈 수 없음 |

## 3. 내부 API

브라우저에서 호출할 수 없습니다. 형식은 [서비스끼리 쓰는 내부 API](README.md#서비스끼리-쓰는-내부-api)를 따릅니다.

| 주소 | 호출하는 곳 | 사용자 확인 | 응답 | 요구사항 |
|---|---|---|---|---|
| `GET /internal/users/orgs/{orgId}/members/{userId}` | 조직 서비스 | 로그인 토큰 전달 | `{ "member": true, "role": "OWNER" }` 또는 `{ "member": false }` | US-04, US-05 |

## 4. 멤버가 나갈 때

1. `organization_members` 행을 지웁니다. 각 서비스는 "멤버 맞음"을 3초만 기억하므로(아래 캐시 규칙), 지운 뒤 늦어도 3초 안의 새 요청부터 403입니다. chat은 2번 알림을 받으면 기억을 바로 지웁니다. 캐시를 넣기 전 측정은 최대 43ms(11/25 dev), 넣은 뒤는 file 최대 3.08초 · user · chat 26ms였습니다([12/15 결과](../advanced/resilience.md#rs-04-소속-확인-캐시-결과-1215-dev)).
2. 삭제가 커밋된 뒤 Redis 채널 `hellocloud-member-events`로 `MEMBER_REMOVED`를 알려, chat이 그 사용자의 실시간 연결을 끊습니다. Redis가 멈춰 알림이 빠져도 멤버 제거는 성공합니다. 그때 열린 연결은 로그인 토큰이 만료될 때 끊깁니다.

```json
{ "type": "MEMBER_REMOVED", "orgId": "1", "userId": "3f2c8e1a-..." }
```

기준(US-04)을 "즉시"가 아니라 5초로 둔 이유: 숫자가 있어야 측정으로 통과 · 실패를 가를 수 있고, 로그인 토큰이 만료될 때까지 허용하는 설계를 막습니다.
남는 여유로 소속 확인 캐시를 넣었습니다(RS-04, #350). 요청마다 user를 불러 느려지는 문제([부하 테스트](../observability.md#6-부하-테스트-dev-146))와 user가 잠깐 멈출 때 바로 503이 되는 문제를 줄이기 위해서입니다. 규칙은 아래와 같습니다.

- 각 서비스 안의 메모리 캐시, 키는 (조직, 사용자), 3초 뒤 만료. 공용 Redis 캐시는 user 호출과 비용 차이가 작아 쓰지 않습니다. Java 서비스(file · board · calendar · notification)는 공통 클라이언트 하나로, chat은 따로 같은 값으로 구현합니다
- document · meeting은 넣지 않습니다. document는 열린 연결에서 3.5초마다 소속을 다시 확인해, 3초 캐시를 겹치면 최악 약 6.5초로 5초 기준을 넘습니다
- "멤버 맞음"만 기억합니다. "멤버 아님"까지 기억하면 방금 초대를 수락한 사람이 최대 3초 동안 403을 받습니다
- 확인 실패(503)는 기억하지 않고 지금처럼 막습니다
- chat은 `MEMBER_REMOVED`를 받으면 그 항목을 바로 지웁니다. 나머지는 3초 만료에 기댑니다. 최악이어도 3초 + 처리 여유로 5초 안에 막힙니다
- user가 3초 넘게 멈추면 다시 503입니다. 긴 장애를 버티는 장치가 아닙니다
- 효과는 지표 `membership_cache_requests_total{result="hit"|"miss"}`로 봅니다
- **포기하는 점:** 회수가 최대 약 3초로 늦어지고, 파드마다 따로 기억해 잠깐 파드별로 결과가 다를 수 있습니다

조직을 삭제할 때도 같습니다. 초대 · 멤버 · 조직을 한 번에 지운 뒤, 지운 멤버(OWNER 포함)마다 `MEMBER_REMOVED`를 보냅니다. 각 서비스는 소속을 최대 3초만 기억하므로 삭제 뒤 5초 안에 그 조직 데이터에 403을 돌려줍니다. **포기하는 점:** file · chat에 저장된 그 조직의 파일 · 채널 · 메시지는 지우지 않습니다. 아무도 열 수 없지만 저장 공간에 남으며, 정리는 후속 과제입니다.

## 5. 만들 때 확인할 것

- 첫 로그인을 동시에 두 번 요청해도 프로필이 하나만 생기는지
- 같은 초대 링크를 동시에 수락해도 한 명만 성공하는지
- 멤버 제거 후 5초 안에 다른 조직 API가 403을 돌려주는지(US-04)
- OWNER가 아닌 멤버가 초대 링크를 만들면 403이 나오는지

## 6. 이번에 만들지 않는 것

프로필 수정, 조직 이름 변경, 소유자 변경, 초대 링크 목록과 취소는 요구사항에 없어 빼두었습니다. 필요해지면 추가합니다.
