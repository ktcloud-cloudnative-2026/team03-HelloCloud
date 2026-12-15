# API 명세

[← 기술 스택](../tech-stack.md) · [README](../../README.md)

기본 프로젝트 범위(user, chat, file)의 API 명세입니다. 심화 프로젝트는 [심화 프로젝트 API 명세](../advanced/api/)에 있습니다.

서비스마다 파일 하나에 주소, 권한, 요청, 응답, 에러, 요구사항 ID를 표로 정리합니다. 원본은 노션의 서비스별 ERD · API 페이지입니다. 바꿀 때는 PR로 바꾸고, 그 API를 쓰는 서비스 담당자에게 알립니다.

| 서비스 | 첫 경로 | API 수 | 요구사항 | 파일 |
|---|---|---|---|---|
| user | `/api/users`, `/api/orgs`, `/api/invitations` | 10 | US-01 ~ US-05 | [user.md](user.md), [조직 이름 변경](team-work.md) |
| chat | `/api/chat` | 13 (WebSocket 1 포함) | US-06, US-07, US-10, US-11 | [chat.md](chat.md) |
| file | `/api/files` | 6 | US-08, US-12 | [file.md](file.md) |
| T4 업무 관리 · 캘린더 | `/api/boards/{orgId}/cards`, `/api/calendars/{orgId}/events` | 8 | US-13, US-15, US-16, US-20, US-21 | [team-work.md](team-work.md) |
| 내부 | `/internal/users` | 1 | US-04, US-05 | 이 문서의 [서비스끼리 쓰는 내부 API](#서비스끼리-쓰는-내부-api) |

## 공통 규칙

### 주소

- 경로의 첫 부분만 보면 어느 서비스인지 알 수 있게 합니다. 입구(Envoy Gateway)가 이 값으로 요청을 나누기 때문입니다
- 주소는 소문자와 `-`를 쓰고, 대상은 복수형 명사로 씁니다. 예: `/api/orgs/{id}/members`
- 주소에 버전(`/v1`)은 넣지 않습니다. 앱이 웹 하나뿐이라 화면과 함께 바꿀 수 있기 때문입니다. **포기하는 점:** 예전 형식을 함께 유지할 수 없습니다
- 조회는 `GET`, 생성은 `POST`, 일부 수정은 `PATCH`, 삭제는 `DELETE`를 씁니다

### ID

API에서는 모든 ID를 문자열로 주고받습니다. 저장 방식은 서비스가 정합니다.

| 대상 | DB에 저장하는 값 | API 예 |
|---|---|---|
| 사용자 | Keycloak 사용자 ID(UUID) | `"3f2c8e1a-..."` |
| MySQL 데이터 | 자동 증가 숫자 | `"1024"` |
| MongoDB 데이터 | MongoDB 기본 ID(ObjectId) | `"6721f0..."` |

서비스마다 DB가 달라 형식을 숫자로 통일할 수 없고, 큰 숫자를 JavaScript가 정확히 다루지 못하는 문제도 피합니다. 채팅 메시지는 ID로 정렬하지 않고 채널마다 1씩 늘어나는 `seq`를 씁니다(US-07).

### 요청과 응답 형식

| 항목 | 규칙 | 예 |
|---|---|---|
| 본문 | JSON. 파일 내용은 API로 보내지 않고 파일 저장소로 올립니다 | |
| 필드 이름 | `camelCase` | `startAt` |
| 고정 값 | 대문자 | `OWNER`, `MEMBER` |
| 날짜와 시각 | ISO 8601. 시간대를 반드시 포함합니다 | `2026-11-06T09:00:00+09:00` |
| 요청 추적 | `X-Request-Id`를 받거나 새로 만들어 로그와 다음 호출에 이어서 넘깁니다 | |
| 요구사항 ID | `US-01` 형식 | |

### 로그인과 소속 확인

1. 브라우저는 Keycloak에서 받은 로그인 토큰(JWT)을 `Authorization: Bearer 토큰`으로 보냅니다.
2. 입구(Gateway)는 경로만 나누고, 각 서비스가 토큰을 확인합니다.
3. 조직 데이터 API는 user 서비스에 소속을 확인합니다. "멤버 맞음"만 3초 기억합니다(멤버가 나가면 늦어도 3초 안에 막힘, [user.md 4절](user.md#4-멤버가-나갈-때)).

| 상황 | 응답 | 이유 |
|---|---|---|
| 토큰이 없거나 잘못됨, 만료됨 | 401 | 다시 로그인해야 합니다 |
| 로그인했지만 조직 멤버가 아님 | 403 | US-05 |
| 멤버지만 권한이 부족함(예: OWNER 전용) | 403 | |
| user 서비스가 멈춰 소속을 확인할 수 없음 | 503 | 접근은 막되, 미소속과 구분합니다 |

WebSocket은 연결할 때 헤더를 자유롭게 넣을 수 없으므로, 연결 후 인증 메시지나 도구의 인증 기능으로 토큰을 보냅니다. 토큰은 로그에 남을 수 있어 주소에 넣지 않습니다.

### 에러 응답

Problem Details(`application/problem+json`) 형식을 쓰고, 화면에서 오류를 구분하도록 `code`를 더합니다.

```json
{
  "type": "about:blank",
  "title": "Conflict",
  "status": 409,
  "detail": "이미 사용한 초대 링크입니다.",
  "code": "INVITATION_ALREADY_USED"
}
```

| 상태 코드 | 뜻 |
|---|---|
| 400 | 요청 형식이나 값이 잘못됨 |
| 401 | 로그인 필요 |
| 403 | 권한 없음 |
| 404 | 대상이 없음 |
| 409 | 현재 상태와 충돌함(예: 이미 쓴 초대 링크) |
| 500 | 서버 오류 |
| 503 | 필요한 서비스를 쓸 수 없음 |

내부 주소, 파일 경로, 오류 추적 내용은 응답에 넣지 않습니다.

### 목록 조회

일반 목록은 페이지 번호로 나눕니다. `size`는 기본 20, 최대 100입니다.

`GET /api/files?orgId=1&page=0&size=20`

```json
{ "items": [], "page": 0, "size": 20, "total": 0 }
```

채팅 메시지만 예외입니다. 놓친 메시지를 누락 없이 받아야 하므로 마지막으로 받은 번호 다음부터 조회합니다.

`GET /api/chat/channels/{id}/messages?after=120&limit=50`

```json
[{ "id": "6721f0a3", "seq": 121, "text": "..." }]
```

응답은 메시지 배열(번호 순)입니다. 받은 개수가 `limit`보다 적으면 마지막 페이지이고, 아니면 마지막 메시지의 `seq`를 `after`로 다시 부릅니다(웹 `fetchAfter`).

### 실시간 전달

| 기능 | 방식 | 이유 |
|---|---|---|
| chat | WebSocket + Redis | 1초 안에 전달해야 합니다(US-06) |

## 서비스끼리 쓰는 내부 API

다른 서비스의 정보가 필요하면 그 서비스에 HTTP + JSON으로 요청합니다. 브라우저는 이 주소를 호출할 수 없습니다.

| # | 호출 | 언제 쓰나요? | 관련 요구사항 |
|---|---|---|---|
| 1 | 조직 서비스 → user | 이 사용자가 조직 멤버인지 확인할 때 | US-04, US-05 |

| 항목 | 규칙 | 이유 |
|---|---|---|
| 주소 | `/internal/서비스/...`. 입구는 `/internal` 요청을 외부에서 받지 않습니다 | 내부 호출을 외부에서 막습니다 |
| 허용 | Istio로 위 표의 호출만 허용합니다 | |
| 사용자 확인 | 브라우저에서 받은 `Authorization` 헤더를 그대로 넘기고, 받는 서비스도 토큰을 확인합니다 | |
| 토큰 만료 | 호출 중에 만료되면 401을 돌려주고, 브라우저가 토큰을 새로 받아 다시 요청합니다 | |
| 요청 번호 | `X-Request-Id`를 이어서 넘깁니다 | 장애가 난 위치를 로그로 찾습니다 |
| 소속 확인 제한 시간 | 1초, 다시 시도 안 함. 실패하면 503 | 일반 API 응답 목표가 0.5초이므로 오래 기다리지 않습니다 |

제한 시간은 시작값입니다. 실제로 재 보고 고칩니다. file은 1초로 맞췄고, chat 코드(`membership.service.ts`)는 아직 3초라 1초로 맞춰야 합니다.

## 통합 테스트 (Postman · newman, #270)

서비스 세 개를 실제로 이어 붙인 핵심 흐름을 Postman 컬렉션 하나로 확인합니다. 파일은 [deploy/integration/](../../deploy/integration/)에 있습니다.

| 순서 | 확인하는 것 | 요구사항 |
|---|---|---|
| 1. 로그인 | OWNER · MEMBER 토큰, MEMBER 프로필 | US-01 |
| 2. 조직 · 초대 | 조직 만들기(OWNER), 초대 링크 → 수락(MEMBER), 같은 링크 재사용은 409, 멤버 2명 | US-02, US-03, US-05 |
| 3. 채팅 | 채널 만들기, OWNER가 보낸 메시지를 MEMBER가 조회 | US-06, US-07 |
| 4. 파일 | 업로드 시작 → 저장소에 올리기 → 완료, MEMBER가 목록 · 다운로드, 내려받은 내용이 원본과 같음 | US-12 |
| 5. 권한 회수 | MEMBER를 내보내고 4초 뒤 user · file · chat 요청이 모두 403 | US-04 |
| 6. 정리 | 파일 · 조직 삭제(조직 이름은 `[it] `로 시작) | |

- Postman 앱에서는 컬렉션과 `dev.postman_environment.json.example`을 불러와 환경 값(계정 이메일 · 비밀번호)을 채워 씁니다. 채운 파일은 커밋하지 않습니다
- dev 주소(10.10.24.101)는 내부망이라, 팀 공용 실행은 클러스터 안에서 newman(Postman 명령줄 실행기) Job으로 합니다. 계정은 시드(#269) · 권한 측정(#173)과 같은 `k6-access-owner-credentials` · `k6-access-member-credentials` Secret을 씁니다
- 중간에 실패하면 `[it] ` 조직이 남습니다. Postman이나 웹에서 OWNER 계정으로 지웁니다
- 11/30 dev 실행 결과: 요청 26건 · 검증 32건 모두 통과, 5.1초(평균 응답 22ms). 만든 조직(id 32)은 정리 단계에서 지워짐

실행 (dev cp):

```bash
mkdir -p /tmp/newman && cd /tmp/newman
for f in kustomization.yaml job.yaml ideaconnection.postman_collection.json; do
  curl -fsSLO "https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team03-HelloCloud/main/deploy/integration/$f"
done
kubectl apply -k .
kubectl -n loadtest logs -f job/newman-integration   # 끝의 표: requests · assertions의 failed가 0이면 통과
kubectl delete -k . && cd / && rm -rf /tmp/newman
```

