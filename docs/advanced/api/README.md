# 심화 프로젝트 API 명세

[← 심화 프로젝트 기술 스택](../tech-stack.md) · [README](../../../README.md) · 다음: [ERD](../erd/)

> 심화 프로젝트의 API 명세입니다. 기존 서비스(user · chat · file)는 [기본 프로젝트 API 명세](../../api/)가 원본이고, 여기에는 심화에서 바뀌는 부분만 적습니다. 신규 서비스 5개는 이 폴더가 원본입니다.

서비스마다 파일 하나에 주소, 권한, 요청, 응답, 에러, 요구사항 ID를 표로 정리합니다. 바꿀 때는 PR로 바꾸고, 그 API를 쓰는 서비스 담당자에게 알립니다.

| 서비스 | 첫 경로 | 상태 | 파일 |
|---|---|---|---|
| user | `/api/users`, `/api/orgs`, `/api/invitations` | 운영 중, 변경분만 | [user.md](user.md) |
| chat | `/api/chat` | 운영 중, 변경분만 | [chat.md](chat.md) |
| file | `/api/files` | 운영 중, 변경 없음 | [file.md](file.md) |
| board | `/api/boards` | 신규 | [board.md](board.md) |
| calendar | `/api/calendars`, `/api/rooms` | 신규 | [calendar.md](calendar.md) |
| notification | `/api/notifications` | 신규 | [notification.md](notification.md) |
| meeting | `/api/meetings` | 신규 | [meeting.md](meeting.md) |
| document | `/api/documents` | 신규 | [document.md](document.md) |

## 공통 규칙

### 주소

- 경로의 첫 부분만 보면 어느 서비스인지 알 수 있게 합니다. 입구(Envoy Gateway)가 이 값으로 요청을 나누기 때문입니다
- 주소는 소문자와 `-`를 쓰고, 대상은 복수형 명사로 씁니다. 예: `/api/boards/{id}/cards`
- 주소에 버전(`/v1`)은 넣지 않습니다. 앱이 웹 하나뿐이라 화면과 함께 바꿀 수 있기 때문입니다. **포기하는 점:** 예전 형식을 함께 유지할 수 없습니다
- 조회는 `GET`, 생성은 `POST`, 일부 수정은 `PATCH`, 삭제는 `DELETE`를 씁니다

### ID

API에서는 모든 ID를 문자열로 주고받습니다. 저장 방식은 서비스가 정합니다.

| 대상 | DB에 저장하는 값 | API 예 |
|---|---|---|
| 사용자 | Keycloak 사용자 ID(UUID) | `"3f2c8e1a-..."` |
| MySQL · PostgreSQL 데이터 | 자동 증가 숫자 | `"1024"` |
| MongoDB 데이터 | MongoDB 기본 ID(ObjectId) | `"6721f0..."` |

서비스마다 DB가 달라 형식을 숫자로 통일할 수 없고, 큰 숫자를 JavaScript가 정확히 다루지 못하는 문제도 피합니다. 채팅 메시지는 ID로 정렬하지 않고 채널마다 1씩 늘어나는 `seq`를 씁니다(US-07).

### 요청과 응답 형식

| 항목 | 규칙 | 예 |
|---|---|---|
| 본문 | JSON. 파일 내용은 API로 보내지 않고 파일 저장소로 올립니다 | |
| 필드 이름 | `camelCase` | `startAt` |
| 고정 값 | 대문자 | `OWNER`, `MEMBER` |
| 날짜와 시각 | ISO 8601. 시간대를 반드시 포함합니다 | `2026-11-06T09:00:00+09:00` |
| 요청 추적 | `X-Request-Id`와 `traceparent`(OpenTelemetry 추적)를 받거나 새로 만들어 로그와 다음 호출에 이어서 넘깁니다(OB-04, SC-04) | |
| 요구사항 ID | `US-01` 형식 | |

### 로그인과 소속 확인

1. 브라우저는 Keycloak에서 받은 로그인 토큰(JWT)을 `Authorization: Bearer 토큰`으로 보냅니다.
2. 각 서비스가 토큰을 확인합니다. 입구는 요청 한도를 사용자마다 세려고 서명만 확인하고, 토큰이 없거나 잘못돼도 막지 않습니다(#351).
3. 조직 데이터 API는 user 서비스에 소속을 확인합니다. "멤버 맞음"만 3초 기억합니다(RS-04, document · meeting은 제외). 5초를 넘기면 권한 회수 기준(US-04)을 지킬 수 없기 때문입니다.

| 상황 | 응답 | 이유 |
|---|---|---|
| 토큰이 없거나 잘못됨, 만료됨 | 401 | 다시 로그인해야 합니다 |
| 로그인했지만 조직 멤버가 아님 | 403 | US-05 |
| 멤버지만 권한이 부족함(예: OWNER 전용) | 403 | |
| 요청 한도를 넘음(사용자당 1분 300건, 입구에서 셈) | 429 + `Retry-After: 60`, 본문 `code: RATE_LIMITED` | RS-05 |
| user 서비스가 멈춰 소속을 확인할 수 없고 기억한 결과도 없음 | 503 | 접근은 막되, 미소속과 구분합니다 |

WebSocket은 연결할 때 헤더를 자유롭게 넣을 수 없으므로, 연결 후 인증 메시지나 도구의 인증 기능으로 토큰을 보냅니다. 토큰은 로그에 남을 수 있어 주소에 넣지 않습니다.

### 에러 응답

Problem Details(`application/problem+json`) 형식을 쓰고, 화면에서 오류를 구분하도록 `code`를 더합니다.

```json
{
  "type": "about:blank",
  "title": "Conflict",
  "status": 409,
  "detail": "이미 예약된 시간입니다.",
  "code": "ROOM_ALREADY_RESERVED"
}
```

| 상태 코드 | 뜻 |
|---|---|
| 400 | 요청 형식이나 값이 잘못됨 |
| 401 | 로그인 필요 |
| 403 | 권한 없음 |
| 404 | 대상이 없음 |
| 409 | 현재 상태와 충돌함(예: 회의실 중복 예약, 이미 쓴 초대 링크) |
| 429 | 요청 한도를 넘음 |
| 500 | 서버 오류 |
| 503 | 필요한 서비스를 쓸 수 없음(차단기가 열린 경우 포함) |

내부 주소, 파일 경로, 오류 추적 내용은 응답에 넣지 않습니다.

### 목록 조회

일반 목록은 페이지 번호로 나눕니다. `size`는 기본 20, 최대 100입니다.

`GET /api/boards?orgId=1&page=0&size=20`

```json
{ "items": [], "page": 0, "size": 20, "total": 0 }
```

채팅 메시지만 예외입니다. 놓친 메시지를 누락 없이 받아야 하므로 마지막으로 받은 번호 다음부터 조회합니다.

`GET /api/chat/channels/{id}/messages?after=120&limit=50`

```json
{ "items": [], "hasMore": false }
```

### 실시간 전달

| 기능 | 방식 | 이유 |
|---|---|---|
| chat | WebSocket + Redis | 1초 안에 전달해야 합니다(US-06) |
| document | Hocuspocus 자체 형식 | Yjs 데이터를 도구가 처리합니다(US-28) |
| meeting의 참여자 · 마이크 상태 | LiveKit | 별도 API 없이 처리합니다(US-26) |
| board | 2초마다 조회 | 3초 안에 반영하면 되고, 만들기 쉽습니다(US-21) |
| 웹 알림 | 3초마다 조회 | 5초 안에 전달하면 되고, 만들기 쉽습니다(US-17, US-18) |
| calendar | 화면을 보는 동안 2초마다 조회 | 3초 안에 반영하면 되고, 만들기 쉽습니다(US-15) |

**포기하는 점:** 주기적 조회는 변경이 없어도 요청을 보냅니다. SC-02 부하 측정에서 조회 부하가 문제 되면 WebSocket으로 바꿉니다.

## 서비스끼리 쓰는 내부 API

다른 서비스의 정보가 필요하면 그 서비스에 HTTP + JSON으로 요청합니다. 브라우저는 이 주소를 호출할 수 없습니다. 아래 표가 메시 허용 정책과 NetworkPolicy의 허용 목록(NS-03, NS-04)이며, 표 밖의 호출은 모두 막습니다.

| # | 호출 | 주소 | 언제 | 사용자 확인 | 관련 요구사항 |
|---|---|---|---|---|---|
| 1 | 조직 서비스 전부 → user | `GET /internal/users/orgs/{orgId}/members/{userId}` | 소속 확인 | 토큰 전달 | US-04, US-05 |
| 2 | chat → board | `POST /internal/boards/{boardId}/cards` | 메시지를 칸반 카드로 | 토큰 전달 | US-09 |
| 3 | notification → user | `GET /internal/users/orgs/{orgId}/members/{userId}`, `GET /internal/users/orgs/{orgId}/notification-recipients/{userId}` | 수신자 확인, 이메일 주소 찾기 | 토큰 전달 / 서비스 신원 + 전용 토큰 | US-17, US-18 |
| 4 | notification → chat | `POST /internal/chat/channels/{channelId}/system-messages` | 장애 알림을 채널로 | 서비스 신원 | US-19 |
| 5 | Alertmanager → notification | `POST /internal/notifications/alertmanager` | 장애 알림 수신 | 서비스 신원 | US-19 |
| 6 | LiveKit → meeting | `POST /internal/meetings/livekit-webhook` | 회의 종료 · 음성 저장 완료 | LiveKit 서명 | US-24 |
| 7 | calendar → notification | `POST /internal/notifications/reservation-reminders` | 회의실 예약 전 알림 | 서비스 신원 | US-15, US-17 |

회의 음성 변환과 Google Calendar 반영은 HTTP 호출이 아니라 Redis Streams 대기열로 전달합니다([meeting](meeting.md#4-음성-변환-순서), [calendar](calendar.md#3-내부-처리-google-반영)).

### 서비스 관계도 (NetworkPolicy 기준)

누가 누구와 통신하는지 모은 표입니다. 12/14에 코드와 배포 설정에서 확인했고, 12/15에 요청 한도(#351)의 입구 · 한도 서버를 더했습니다. **이 표에 없는 통신은 막습니다**(NS-04). 새 연결이 생기면 이 표와 정책을 같은 PR에서 고칩니다.

```mermaid
flowchart LR
  file & board & calendar & document & meeting -->|소속 확인| user
  chat -->|소속 확인| user
  notification -->|소속 · 수신자 확인| user
  chat -->|카드 만들기| board
  calendar -->|예약 알림| notification
  notification -->|장애 알림| chat
  gateway[입구] -->|사용자별 요청 한도| ratelimit[한도 서버]
  gateway -->|토큰 공개키| keycloak[Keycloak]
  ratelimit -->|요청 횟수| redis[(Redis)]
```

| 서비스 | 이 서비스를 부르는 서비스 | 쓰는 DB (DB VM) | 그 밖에 나가는 곳 |
|---|---|---|---|
| web | 없음 | 없음 | 없음 |
| user | file, chat, board, calendar, notification, document, meeting | MySQL, Redis | 없음 |
| chat | notification | MongoDB, Redis | user, board |
| file | 없음 | MySQL | user, SeaweedFS |
| board | chat | MySQL | user |
| calendar | 없음 | PostgreSQL | user, notification, Google Calendar |
| notification | calendar, Alertmanager | MySQL | user, chat, Gmail |
| document | 없음 | MongoDB, Redis | user |
| meeting | LiveKit | PostgreSQL, Redis | user, LiveKit |
| 음성 변환 처리기 | 없음 | PostgreSQL, Redis | SeaweedFS |
| 입구(Envoy Gateway 프록시) | 외부 사용자 | 없음 | 경로에 맞는 서비스, 한도 서버, Keycloak(토큰 서명 확인용 공개키) |
| 한도 서버(`envoy-gateway-system`) | 입구 | Redis | 없음 |

calendar의 Google 반영은 설계가 Redis Streams지만 지금 코드는 PostgreSQL의 작업 표로 처리해 Redis를 쓰지 않습니다. 표는 코드 기준이며, 설계와 코드 중 어느 쪽에 맞출지는 담당자가 정합니다.

모든 서비스에 공통으로 열어 둘 것

- **들어오는 쪽:** 입구(Envoy Gateway)에서 오는 사용자 요청(음성 변환 처리기 제외), 지표를 내보내는 서비스는 Prometheus의 수집. 모니터링 통신은 [모니터링 통신 목록](../../observability.md#모니터링-통신-목록-networkpolicy-ns-04)을 따릅니다.
- **나가는 쪽:** 이름 찾기(CoreDNS). 로그인 토큰을 확인하는 서비스(web과 음성 변환 처리기 제외)는 Keycloak도 필요합니다.
- dev는 사이드카가 설정과 인증서를 받는 통신(istiod 15012 포트)도 열어야 합니다(#288).

NetworkPolicy는 주소와 포트로만 판단하고 도메인 이름은 모릅니다. 그래서 Google · Gmail은 "내부 대역이 아닌 주소의 443 포트"로 엽니다. **포기하는 점:** calendar와 notification은 Google이 아닌 외부 주소의 443 포트에도 나갈 수 있습니다.

### 공통 규칙

| 항목 | 규칙 | 이유 |
|---|---|---|
| 주소 | `/internal/서비스/...`. 입구는 `/internal` 요청을 외부에서 받지 않습니다 | 내부 호출을 외부에서 막습니다 |
| 사용자 확인 | 사용자가 있는 호출은 브라우저에서 받은 `Authorization` 헤더를 그대로 넘기고 받는 서비스도 토큰을 확인합니다. 사용자가 없는 호출(이메일 조회, 장애 알림)은 메시 허용 정책으로 호출 서비스만 확인합니다 | |
| 토큰 만료 | 호출 중에 만료되면 401을 돌려주고, 브라우저가 토큰을 새로 받아 다시 요청합니다 | |
| 요청 번호 | `X-Request-Id`와 `traceparent`를 이어서 넘깁니다 | 장애가 난 위치를 로그와 추적으로 찾습니다 |

### 제한 시간 · 재시도 · 차단기 (RS-01 ~ 03)

| # | 제한 시간 | 재시도 | 차단기 | 실패하면 |
|---|---|---|---|---|
| 1 | 1초 | 1번(조회) | 사용 | 기억한 결과가 있으면 그 결과, 없으면 503 |
| 2 | 2초 | 1번(메시지당 카드 1개라 두 번 와도 같음) | 사용 | 503, 채팅은 영향 없음 |
| 3 | 2초 | 1번(조회) | 사용 | 발송을 미루고 다음 주기에 다시 시도 |
| 4 | 2초 | 2번(Alertmanager `fingerprint`로 중복 제거) | 사용 | Alertmanager에 503 → Alertmanager가 다시 보냄 |
| 5, 6 | 보내는 쪽 설정 | 보내는 쪽이 다시 보냄 | | |
| 7 | 1초 | 안 함(다음 주기에 다시) | 안 씀 | 예약은 영향 없음, 알림만 늦어짐 |

- 쓰기 호출은 두 번 와도 결과가 같을 때만 다시 시도합니다(RS-02).
- 일반 API 응답 목표가 p95 0.5초라서 소속 확인은 1초 넘게 기다리지 않습니다.
- 값은 시작값입니다. SC-01 기준 측정과 RS-06 장애 주입 결과로 고치고(#289), 고치면 이 표를 함께 바꿉니다.
