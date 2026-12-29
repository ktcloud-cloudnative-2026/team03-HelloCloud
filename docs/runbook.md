# 런북

[← README](../README.md)

> 시작용 예시입니다. 팀에서 정한 내용으로 고치거나, 필요 없으면 지워도 됩니다.
>
> 외부 도구로 써도 됩니다(추천: [Notion](https://www.notion.so)). 그 경우 이 파일에는 링크와 한 줄 요약만 남깁니다.

장애가 났을 때 처음 보는 팀원도 그대로 따라 할 수 있게 씁니다. 해결한 [트러블슈팅 이슈](../../../issues?q=label%3Abug) 중 반복될 것을 여기로 옮깁니다.

## 공통 확인 순서
1. 어느 서비스 · 환경인가 — 대시보드에서 에러율이 오른 서비스 확인
2. `kubectl get pods -n <네임스페이스>` — 상태 · 재시작 수
3. `kubectl describe pod <파드> -n <네임스페이스>` — Events
4. `kubectl logs <파드> -n <네임스페이스> --previous` — 직전에 죽은 컨테이너 로그
5. 최근 배포 확인 — Argo CD 이력, 최근 merge된 PR

## 장애별 대응

아래 `<env>`는 `dev` 또는 `prod`입니다.

### 파드 하나가 내려감

| 항목 | 내용 |
|---|---|
| 영향 | prod 앱(web · user · file · chat)은 두 워커에 하나씩 떠 있어 남은 파드가 요청을 받습니다. 쿠버네티스가 새 파드를 다시 띄웁니다. dev의 user는 1개라, 지워지면 약 25초 동안 file · chat 등이 503이다가 저절로 돌아옵니다([12/23 시험](advanced/resilience.md#rs-06-장애-주입-결과-dev)) |
| 확인할 명령 | `kubectl -n ideaconnection-<env> get pods -o wide` (어느 노드에서 몇 개가 Ready인지) |
| 흔한 원인 | 메모리 상한 초과(OOMKilled), 시작 확인(`/health/readiness`) 실패, 노드 문제 |
| 조치 | `kubectl -n ideaconnection-<env> describe pod <파드>`의 Events와 `logs --previous`로 원인을 보고, 코드 · 설정 문제면 PR로 고칩니다 |
| 되돌리기 | 최근 배포가 원인이면 그 PR을 `git revert` → Argo CD가 이전 이미지로 맞춤 |

### user 서비스가 멈춤 — 조직 API가 503

| 항목 | 내용 |
|---|---|
| 영향 | 각 서비스는 소속 확인 결과를 3초만 기억하므로, 그 뒤로는 확인할 수 없으면 접근을 막고 503을 돌려줍니다(허용으로 넘기지 않음). 로그인 자체는 Keycloak이라 됩니다 |
| 확인할 명령 | `kubectl -n ideaconnection-<env> get pods`, `kubectl -n ideaconnection-<env> logs deploy/user-service --tail=100` |
| 흔한 원인 | user 파드가 모두 Ready가 아님, MySQL(DB VM) 연결 실패, dev는 Istio 허용 정책(#217) 변경 |
| 조치 | DB VM의 MySQL이 떠 있는지 확인(bastion 경유), user 파드 상태와 로그로 원인을 찾아 고칩니다 |
| 되돌리기 | 최근 배포가 원인이면 그 PR을 `git revert` |

### Redis가 멈춤 — 새 메시지가 실시간으로 안 옴

| 항목 | 내용 |
|---|---|
| 영향 | 메시지는 MongoDB에 먼저 저장됩니다. Redis가 멈춘 동안에는 같은 파드 사용자를 포함해 모두 실시간 전달과 멤버 제거 알림이 빠집니다. Redis 단절만으로 브라우저 WebSocket이 끊기지는 않아 Redis가 돌아와도 놓친 메시지가 자동으로 채워지지 않고, 새로고침으로 재연결·재조회하면 보입니다([11/26 prod 시험](observability.md#7-s5-prod-장애-검증-결과-241), [12/24 dev 시험](advanced/resilience.md#rs-06-장애-주입-결과-dev)) |
| 알아채는 법 | 5xx가 늘지 않을 수 있어 에러율 경보로는 모를 수 있습니다. dev는 Discord에 `IdeaConnectionDatabaseDown`(`db-vm-redis`)이 약 1분 30초 ~ 2분 뒤 옵니다(#391). 짧게 멈추면 이미 복구된 뒤에 올 수 있으니 Redis 상태부터 봅니다 |
| 확인할 명령 | `kubectl -n ideaconnection-<env> logs deploy/chat-service --tail=100` (Redis 연결 오류), DB VM에서 Redis 컨테이너 상태(bastion 경유) |
| 흔한 원인 | DB VM의 Redis 컨테이너 중지, 오래 조용한 연결이 끊김(#193) |
| 조치 | Redis 컨테이너를 다시 띄우고, chat 로그에서 다시 연결됐는지 확인합니다. 그동안 내보낸 멤버가 있으면 실시간 연결이 남아 있을 수 있어 chat 파드를 다시 시작합니다 |
| 되돌리기 | 해당 없음 |

### MongoDB가 멈춤 — 채팅 메시지를 저장 · 조회하지 못함

| 항목 | 내용 |
|---|---|
| 영향 | MongoDB는 chat만 씁니다(메시지 · 결정 기록). 멈춘 동안 채팅 보내기 · 지난 메시지 조회가 실패합니다. 다른 기능(게시판 · 일정 · 파일 · 로그인)은 MySQL이라 그대로입니다 |
| 알아채는 법 | dev는 Discord에 `IdeaConnectionDatabaseDown`(`db-vm-mongodb`)이 1분 뒤 옵니다(#391). chat `/api/chat/*` 5xx가 늘면 에러 예산 경보도 함께 옵니다 |
| 확인할 명령 | `kubectl -n ideaconnection-<env> logs deploy/chat-service --tail=100` (MongoDB 연결 오류), DB VM에서 MongoDB 컨테이너 상태(bastion 경유) |
| 흔한 원인 | DB VM의 MongoDB 컨테이너 중지, DB VM 메모리 · 디스크 부족 |
| 조치 | MongoDB 컨테이너를 다시 띄우고, chat 로그에서 다시 연결됐는지와 메시지 보내기 · 조회가 되는지 확인합니다 |
| 되돌리기 | 해당 없음 |

### PostgreSQL이 멈춤 — 일정 · 회의를 저장 · 조회하지 못함

| 항목 | 내용 |
|---|---|
| 영향 | PostgreSQL은 calendar(일정 · 회의실 예약)와 meeting(회의방)이 씁니다. 멈춘 동안 두 기능이 실패합니다. 다른 기능은 MySQL · MongoDB라 그대로입니다 |
| 알아채는 법 | dev는 Discord에 `IdeaConnectionDatabaseDown`(`db-vm-postgres`)이 1분 뒤 옵니다(#391) |
| 확인할 명령 | `kubectl -n ideaconnection-<env> logs deploy/calendar-service --tail=100` · `deploy/meeting-service`(연결 오류), DB VM에서 `docker ps --filter name=calendar-postgres`(bastion 경유) |
| 흔한 원인 | DB VM의 PostgreSQL 컨테이너 중지, 메모리 상한(768MB) · DB VM 메모리 부족 |
| 조치 | `/opt/calendar-postgres`에서 컨테이너를 다시 띄우고, 일정 · 회의 화면이 되는지 확인합니다 |
| 되돌리기 | 해당 없음 |

### Loki에 일부 파드 로그가 안 들어옴 — "too many open files"

| 항목 | 내용 |
|---|---|
| 영향 | 그 노드 파드의 로그를 Loki에서 볼 수 없습니다. 지표 · 경보 · 서비스는 그대로입니다 |
| 알아채는 법 | Loki에서 앱 로그 대신 `failed to create fsnotify watcher: too many open files`만 보입니다. 경보는 없습니다 |
| 확인할 명령 | Loki `{namespace="ideaconnection-<env>"} \|= "too many open files"`로 파드를 찾고, `kubectl get pod -o wide`로 노드를 봅니다. 노드에서 `cat /proc/sys/fs/inotify/max_user_instances`(한도)와 root가 쓰는 수([명령](../deploy/cluster/README.md#파일-감시-한도-inotify)). 한도는 사용자별로 센다 |
| 흔한 원인 | 노드 root의 파일 감시기 한도(사용자별, 기본 128)가 차서 kubelet이 로그를 따라 읽지 못함. 파드가 많거나 Istio 사이드카가 붙은 노드에서 먼저 찹니다(12/24 dev w1) |
| 조치 | 한도를 512로 올립니다([절차](../deploy/cluster/README.md#파일-감시-한도-inotify)). 몇 분 뒤 위 오류가 더 늘지 않는지 봅니다 |
| 되돌리기 | 먼저 그 노드의 root 사용 수가 128보다 적은지 확인합니다([명령](../deploy/cluster/README.md#파일-감시-한도-inotify)). 128 이상이면 되돌리는 순간 같은 문제가 다시 생깁니다(12/29 dev-w1 141개). 적으면 노드에서 `sudo rm /etc/sysctl.d/99-inotify.conf && sudo sysctl -w fs.inotify.max_user_instances=128`. 파일만 지우면 재부팅 전까지 512가 남습니다 |

### HTTP 5xx 에러율 경보 대응

| 항목 | 내용 |
|---|---|
| 경보 이름 | dev: `IdeaConnectionErrorBudgetBurnCritical` · `IdeaConnectionErrorBudgetBurnWarning` · `IdeaConnectionErrorsLowTraffic` · `IdeaConnectionServiceDown` / prod: `IdeaConnectionHighErrorRate` |
| 발생 조건 | dev: 에러 예산 소진 속도 · 요청 적을 때 5xx 건수 · 준비된 파드 0개([조건](observability.md#소진-속도-경보-s2-298)) / prod: 최근 5분간 HTTP 5xx 에러율 5% 초과가 5분 지속 |
| 알림 채널 | Discord `#alertmanager-관리` |
| 대상 환경 | `ideaconnection-dev` · `ideaconnection-prod` |
| 관련 이슈 | #132, #298 |

#### 1. 경보 발생 확인

Discord에서 `FIRING - IdeaConnection` 알림을 확인한다.

```bash
kubectl -n monitoring get prometheusrule ideaconnection-error-rate
kubectl -n monitoring get alertmanagerconfig ideaconnection-discord
```

#### 2. 서비스 상태 확인

```bash
kubectl -n ideaconnection-dev get pods
kubectl -n ideaconnection-dev get deployments
kubectl -n ideaconnection-dev get events --sort-by=.lastTimestamp
```

#### 3. 로그 및 원인 분석

```bash
kubectl -n ideaconnection-dev logs deploy/<서비스명> --tail=100
kubectl -n ideaconnection-dev describe deploy <서비스명>
```

주요 확인 사항:

- 최근 배포 또는 설정 변경
- DB 연결 실패
- 외부 API 또는 서비스 간 통신 오류
- Pod 재시작, 메모리 부족
- HTTP 500 응답이 발생한 API 경로

#### 4. 복구 및 경보 해제 확인

원인을 해결한 뒤 정상 API 요청이 처리되는지 확인한다.

Prometheus에서 위 경보가 해제됐는지 확인한다. 서비스 다운 경보면 `kubectl -n ideaconnection-<env> get deploy`에서 READY가 1 이상인지도 본다.

Discord에 `RESOLVED - IdeaConnection` 알림이 도착하면 경보 해제를 확인한다.

경보 해제만으로 장애 복구가 보장되는 것은 아니므로 정상 API 응답과 서비스 상태도 함께 점검한다.

#### 5. 재발 방지

- 장애 발생 시간과 영향받은 서비스를 기록한다.
- 원인 및 조치 내용을 GitHub Issue에 남긴다.
- 필요한 경우 경보 규칙과 대시보드를 개선한다.
- 설정 변경은 Git PR 및 Argo CD 동기화로 반영한다.


### S5 파드·Redis 장애 검증

일회성 장애 주입의 실행 전 합의, 대상 확인, 복구 결과와 그래프는
[관측 문서 7절](observability.md#7-s5-prod-장애-검증-결과-241)을 참고합니다.
2026-11-26 prod에서 파드 1개씩 중단과 Redis 중지·복구를 시험하고 최종 정상 상태를 확인했습니다.
Redis 중단 중 메시지는 새로고침 후 조회됐으며 자동 보충은 확인되지 않았습니다. 재시험은 다른 측정·배포와 분리합니다.
