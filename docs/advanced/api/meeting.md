# meeting API

[← API 명세](README.md) · 데이터: [ERD](../erd/meeting.md)

## 1. 정한 것

| 항목 | 결정 | 이유 |
|---|---|---|
| 음성 저장 | 음성만 Ogg 파일로 임시 저장합니다 | 변환 후 지웁니다(US-24) |
| 회의 종료 감지 | LiveKit 웹훅(이벤트 알림)을 받습니다 | 사용자가 탭만 닫아도 회의 종료를 알 수 있습니다 |
| 작업 전달 | Redis Streams | 서비스 간 호출의 결정입니다 |
| 변환 결과 조회 | 입장권을 받은 참여자만 | 회의 참여자만 볼 수 있습니다(US-24) |
| 회의방 인원 | 최대 8명 | US-23 |

## 2. 외부 API

모두 로그인 토큰과 조직 소속이 필요합니다.

| 주소 | 권한 | 하는 일 | 성공 | 에러 | 요구사항 |
|---|---|---|---|---|---|
| `POST /api/meetings` | 멤버 | 회의방 생성 | 201 | 400, 403 | US-25 |
| `GET /api/meetings?orgId=` | 멤버 | 회의방 목록 | 200 | 403 | US-23, US-25 |
| `GET /api/meetings/{id}/token` | 멤버 | LiveKit 입장권 받기 | 200 | 403, 404, 409 | US-23, US-25 |
| `POST /api/meetings/{id}/end` | 만든 사람 또는 OWNER | 회의 종료 | 200 | 403, 404 | US-25 |
| `GET /api/meetings/{id}/transcript` | 참여자 | 변환 상태와 결과 조회 | 200 | 403, 404 | US-24 |

퇴장, 마이크와 카메라, 참여자 목록, 화면 공유는 브라우저와 LiveKit이 직접 처리하므로 별도 API가 없습니다(US-25, US-26, US-27).

### 요청과 응답 예시

`POST /api/meetings`

```json
{ "orgId": "1", "title": "스프린트 회의" }
```

`GET /api/meetings/{id}/token`

```json
{ "livekitUrl": "wss://LiveKit 주소", "token": "입장권", "expiresAt": "2026-11-06T10:00:00+09:00" }
```

`GET /api/meetings/{id}/transcript`

```json
{ "status": "DONE", "content": "회의 내용" }
```

| 상태 코드 | `code` | 상황 |
|---|---|---|
| 409 | `MEETING_ENDED` | 끝난 회의에 입장 |
| 409 | `MEETING_FULL` | 8명이 이미 참여 중 |

## 3. 내부 API

| 주소 | 호출하는 곳 | 사용자 확인 | 응답 | 요구사항 |
|---|---|---|---|---|
| `POST /internal/meetings/livekit-webhook` | LiveKit | LiveKit 서명 확인 | 204 | US-24 |

dev LiveKit에는 아직 웹훅을 등록하지 않았습니다. 마지막 참가자가 나가도
`room_finished`가 전달되지 않아 `ended_at`이 비어 있을 수 있습니다.
검증을 마치면 회의 생성자나 조직 소유자가 **종료**를 누릅니다.

## 4. 음성 변환 순서

- `LIVEKIT_KEY_PAIR`는 `LIVEKIT_API_KEY`와 `LIVEKIT_API_SECRET`이 모두 없을 때만 사용합니다.
  dev에서는 `livekit-keys` Secret의 `LIVEKIT_KEYS`를 한 줄의 `키: 시크릿` 형식으로 읽습니다.
  여러 줄이거나 키 또는 시크릿이 비면 입장권 요청에 503을 반환합니다.
- `MEETING_RECORDING_ENABLED`는 정확히 소문자 `false`일 때만 녹음을 끕니다.
  미설정, `False`, `0`은 녹음 필수이며 녹음 설정이 부족하면 입장권 요청에 503을 반환합니다.
  dev에서는 `false`이므로 새 회의에 Egress를 시작하지 않습니다. 전사 작업이 생성되지 않고
  전사 조회의 `status`와 `content`는 모두 `null`입니다.

녹음과 웹훅이 활성화된 경우 다음 순서로 처리합니다.

1. 첫 입장권을 발급할 때 LiveKit Egress로 음성 저장을 시작합니다.
2. 녹음 완료 웹훅 `egress_ended`를 받으면 `transcript_status`를 `PENDING`으로 저장하고 Redis에 작업을 넣습니다.
3. 음성 변환 프로그램이 작업을 가져가 `RUNNING`으로 바꿉니다.
4. 변환이 끝나면 결과를 저장하고 `DONE`으로 바꾼 뒤, 원본 음성을 지우고 처리 완료를 표시합니다.
5. 3번 시도해도 실패하면 `FAILED`로 저장합니다.

```json
{ "meetingId": "1", "audioPath": "SeaweedFS 파일 위치" }
```

- 음성 파일은 대기열에 넣지 않고 SeaweedFS의 파일 위치만 넣습니다.
- 변환 프로그램이 여러 개여도 Redis Streams의 소비자 그룹으로 같은 작업을 나눠 받습니다. 변환 프로그램 수는 대기열 길이에 따라 늘립니다(SC-06).
- 작업이 재시작 후에도 남도록 Redis 저장 설정을 켜야 합니다. **포기하는 점:** 그래도 Redis 장애 시 작업을 넣지 못할 수 있으며, 상태가 오래 `PENDING`이면 다시 넣어야 합니다.

멤버 제거 알림을 받으면 LiveKit 서버 API로 그 참여자를 내보냅니다.

## 5. 만들 때 확인할 것

- 8명이 10분간 통화되는지(US-23)
- dev의 `http://10.10.24.101`은 보안 컨텍스트가 아니므로 신호 연결만으로 카메라·마이크 사용을 확인할 수 없습니다.
  머지 후 내부망에서 장치 시험이 필요하면 별도 임시 Chrome 프로필에 한해
  `--unsafely-treat-insecure-origin-as-secure=http://10.10.24.101`을 지정합니다.
  테스트 계정만 사용하고 시험 후 해당 프로필을 폐기합니다. 상시 사용에는 HTTPS와 WSS가 필요합니다.
- 두 브라우저에서 `window.isSecureContext`가 참이고 `navigator.mediaDevices.getUserMedia`가 제공되는지 확인합니다.
  장치 권한을 허용하고 같은 방에서 양방향 영상·음성, WebRTC 통계의 선택된 후보 쌍과 송수신 바이트 증가를 확인합니다.
  TCP로 연결되면 UDP 7882 성공으로 기록하지 않습니다. 결과는 #346에 남깁니다.
- Egress가 음성을 SeaweedFS에 저장할 수 있는지. 아직 확인하지 않았습니다
- 10분 회의가 10분 안에 변환되는지, 한국어 정확도는 충분한지(US-24)
- 변환 후 원본 음성이 지워지는지(US-24)
- 소속되지 않은 사용자가 입장권을 요청하면 403인지(US-25)

## 6. 이번에 만들지 않는 것

영상 녹화, 회의 예약, 실시간 자막은 빼두었습니다.
