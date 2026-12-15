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
| 음성 변환 | faster-whisper `small`(CPU · INT8, 언어 `ko`) | 회의 음성을 글로 | GPU 없이 CPU로 돌림. PoC에서 10분 음성을 약 3분에 변환, 메모리 약 870MiB(#291). 처리기는 동시 1건, requests CPU 2 · 메모리 1.5Gi, dev에서는 평소 0개. 적용 때 VAD를 켜고 실제 회의 녹음으로 다시 확인, 정확도가 부족하면 `large-v3-turbo`가 대안 |
| 공동 편집 | Yjs + Hocuspocus | 여러 명이 동시에 고친 내용을 합침 | 편집기 · 드로잉 도구는 담당자가 결정 |
| 외부 연동 | Google Calendar API, Gmail | 예약 반영, 이메일 알림 | 팀 공용 Google Cloud 프로젝트 재사용 |
| 입구 | Envoy Gateway | 외부 요청을 서비스로 보냄, 요청 한도 | 그대로 |

## 3. 플랫폼 · 운영 (그대로 쓰는 것)

| 영역 | 기술 |
|---|---|
| 서버 환경 | Kubernetes(kubeadm) dev · prod, DB는 클러스터 밖 전용 VM(PostgreSQL 18도 기존 DB VM에 함께, #292). DB 오퍼레이터로 서비스마다 따로 띄우지 않음(12/11 [회의 결정](plan.md#1211-정기-팀회의-결정)) |
| CI/CD | GitHub Actions → GHCR → Argo CD, 공통 Helm 차트 |
| 관측 | Prometheus, Grafana, Loki, Alloy, Alertmanager → Discord |
| 테스트 | k6(부하), newman(통합). 부하 발생기는 서비스 노드와 분리한 클러스터 밖 VM(SC-01, #303 · #309) |

## 4. 운영 심화로 새로 도입하는 것

| 영역 | 도구(후보) | 하는 일 | 고른 이유 | 담당 |
|---|---|---|---|---|
| MSA 안정성 | Resilience4j(Spring), cockatiel 또는 opossum(Node), tenacity(Python) | 재시도 · 차단기 · 자원 격리 | 메시 없이도 prod에서 동작, 언어별 대표 라이브러리 | 김준형 |
| MSA 안정성 | Envoy Gateway의 요청 한도 기능 + 한도 서버(횟수는 DB VM Redis) | 사용자별 요청 한도 | 이미 쓰는 입구에서 처리해 서비스 코드를 고치지 않음. 입구는 사용자를 구분하려고 토큰 서명만 확인하고 권한 판단은 서비스가 함 | 김준형 |
| MSA 안정성 | 서비스 안 메모리(라이브러리 없이 맵) | 소속 확인 결과를 3초 기억(#350) | 5초 이하로만 기억해 권한 회수 기준 유지. Redis는 user 호출과 비용 차이가 작아 쓰지 않음 | 김준형 |
| 장애 주입 | Chaos Mesh 또는 메시의 장애 주입 기능 | 지연 · 오류 · 파드 장애를 일부러 일으킴 | 같은 실험을 반복 실행 | 김준형 · 김기선 |
| SLO | Sloth 또는 Pyrra | 목표(SLO)에서 경보 규칙을 자동 생성 | 에러 예산 경보를 손으로 쓰지 않음 | 김기선 |
| 추적 | OpenTelemetry + Grafana Tempo | 요청 하나가 거친 서비스와 구간별 시간 기록 | 지금 Grafana에서 로그와 추적을 오감, 세 언어 모두 지원 | 정호윤 |
| 코드 품질 | SonarQube Cloud Free, 기준은 Sonar way | 코드 품질 검사 · 기준 미달 시 차단 | 서버 · DB가 없어 클러스터 자원을 쓰지 않음(dev cp 여유 부족). 공개 저장소라 코드 줄 수 제한 없음. Free는 사용자 정의 기준을 못 만들어 기본 기준(Sonar way)을 씀(12/08 결정, #292). 서비스마다 프로젝트를 따로 두고, 검증이 끝난 서비스부터 main 필수 검사(`SonarQube <서비스명>`)에 추가. 순서: file(12/08 적용) → user(12/09 분석 추가 #307, 필수 검사는 첫 분석 확인 뒤) → chat · web(lcov 커버리지)은 S2, 신규 서비스 5개는 만들 때부터 같은 설정을 넣어 S3까지 | 주연후 |
| 배포 규칙 | Kyverno | 규칙을 어긴 배포를 클러스터가 거부 | 규칙을 YAML로 써서 배우기 쉬움 | 주연후 |
| 배포 | Argo Rollouts | 카나리 배포, 지표를 보고 자동 롤백 | Argo CD와 같은 계열, 지표 판정 기능 제공 | 주연후 |
| 네트워크 | NetworkPolicy | 파드 사이 · 외부 통신을 허용 목록으로 제한. 허용 목록은 [서비스 관계도](api/README.md#서비스-관계도-networkpolicy-기준) | 메시와 별개로 한 단계 아래에서 막음. 망 분리(VLAN)는 우리 규모에 과해 하지 않고 이것으로 대신함(12/11 회의). dev · prod CNI가 Calico라 교체 없이 지원, dev 시험 정책으로 차단 확인(12/08, #292) | 박건률 |
| 서비스 메시 | Istio Ambient 실측 중 (사이드카는 기준선) | 서비스 사이 암호화 · 허용 정책 | 사이드카 비용(p95 94 → 256ms)이 커서 가벼운 방식과 비교. Linkerd(오픈소스 stable 배포 중단)와 Cilium(CNI 교체 필요)은 서류 검토로 제외하고 Ambient만 dev에서 실측(#288). 재시도 · 차단기는 코드, 카나리 트래픽은 Envoy Gateway에서 나누는 안 | 박건률 |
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
| 서비스 메시 선정 | Istio Ambient를 메시 없음 · ztunnel만 · ztunnel + waypoint 세 구성으로 재서 사이드카 결과와 비교하고, prod 도입 기준을 결정 기록(ADR)에 남김. Ambient면 NetworkPolicy에서 15008 포트(HBONE)를 열어야 함 | #288 |
| LiveKit 연결 경로 | prod는 공인 IP 없이 Cloudflare를 거치므로 화상 회의의 UDP가 들어오지 않음. TURN(TCP/TLS) 또는 LiveKit Cloud 무료 한도를 시험 | #290 |
