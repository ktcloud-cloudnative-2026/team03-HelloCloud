# team03-HelloCloud — ideaconnection

kt cloud TECH UP 클라우드네이티브 프로젝트 **PROJECT 4(MSA · 보안 확장)** 팀의 저장소입니다. 기획 · 설계 문서, 코드, 배포 파일, 측정 결과를 모두 여기에 둡니다.

## 한 줄 소개
대화와 파일 공유를 조직 하나로 묶은 협업 툴

- 조직을 만들고 초대 링크로 팀원을 들이며, 조직 안에서만 채팅 · 파일을 나눕니다
- 멤버가 나가면 다음 요청부터 바로 접근이 막히고 실시간 연결도 끊깁니다
- prod: <https://ideaconnection.jpexstudio.com> (이메일 또는 Google 계정으로 가입)

심화 프로젝트(2026-12-07 ~ 2027-01-10)에서는 할 일, 일정, 알림, 화상 회의, 문서 공동 편집 서비스 5개를 더하고, 장애 격리 · 보안 · 자동 확장을 수치로 검증합니다([심화 프로젝트 기획서](docs/advanced/plan.md)).

## 팀

| 이름 | 주로 맡은 일 |
|---|---|
| 김준형 (팀장) | user 백엔드(로그인 · 조직 · 초대 · 권한 회수), 채팅 화면, 시연 · 문서 |
| 김기선 | GitHub Actions CI, MongoDB · Redis, 모니터링, 권한 · 차단 측정 |
| 주연후 | Argo CD · 공통 Helm 차트, 파일 화면, prod 배포, 장애 시험 |
| 박건률 | Envoy Gateway · Keycloak, file 백엔드 · SeaweedFS, Istio, 측정 결과 정리 |
| 정호윤 | 웹 기본 틀, chat 실시간 전달, Alertmanager → Discord, 채팅 전달 측정 |

주차별 분담은 [기획서 7절](docs/plan.md#7-역할-분담)에 있습니다.

## 구성

```mermaid
flowchart LR
  user([브라우저]) --> gw[Envoy Gateway]
  gw --> web[web · React]
  gw --> kc[Keycloak]
  kc -->|외부 로그인| gg([Google OAuth])
  gw --> us[user · Spring]
  gw --> fs[file · Spring]
  gw --> cs[chat · NestJS]
  fs & cs -->|소속 확인| us
  us & fs --> my[(MySQL)]
  cs --> mg[(MongoDB)]
  us & cs --> rd[(Redis)]
  gw --> sw[(SeaweedFS)]
  fs --> sw
```

| 영역 | 사용 기술 |
|---|---|
| 서비스 | user · file: Spring Boot 4.1(Java 17) · chat: NestJS(Node 24) · web: React 19 |
| 데이터 | MySQL 8.4 · MongoDB 8.0 · Redis(실시간 전달) · SeaweedFS(파일), DB는 클러스터 밖 DB 전용 VM |
| 인증 | Keycloak + Google OAuth, 서비스마다 토큰 검증 · 조직 소속 확인 |
| 플랫폼 | Kubernetes(kubeadm) dev · prod, Envoy Gateway, Istio(dev) |
| CI/CD | GitHub Actions(테스트 · Trivy · 이미지 빌드) → GHCR → Argo CD(GitOps) |
| 관측 | Prometheus · Grafana · Loki · Alertmanager → Discord |

자세한 구성은 [아키텍처](docs/architecture.md)와 [기술 스택](docs/tech-stack.md)에 있습니다.

## 주요 결과

| 항목 | 결과 | 근거 |
|---|---|---|
| 권한 회수 (기준 5초) | 탈퇴 뒤 첫 403까지 최대 43ms, WebSocket 닫힘 1ms | [권한 측정](docs/observability.md#권한-측정-dev-173) |
| 조직 간 접근 차단 | 양방향 18건 모두 403 | [권한 측정](docs/observability.md#권한-측정-dev-173) |
| 다른 파드 사용자에게 채팅 전달 (기준 1초) | 100건 모두 1초 안, p95 3ms, 누락 · 중복 0건 | [채팅 측정](docs/observability.md#채팅-실시간-전달-측정-dev-240) |
| 읽기 API 부하 (200명) | 병목(user) 찾고 HPA · CPU requests · 파드 분산으로 p95 114 → 94ms, 처리량 약 1,980 → 2,100/초, 에러율 0.0003% | [부하 테스트 · 최적화 보고서](docs/observability.md#6-부하-테스트-dev-146) |
| Istio 사이드카 비용 | p95 94 → 256ms, 처리량 약 6% 감소, 사이드카 CPU 약 1.56코어 → prod는 미도입 | [부하 테스트](docs/observability.md#결과) |
| 레플리카 간 분산 | user 파드 3개 33:34:33 | [레플리카 분산](docs/observability.md#레플리카-간-요청-분산-dev-268) |
| prod 장애 시험 | 파드 하나씩 삭제해도 기능 유지, Redis 중지 중 메시지 보존 | [장애 검증](docs/observability.md#7-s5-prod-장애-검증-결과-241) |
| 이미지 크기 | 멀티스테이지로 53~83% 줄이고 모두 root가 아닌 사용자로 실행 | [services README](services/README.md#이미지-크기와-실행-사용자-267) |

성공 기준 전체 판정은 [성공 기준 결과 요약](docs/observability.md#성공-기준-결과-요약-242)에 있습니다.

## 결과물 위치

| 결과물 | 위치 |
|---|---|
| 서비스 코드 · Dockerfile | [services/](services/) (서비스마다 README에 실행 방법) |
| CI 파이프라인 | [.github/workflows/ci.yaml](.github/workflows/ci.yaml), [실행 기록](https://github.com/ktcloud-cloudnative-2026/team03-HelloCloud/actions) |
| 쿠버네티스 매니페스트 · Helm 차트 · Argo CD 앱 | [deploy/charts](deploy/charts), [deploy/values](deploy/values), [deploy/argocd](deploy/argocd) |
| 시드 스크립트 | [deploy/seed](deploy/seed) |
| 부하 테스트 (k6) | [deploy/loadtest](deploy/loadtest) |
| 통합 테스트 (Postman · newman) | [deploy/integration](deploy/integration) |
| 배포 · 롤백 절차 | [deploy/README.md](deploy/README.md) (롤백은 이미지 태그 변경을 `git revert`하는 PR) |
| 장애 대응 절차 | [런북](docs/runbook.md) |

## 로컬 실행

공통 구성 요소(MySQL, Keycloak)는 `services/compose.yaml`로 띄우고, 서비스와 web은 호스트에서 실행합니다.

```bash
cd services
docker compose up -d
```

서비스별로 더 필요한 것과 실행 명령은 [services/README.md](services/README.md)와 각 서비스 README에 있습니다.

## 문서

| 구분 | 문서 | 내용 |
|---|---|---|
| 기획 | [기획서](docs/plan.md) | 목표 · 범위 · 성공 기준 · 일정 |
| | [심화 프로젝트 기획서](docs/advanced/plan.md) | 심화 목표 · 범위 · 일정 · 역할 |
| | [요구사항](docs/requirements.md) | 기능(US-01 형식 ID) · 비기능 |
| | [심화 프로젝트 요구사항](docs/advanced/requirements.md) | 기능(US) · 운영 심화(RS · OB · DS · NS · SC) |
| 설계 | [아키텍처](docs/architecture.md) | 컨텍스트 · 서비스 구성 · 핵심 시퀀스 · 배포 구성 |
| | [기술 스택](docs/tech-stack.md) | 무엇을 왜 어디에 |
| | [심화 프로젝트 기술 스택](docs/advanced/tech-stack.md) | 서비스 8개 구성과 새로 도입하는 도구 |
| | [API 명세](docs/api/) | 서비스별 주소 · 요청 · 응답 |
| | [심화 프로젝트 API 명세](docs/advanced/api/) | 신규 서비스 5개 · 서비스 간 호출 |
| | [ERD](docs/erd/) | 서비스별 DB |
| | [심화 프로젝트 ERD](docs/advanced/erd/) | 신규 서비스 5개 DB · 기존 변경분 |
| | [서비스 간 호출 안정성 기준](docs/advanced/resilience.md) | 제한 시간 · 다시 시도 · 차단기 배치 기준 |
| | [민감 데이터 흐름과 보호 대상](docs/advanced/data-flow.md) | 저장 위치 · 지나가는 곳 · 보호 방법 |
| | [관측 설계](docs/observability.md) | 지표 · 로그 · 알림 |
| 협업 | [역할](docs/roles.md) | 서비스 담당 · 공통 영역 담당 |
| | [공통 규칙](docs/conventions.md) | Git 전략 · 코드 규칙 · 비밀값 |
| | [팀 운영 약속](docs/team.md) | 완료 기준 · 회의 · 의사결정 |
| | [GitHub 사용 가이드](docs/github-guide.md) | clone · 브랜치 · PR · 리뷰 |
| 운영 | [런북](docs/runbook.md) | 장애별 확인 명령 · 조치 |
| | [결정 기록](docs/adr/) | 무엇을 왜 골랐나 |

## 링크

| 항목 | 링크 |
|---|---|
| 할 일 보드 (GitHub Projects) | [team03 보드](https://github.com/orgs/ktcloud-cloudnative-2026/projects/8) |
| dev 주소 | `http://10.10.24.101` (내부망 · bastion 터널로만, [웹 README](services/web/README.md#로그인-keycloak)) |
| prod 주소 | <https://ideaconnection.jpexstudio.com> (공개, 발표 · 시연용) |
| 대시보드 | Grafana — 외부에 열지 않고 port-forward로만 봅니다([deploy/README.md](deploy/README.md)의 모니터링 dev · prod) |

## 폴더

```
docs/       설계 문서 (이 README의 표)
services/   서비스 코드 — 서비스마다 폴더 하나
deploy/     Kubernetes 매니페스트 · Argo CD
.github/    PR · 이슈 템플릿, CI 워크플로
```
