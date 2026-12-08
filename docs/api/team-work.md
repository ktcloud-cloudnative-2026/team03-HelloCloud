# T4 업무 관리와 팀 캘린더 API

[← API 명세](README.md)

칸반은 board-service와 MySQL, 캘린더는 calendar-service와 PostgreSQL을 사용합니다. 조직 이름은 user-service에서 변경합니다. 두 서비스는 user-service의 내부 API로 소속을 확인합니다. 각 요청은 로그인과 해당 조직 소속을 확인합니다. 각 조직에는 기본 칸반 보드 하나가 있고, 카드 상태는 `TODO`, `IN_PROGRESS`, `DONE`입니다.

| 메서드 | 경로 | 권한 | 성공 |
|---|---|---|---|
| PATCH | `/api/orgs/{orgId}` | 소유자 | 200 |
| GET | `/api/boards/{orgId}/cards` | 멤버 | 200 |
| POST | `/api/boards/{orgId}/cards` | 멤버 | 201 |
| PUT | `/api/boards/{orgId}/cards/{id}` | 멤버 | 200 |
| DELETE | `/api/boards/{orgId}/cards/{id}` | 멤버 | 204 |
| GET | `/api/calendars/{orgId}/events?from=&to=` | 멤버 | 200 |
| POST | `/api/calendars/{orgId}/events` | 멤버 | 201 |
| PUT | `/api/calendars/{orgId}/events/{id}` | 작성자 또는 소유자 | 200 |
| DELETE | `/api/calendars/{orgId}/events/{id}` | 작성자 또는 소유자 | 204 |

조직 이름 변경 요청은 `name`을 받고 변경된 조직을 반환합니다. 이름은 앞뒤 공백을 제외하고 1~100자입니다.

카드 저장 요청은 `title`, `description`, `stage`, `assigneeId`를 받습니다. 담당자를 지정하면 현재 조직의 멤버여야 합니다. 목록과 저장 응답에는 카드 ID가 추가됩니다.

일정 저장 요청은 `title`, `room`, `startsAt`, `endsAt`을 받습니다. 예약과 일반 일정을 한 목록에 표시하며 회의실 이름은 선택 사항입니다. 목록과 저장 응답에는 일정 ID와 작성자 ID가 추가됩니다. 시각은 오프셋이 있는 ISO 8601 형식을 사용하며 화면은 한국 시간으로 표시합니다.

캘린더 조회는 지정한 기간과 겹치는 일정을 반환합니다. 같은 조직에서 같은 회의실을 겹치는 시간에 예약하면 `409 ROOM_ALREADY_BOOKED`를 반환합니다. 앞 일정이 끝나는 시각에 다음 일정을 시작할 수 있습니다.

## dev 배포 설정

board-service와 calendar-service는 각각 독립 이미지와 Helm 릴리스를 사용합니다. Argo CD 앱은 [board dev](../../deploy/argocd/services/board-service-dev.yaml)와 [calendar dev](../../deploy/argocd/services/calendar-service-dev.yaml)에 있습니다. main 빌드가 dev 이미지 태그를 기록합니다.

각 서비스의 전용 DB와 `board-service-env`, `calendar-service-env` Secret을 준비합니다. 두 Secret 모두 `DB_URL`, `DB_USERNAME`, `DB_PASSWORD`, `OIDC_ISSUER_URI`가 필요합니다. calendar의 초기 마이그레이션은 PostgreSQL의 `btree_gist` 확장을 사용합니다. DB 계정에 확장을 설치할 권한이 없으면 DB 관리자가 해당 DB에 먼저 설치합니다.
