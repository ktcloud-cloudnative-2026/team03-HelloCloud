# 심화 프로젝트 기술 스택

[← 심화 프로젝트 요구사항](requirements.md) · [README](../../README.md) · 기본 프로젝트: [기본 프로젝트 기술 스택](../tech-stack.md) · 다음: [API 명세](api/)

> 서비스는 3개에서 8개로 늘고, 기본 프로젝트 스택 위에 신규 서비스용 구성 요소와 운영 심화 도구를 더합니다. 새로 도입하는 도구는 후보이며, 담당자가 S1에 시험해 보고(PoC) 결정 기록(ADR)으로 확정합니다.

## 1. 서비스 구성

| 서비스 | 기술 | DB | 하는 일 | 상태 |
|---|---|---|---|---|
| user | Spring Boot | MySQL | 프로필, 조직, 초대, 권한, 소속 확인 | 운영 중 |
| chat | NestJS | MongoDB | 실시간 대화, 메시지 복구, 결정 로그 | 운영 중 |
| file | Spring Boot | MySQL | 파일 정보, 업로드 · 다운로드 주소 | 운영 중 |
| board | Spring Boot | MySQL | 칸반 보드, 카드, 타임라인 | 신규 |
| calendar | Spring Boot | PostgreSQL | 일정, 회의실 예약, Google Calendar 반영 | 신규 |
| notification | Spring Boot | MySQL | 예약 · 즉시 알림, 장애 알림 | 신규 |
| meeting | FastAPI | PostgreSQL | 회의방, LiveKit 입장권, 음성 변환 | 신규 |
| document | Node.js(Hocuspocus) | MongoDB | 문서 · 드로잉 공동 편집 | 신규 |
| web | React | | 화면 | 화면 추가 |

- calendar는 같은 회의실의 겹치는 예약을 DB가 직접 막는 기능이 필요해 PostgreSQL을 씁니다. **포기하는 점:** DB 종류가 하나 늘어 관리할 것이 많아집니다.
- meeting은 LiveKit · Whisper 라이브러리가 Python에 가장 잘 맞아 FastAPI를 씁니다. **포기하는 점:** 백엔드 언어가 세 가지가 됩니다.

## 2. 기능을 위한 공통 구성 요소

| 영역 | 선택 | 하는 일 | 비고 |
|---|---|---|---|
| 로그인 | Keycloak + Google OAuth | 가입 · 로그인 | 그대로 |
| 실시간 전달 | Redis | chat · document 서버끼리 변경 사항 전달 | document는 Hocuspocus의 Redis 기능 |
| 작업 대기열 | Redis Streams | Google Calendar 반영과 음성 변환 작업을 쌓아 두고 처리 | 이 두 곳에만 씀. 재시작해도 남도록 Redis 저장 설정을 켬 |
| 파일 저장소 | SeaweedFS | 파일, 회의 음성 임시 파일, 드로잉 이미지 | 그대로 |
| 화상 회의 | LiveKit, LiveKit Egress | 영상 · 음성 · 화면 공유, 음성 파일 내보내기 | 브라우저와 UDP로 직접 연결해야 함(6절) |
| 음성 변환 | Whisper(faster-whisper 후보) | 회의 음성을 글로 | GPU 없이 CPU로 돌림, 모델 크기는 PoC로 결정(#291) |
| 공동 편집 | Yjs + Hocuspocus | 여러 명이 동시에 고친 내용을 합침 | 편집기 · 드로잉 도구는 담당자가 결정 |
| 외부 연동 | Google Calendar API, Gmail | 예약 반영, 이메일 알림 | 팀 공용 Google Cloud 프로젝트 재사용 |
| 입구 | Envoy Gateway | 외부 요청을 서비스로 보냄, 요청 한도 | 그대로 |

## 3. 플랫폼 · 운영 (그대로 쓰는 것)

| 영역 | 기술 |
|---|---|
| 서버 환경 | Kubernetes(kubeadm) dev · prod, DB는 클러스터 밖 전용 VM |
| CI/CD | GitHub Actions → GHCR → Argo CD, 공통 Helm 차트 |
| 관측 | Prometheus, Grafana, Loki, Alloy, Alertmanager → Discord |
| 테스트 | k6(부하), newman(통합) |

## 4. 운영 심화로 새로 도입하는 것

| 영역 | 도구(후보) | 하는 일 | 고른 이유 | 담당 |
|---|---|---|---|---|
| MSA 안정성 | Resilience4j(Spring), cockatiel 또는 opossum(Node), tenacity(Python) | 재시도 · 차단기 · 자원 격리 | 메시 없이도 prod에서 동작, 언어별 대표 라이브러리 | 김준형 |
| MSA 안정성 | Envoy Gateway의 요청 한도 기능 | 사용자별 요청 한도 | 이미 쓰는 입구에서 처리해 서비스 코드를 고치지 않음 | 김준형 |
| MSA 안정성 | Caffeine(서비스 안 메모리) 또는 Redis | 소속 확인 결과를 짧게 기억 | 5초 이하로만 기억해 권한 회수 기준 유지 | 김준형 |
| 장애 주입 | Chaos Mesh 또는 메시의 장애 주입 기능 | 지연 · 오류 · 파드 장애를 일부러 일으킴 | 같은 실험을 반복 실행 | 김준형 · 김기선 |
| SLO | Sloth 또는 Pyrra | 목표(SLO)에서 경보 규칙을 자동 생성 | 에러 예산 경보를 손으로 쓰지 않음 | 김기선 |
| 추적 | OpenTelemetry + Grafana Tempo | 요청 하나가 거친 서비스와 구간별 시간 기록 | 지금 Grafana에서 로그와 추적을 오감, 세 언어 모두 지원 | 정호윤 |
| 코드 품질 | SonarQube Cloud Free (PoC) · 클러스터 내부 Community Build 후보 | 코드 품질 검사 · 기준 미달 시 차단 | file-service에서 Cloud PR 분석 검증 중. 설치 위치와 머지 차단 방식은 #292에서 결정 | 주연후 |
| 배포 규칙 | Kyverno | 규칙을 어긴 배포를 클러스터가 거부 | 규칙을 YAML로 써서 배우기 쉬움 | 주연후 |
| 배포 | Argo Rollouts | 카나리 배포, 지표를 보고 자동 롤백 | Argo CD와 같은 계열, 지표 판정 기능 제공 | 주연후 |
| 네트워크 | NetworkPolicy | 파드 사이 · 외부 통신을 허용 목록으로 제한 | 메시와 별개로 한 단계 아래에서 막음. 지금 CNI 지원 여부 확인 필요(#292) | 박건률 |
| 서비스 메시 | Istio(사이드카) · Istio Ambient · Linkerd · Cilium 중 선정 | 서비스 사이 암호화 · 허용 정책 · 트래픽 나누기 | 사이드카 비용(p95 94 → 256ms)을 확인해 가벼운 방식과 비교(#288) | 박건률 |
| 확장 | HPA, KEDA(후보) | CPU · 요청 수 기준 확장, 작업 대기열 길이 기준 확장 | 음성 변환 처리기는 CPU보다 대기열이 기준 | 정호윤 |

## 5. 정한 버전

큰 버전까지만 정합니다. 패치 번호는 설치하는 PR에서 고정합니다.

| 도구 | 버전 | 쓰는 곳 |
|---|---|---|
| Java | 17 | user, file, board, calendar, notification |
| Spring Boot | 4.1 | user, file, board, calendar, notification |
| Node.js | 24 LTS | chat, document |
| Python | 3.13 | meeting, 음성 변환 처리기 |
| React | 19 | web |
| MySQL | 8.4 LTS | user, file, board, notification |
| PostgreSQL | 18 | calendar, meeting |
| MongoDB | 8.0 | chat, document |

## 6. S1에 정할 것

| 항목 | 내용 | 이슈 |
|---|---|---|
| 서비스 메시 선정 | 재시도 · 차단기를 코드와 메시 중 어디에 둘지, 카나리 트래픽을 Gateway와 메시 중 어디서 나눌지가 여기서 정해짐 | #288 |
| LiveKit 연결 경로 | prod는 공인 IP 없이 Cloudflare를 거치므로 화상 회의의 UDP가 들어오지 않음. TURN(TCP/TLS) 또는 LiveKit Cloud 무료 한도를 시험 | #290 |
| Whisper 모델 크기 | CPU로 10분 음성을 10분 안에 바꿀 수 있는 크기와 한국어 정확도 | #291 |
| 클러스터 자원 · PostgreSQL 위치 · NetworkPolicy 지원 · SonarQube 위치 | 서비스 5개와 새 도구가 들어갈 자원이 있는지, PostgreSQL을 기존 DB VM에 둘지, CNI가 NetworkPolicy를 지원하는지, SonarQube를 클러스터 안에 둘지 SonarCloud를 쓸지 | #292 |
