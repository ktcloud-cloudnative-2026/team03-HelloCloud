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

## 추가 기능

- 칸반은 카드 시작일과 마감일을 저장하고 타임라인에 표시합니다. 같은 컬럼 내 순서는 `PATCH /api/boards/{orgId}/cards/{id}/position`에 `swapWithId`를 보내 바꿉니다. 채팅의 `POST /api/chat/messages/{id}/card`는 원본 메시지로 돌아갈 수 있는 카드를 만들며, 같은 메시지로 다시 요청하면 기존 카드를 반환합니다.
- 캘린더 목록은 `scope=TEAM`과 `scope=PERSONAL`을 지원합니다. 개인 일정은 본인만 읽고 편집합니다. 회의실 예약은 `reminderMinutesBefore`를 생략하면 10분 전, 0이면 끕니다. 회의가 시작되기 전 알림 시각을 넘긴 예약은 즉시 처리합니다. 기존 예약은 0으로 이관합니다.
- Google Calendar 연결은 `/api/calendars/me/google-calendar`에서 관리합니다. 예약 변동을 PostgreSQL에 같은 트랜잭션으로 기록하고 승인한 예약자의 기본 캘린더에 반영합니다. 고정 이벤트 ID를 사용해 재시도해도 같은 일정이 늘어나지 않습니다.
- 알림은 `/api/notifications`에서 수신자, 제목, 본문과 예약 시각을 받습니다. 웹 알림은 3초마다 조회하며 Gmail은 이메일을 켠 수신자에게 발송합니다. Gmail 응답이 불확실하면 `UNKNOWN` 상태로 기록합니다. Alertmanager 웹훅은 `/internal/notifications/alertmanager`로 보내고, 알림 식별자·시작 시각·상태로 채팅 메시지 중복을 제거합니다.
- 문서는 `/api/documents`로 관리하고 `/api/documents/{id}/ws`에서 Hocuspocus로 편집합니다. 버전이 바뀌면 최신 Yjs 상태를 다시 읽고 합쳐 MongoDB에 저장합니다.
- 회의는 `/api/meetings`로 관리하며 LiveKit 입장권을 발급합니다. 음성 전사는 Redis Streams의 작업을 받아 SeaweedFS에서 파일을 읽고, PostgreSQL 저장이 성공한 뒤 그 음성을 삭제합니다.

## dev 배포 설정

board-service와 calendar-service는 각각 독립 이미지와 Helm 릴리스를 사용합니다. Argo CD 앱은 [board dev](../../deploy/argocd/services/board-service-dev.yaml)와 [calendar dev](../../deploy/argocd/services/calendar-service-dev.yaml)에 있습니다. main 빌드가 dev 이미지 태그를 기록합니다.

각 서비스의 전용 DB와 `board-service-env`, `calendar-service-env` Secret을 준비합니다. 두 Secret 모두 `DB_URL`, `DB_USERNAME`, `DB_PASSWORD`, `OIDC_ISSUER_URI`가 필요합니다. calendar의 초기 마이그레이션은 PostgreSQL의 `btree_gist` 확장을 사용합니다. DB 계정에 확장을 설치할 권한이 없으면 DB 관리자가 해당 DB에 먼저 설치합니다.

### 추가 연동 설정

| 서비스 | dev에서 준비할 설정 |
|---|---|
| Calendar | 예약 알림용 공용 토큰과 Google OAuth 클라이언트·HTTPS 콜백·암호화 키 |
| 회의 소속 확인 | `user-service-env`와 `meeting-service-env`에 같은 `MEETING_MEMBERSHIP_TOKEN`을 설정합니다. |
| Notification | 전용 MySQL과 OIDC 설정, Calendar와 공유하는 `NOTIFICATION_REMINDER_TOKEN`, Gmail 발송 계정 및 토큰, User와 공유하는 `NOTIFICATION_DIRECTORY_TOKEN`, 장애 채널 ID 및 별도 웹훅 토큰 |
| Document | 전용 MongoDB와 OIDC 설정, 파드 간 동기화 및 권한 회수 알림용 Redis |
| Meeting | 전용 PostgreSQL, OIDC 설정, LiveKit API와 브라우저 접속 URL, 서명된 웹훅, Egress, SeaweedFS S3 버킷, Redis |
| Whisper | Meeting과 같은 PostgreSQL·Redis·SeaweedFS 설정. dev 기본 복제본 0, 처리기당 CPU 2·메모리 1.5Gi |

운영 연결 값을 Kubernetes Secret으로 주입합니다. 배포 파일은 `deploy/argocd/services`에 있습니다. #296을 가리키는 dev 미리보기 앱은 최종 이미지가 게시된 뒤 main을 추적하도록 전환합니다.
