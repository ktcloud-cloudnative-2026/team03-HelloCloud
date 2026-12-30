# 관측 설계

[← README](../README.md)

> 서비스가 잘 도는지 숫자(지표) · 기록(로그) · 알림으로 봅니다. [성공 기준](plan.md#5-성공-기준)도 같은 도구로 재서 숫자로 확인합니다.

## 0. 수집 구성

| 대상 | 도구 | 모으는 것 | 적용 |
|---|---|---|---|
| 지표 | Prometheus | 서비스의 `/metrics`, 쿠버네티스 상태(kube-state-metrics), 노드(node-exporter), DB VM exporter(9100 · 9104 · 9216 · 9121) | dev · prod (prod DB 지표는 11/25 설치, #235) |
| 화면 | Grafana | 위 지표와 로그를 한 화면에서 조회. port-forward로 접속 | dev · prod |
| 로그 | Loki + Alloy | 모든 파드의 로그 | dev · prod |
| 알림 | AlertManager → Discord (dev는 앱 채팅 채널에도, US-19) | 경보 규칙에 걸린 상태 | dev · prod |

### 모니터링 통신 목록 (NetworkPolicy, NS-04)

NetworkPolicy로 "기본은 막고 필요한 것만 연다"(NS-04)를 걸면 목록에 없는 통신은 막힙니다. 모니터링 통신이 빠지면
장애가 나도 대시보드가 비고 경보가 오지 않습니다. 아래는 12/11 dev 실제 수집 대상(`up`)과 설정 파일에서 뽑은 목록입니다.
포트는 Service 포트가 아니라 파드가 실제로 받는 포트입니다(NetworkPolicy는 이 포트로 판단).

```
 [앱 파드] ◀── 수집 ── Prometheus ──▶ Alertmanager ──▶ Discord(외부) · notification(dev)
 [노드 · DB VM] ◀ 수집 ┘    ▲ 조회
                         Grafana ── 조회 ──▶ Loki ◀── 로그 ── Alloy
        (monitoring namespace)          (logging namespace)
```

**들어오는 쪽** (막는 namespace에서 열어 줄 것)

| 받는 곳 | 포트 | 보내는 곳 | 왜 |
|---|---|---|---|
| ideaconnection-dev · prod 앱 파드 | user 8081 · file 8082 · board 8083 · calendar 8084 · notification 8085 · document 8086 · meeting 8087 · chat 3000 | monitoring / Prometheus | `/metrics` 수집 |
| ideaconnection-dev / notification-service | 8085 | monitoring / Alertmanager | 경보를 앱 채팅 채널로 전달(US-19, dev만) |
| kube-system / coredns | 9153 | monitoring / Prometheus | DNS 지표 |
| logging / Loki | 3100 | logging / Alloy, monitoring / Grafana | 로그 저장 · 검색 |
| monitoring / Prometheus | 9090 | monitoring / Grafana | 그래프 조회 |
| monitoring / Alertmanager | 9093 | monitoring / Prometheus | 경보 전달 |
| monitoring / kube-state-metrics 8080 · Grafana 3000 · Prometheus · Alertmanager 8080(설정 다시 읽기) | 왼쪽 | monitoring / Prometheus | 모니터링 도구 자기 지표 |
| monitoring / prometheus-operator | 10250 | API 서버(노드 IP) | 설정 검사 웹훅 |

**나가는 쪽** (monitoring · logging namespace의 나가는 통신을 막을 때 열어 줄 것)

| 보내는 곳 | 받는 곳 | 포트 | 왜 |
|---|---|---|---|
| 모든 파드 | kube-system / coredns | 53 (UDP · TCP) | 이름 찾기. 빠지면 전부 멈춤 |
| Prometheus | 위 표의 앱 · 모니터링 파드 | 위 표 | 수집 |
| Prometheus | 노드 IP (dev .11 ~ .13, prod .21 ~ .23) | 10250 kubelet · 9100 node-exporter · 6443 API 서버 | 노드 · 컨테이너 지표 |
| Prometheus | DB VM (dev .10, prod .20) | 9100 · 9104 MySQL · 9216 MongoDB · 9121 Redis | DB VM 지표 |
| Prometheus | 부하 발생기 VM (.40, dev만) | 9100 | 부하 발생기 지표 |
| Alertmanager | discord.com (외부) | 443 | 경보 → Discord |
| Alertmanager | ideaconnection-dev / notification-service | 8085 | 경보 → 앱 채팅(dev만) |
| Grafana | Prometheus · Loki | 9090 · 3100 | 조회 |
| Alloy | Loki | 3100 | 로그 보내기 |
| Alloy · kube-state-metrics · prometheus-operator | API 서버(노드 IP) | 6443 | Alloy는 파일이 아니라 API 서버로 파드 로그를 읽음 |

- kubelet · node-exporter · API 서버는 파드가 아니라 노드 네트워크에서 돌아서 파드 이름표로 고를 수 없습니다. 노드 IP(ipBlock)로 엽니다.
- Grafana 접속(port-forward)은 파드 안쪽으로 바로 연결돼 NetworkPolicy를 거치지 않습니다.
- prod는 앱이 user · file · chat이고 부하 발생기 · 앱 채팅 경보가 없습니다. 정책을 걸기 전에 prod에서도 아래 확인 식으로 대상을 다시 봅니다.

**정책을 건 뒤 확인**

```promql
# 수집이 막힌 대상 수. 0이어야 한다. 1 이상이면 up == 0으로 어느 대상인지 본다
count(up == 0)
# 대상 목록 (instance에 IP:포트)
group by (job, namespace, instance)(up)
```

Loki에 최근 로그가 계속 들어오는지, 시험 경보가 Discord(dev는 앱 채팅에도)에 오는지도 같이 봅니다.

## 1. 공통 지표 (모든 서비스) — 골든 시그널: 지연 · 트래픽 · 에러 · 포화

dev에서는 Grafana의 Explore(질문을 바로 넣어 보는 화면)에서 봅니다. 여는 법은
[deploy/README.md](../deploy/README.md#grafana-보기)에 있습니다. 아래 식은 user, file(Spring)과
chat(NestJS) 모두 같은 이름으로 씁니다. Prometheus가 숫자를 가져가는 `/metrics` 요청과 쿠버네티스가 몇 초마다 보내는
건강 확인(`/health/liveness`, `/health/readiness`) 요청은 빼고 셉니다. 사용자가 없어도 숫자가 생기고,
아주 빠른 요청이라 응답 시간이 실제보다 낮게 나와 부하 테스트 전후 비교가 흐려지기 때문입니다.

| 지표 | 이름(Prometheus) | 대시보드 |
|---|---|---|
| 요청 수 | `sum by (job)(rate(http_server_requests_seconds_count{uri!="/metrics", uri!~"/health.*"}[5m]))` | IdeaConnection 서비스 |
| 에러율 | 위 식에 `status=~"5.."`를 더한 값 ÷ 위 식. 5xx가 없으면 시계열이 없어 `or (위 식) * 0`으로 0을 채움(8장) | IdeaConnection 서비스 |
| 응답 시간(p95) | `histogram_quantile(0.95, sum by (job, le)(rate(http_server_requests_seconds_bucket{uri!="/metrics", uri!~"/health.*"}[5m])))` (아래) | IdeaConnection 서비스 |
| CPU · 메모리 · 재시작 수 | CPU: `sum by (pod)(rate(container_cpu_usage_seconds_total{namespace="ideaconnection-dev", container!=""}[5m]))` (누적값이라 `rate()`로 초당 사용량을 봅니다). 메모리: `container_memory_working_set_bytes`. 재시작: `kube_pod_container_status_restarts_total` | IdeaConnection 서비스 (기본 대시보드 Kubernetes / Compute Resources / Namespace (Pods)도 가능) |

- p95: Spring은 기본으로 응답 시간을 구간별로 세지 않아 `_bucket`이 없습니다. 그래서 user, file의
  `application.yaml`에 `management.metrics.distribution.percentiles-histogram`을 켰습니다(#124).
  사람이 보낸 요청이 없으면 선이 비고, 파드가 새로 뜬 직후 첫 요청들은 준비 과정 때문에 느려서
  p95가 크게 나옵니다. 부하 테스트는 몇 분 워밍업한 뒤 잽니다.
- chat(NestJS)은 prom-client로 같은 이름(`http_server_requests_seconds`)을 직접 만듭니다(#199). 다만 구간 경계가
  Spring과 달라서 여러 서비스를 합친 p95는 계산하지 않고 서비스별로 봅니다. 0.5초 경계는 Spring에도 더해 두어
  (`management.metrics.distribution.slo`, #298) 서비스마다 "0.5초를 넘은 요청 비율"은 정확히 셉니다.
  WebSocket 연결 수는 `chat_websocket_connections`(파드별)로 봅니다.

## 2. 업무 지표 (서비스별) — [성공 기준](plan.md#5-성공-기준-숫자로)에서
| 서비스 | 지표 | 왜 |
|---|---|---|
| user · file · chat | 멤버 제거 후 첫 403까지 걸린 시간 (5초 이내) | US-04 권한 회수 |
| user · file · chat | 다른 조직 데이터 요청의 응답 코드 (모두 403 또는 404) | US-05 조직 간 격리 |
| chat | 다른 파드 사용자에게 메시지 100건이 1초 안에 도착하는지 (S5 측정) | US-06 실시간 전달 |
| user · file | 읽기 API p95 500ms 이하, 에러율 1% 이하 (6장 부하 테스트) | 비기능 요구사항 성능 |

### 성공 기준 결과 요약 (#242)

[plan.md 5절](plan.md#5-성공-기준) 성공 기준과 S5 목표를 어디서 어떻게 확인했는지 한곳에 모읍니다. 숫자와 조건은 근거 칸의 절에 있습니다.

| 성공 기준 | 결과 | 환경 · 날짜 | 판정 | 근거 |
|---|---|---|---|---|
| 초대 한 번으로 합류 | 권한 회수 측정 회차마다 OWNER가 만든 초대 링크를 멤버가 수락해 다시 합류 | dev 11/25 | ✅ | [권한 측정](#권한-측정-dev-173) |
| 탈퇴 시 5초 안 권한 회수 | 첫 403까지 최대 43ms, WebSocket 닫힘 1ms (keepalive 뒤, 3회차) | dev 11/25 | ✅ | [권한 측정](#권한-측정-dev-173), #249 |
| 조직 간 접근 차단 | 양방향 18건 모두 403 | dev 11/25 | ✅ | [권한 측정](#권한-측정-dev-173) |
| 다른 파드 사용자에게 1초 안 전달 | 100건 모두 1초 안, p95 3ms · 최대 6ms, 누락 · 중복 0건 | dev 11/27 | ✅ | [채팅 측정](#채팅-실시간-전달-측정-dev-240) |
| 파일 업로드 · 다운로드 원본 일치 · 미리보기 · 삭제 | 브라우저에서 업로드 · 목록 · 미리보기 · 다운로드 · 삭제, 새로고침 뒤 유지, 다른 조직 파일 요청 4종 모두 403(삭제 요청 뒤 파일 유지). 다운로드 원본 일치는 실제 MySQL · SeaweedFS에서 검증 | prod 11/24, 로컬 11/18 | ✅ (prod에서 해시 대조는 안 함) | [#176 운영 검증](https://github.com/ktcloud-cloudnative-2026/team03-HelloCloud/pull/176#issuecomment-7118430099), [file API](api/file.md) |
| 파드 하나 내려도 서비스 유지 | web · user · file · chat 파드 하나씩 삭제, 남은 파드로 기능 동작 | prod 11/26 | 부분 ✅ (무중단 · 오류 0건은 측정 안 함) | [7장](#7-s5-prod-장애-검증-결과-241) |
| Redis를 멈춰도 메시지 보존 | 중지 중 보낸 메시지가 새로고침 뒤 조회됨 | prod 11/26 | ✅ (놓친 메시지 자동 보충은 심화 프로젝트에서) | [7장](#7-s5-prod-장애-검증-결과-241) |
| 읽기 API p95 500ms · 에러율 1% 이하 (P4 부하 테스트) | HPA 전후 p95 114 → 94ms, Istio 후 256ms, 에러율 최대 0.0013% | dev 11/23~24 | ✅ | [6장](#6-부하-테스트-dev-146) |

- 권한 · 채팅 · 부하 측정은 dev에서 조건마다 1회 쟀습니다. prod에서 잰 것은 장애 시험(7장)뿐입니다
- 이미지 태그 · 파드 배치 같은 측정 조건은 근거 절마다 적혀 있습니다
- 파일 prod 확인(11/24)은 file `1dc5f44` 기준입니다. 그 뒤 file-service 코드는 바뀌지 않았고, 공통 모듈은 사용자 이름 표시만 바뀌었습니다(#226)

### 권한 측정 (dev, #173)

k6 스크립트 하나로 두 가지를 잽니다. 파일은 [deploy/loadtest/access/](../deploy/loadtest/access/)에 있고, 부하 테스트처럼
`loadtest` namespace에서 Job으로 한 번 돌고 지웁니다(AGENTS.md 예외). 계정 셋은 Keycloak 담당이 Secret으로 만듭니다:
`k6-loadtest-credentials`(조직 7 OWNER), `k6-access-member-credentials`(조직 7 MEMBER, 제거 대상),
`k6-access-owner-credentials`(다른 조직 OWNER).

- `MODE=revoke` (권한 회수): 멤버가 실시간 연결(WebSocket)을 열고 채널을 구독한 뒤, OWNER가 멤버를 제거합니다.
  제거 응답부터 0.5초마다 user(멤버 목록) · file(파일 목록) · chat(메시지 조회)을 불러 서비스마다 처음 403이 나온
  시간과 WebSocket이 닫힌 시간을 적습니다. 15초까지 기다리고, 한 번 막힌 뒤 다시 열리지 않는지도 봅니다.
  회차를 시작할 때 멤버가 조직에 없으면 OWNER가 초대 링크를 만들고 멤버가 수락해 다시 넣습니다(기본 3회차). 그래서 마지막 회차 뒤에는 `k6-access-member-credentials` 계정이 조직 7 밖에 남고, 다음 `MODE=revoke` 실행 때 다시 넣습니다(`MODE=isolation`은 이 계정을 건드리지 않음). 그 전에 이 계정으로 다른 측정(#240 등)이나 수동 확인을 하면 403이 납니다. 0.5초 간격이라 시간은 ±0.5초입니다
- `MODE=isolation` (조직 간 차단): 조직 7 OWNER가 다른 조직의, 다른 조직 OWNER가 조직 7의 user 멤버 목록,
  file 목록 · 다운로드 주소 · 미리보기 주소 · 삭제, chat 채널 목록 · 메시지 조회 · 보내기 · 결정 로그를 부르고
  응답 코드를 한 줄씩 남깁니다. 403 · 404가 아니면 `← 막히지 않음`이 붙고 기준(`isolation_not_blocked` 0건)에 걸립니다.
  삭제는 막히지 않으면 남의 파일이 지워지므로 맨 마지막에 부릅니다
- 측정에 쓸 채널 · 메시지 · 파일이 없으면 시작하자마자 멈춥니다. `CREATE_MISSING=1`이면 그 조직 OWNER로 만듭니다(데이터가 바뀜)
- 실행 · 정리는 6장의 부하 테스트와 같고 폴더만 `deploy/loadtest/access/`, Job 이름은 `k6-access-check`입니다.
  `run.env`의 `MODE`를 `revoke`나 `isolation`으로 바꿉니다. 멤버 제거는 데이터 변경이라 실행 전에 확인받습니다

| 날짜 | 측정 | user | file | chat | WebSocket 닫힘 | 판정 |
|---|---|---|---|---|---|---|
| 11/25 | 권한 회수 (최대, 3회차) | 57ms | 57ms | 57ms | 1ms | ✅ 기준 5초 안, 다시 열림 없음 |
| 11/25 | 조직 간 차단 (403 · 404 아닌 것) | 0건 | 0건 | 0건 | - | ✅ 양방향 18건 모두 403 |
| 11/25 | 권한 회수, keepalive 뒤 (최대, 3회차) | 43ms | 43ms | 43ms | 1ms | ✅ 기준 5초 안, 다시 열림 없음 |
| 12/15 | 권한 회수, 소속 확인 3초 캐시 뒤 (최대, 3회차) | 26ms | 3,083ms | 26ms | 1ms | ✅ 기준 5초 안, 다시 열림 없음 ([RS-04 결과](advanced/resilience.md#rs-04-소속-확인-캐시-결과-1215-dev)) |

11/25 조건: user · file `6b6356a`, chat `37db219`(허용 클라이언트에 k6-loadtest, #219), 세 서비스 모두 Istio 사이드카와 user 내부 API 접근 정책(#217).
세 서비스 모두 제거 응답 뒤 첫 확인(0.5초 간격)에서 바로 403이었습니다. 첫 측정은 chat의 Redis 연결이 1시간 넘게 조용하면
Envoy가 끊어(#193) 그동안의 멤버 제거 알림을 놓칠 수 있어, chat 파드가 뜬 지 몇 분 안에 쟀습니다.

keepalive 뒤 조건: chat `d48ca96`(Redis Publisher · Subscriber 30초 PING, #249), 나머지는 위와 같음. chat 파드 2개가 뜨고
약 1시간 3분 뒤(17:37)에 쟀고, 그때까지 두 파드 모두 Redis 끊김 로그가 없었습니다(keepalive 전에는 정확히 1시간에 끊김).
3회차 17 ~ 43ms(평균 약 30ms)로 첫 확인에서 바로 403이었습니다. 남는 한계: Redis 재시작 · 네트워크 장애로 끊긴 몇 초 사이의
멤버 제거 알림은 Pub/Sub이라 여전히 사라집니다. 새 요청은 소속 확인으로 막히고, 이미 열린 WebSocket만 해당합니다.

### 요청 한도 측정 (dev, #351)

사용자별 요청 한도(RS-05, 사용자당 1분 300건)를 확인합니다. 파일은 [deploy/loadtest/ratelimit/](../deploy/loadtest/ratelimit/)에 있고,
권한 측정과 같은 계정 Secret 셋으로 네 사용자를 동시에 3분 보냅니다. 조직 소속과 무관한 user 조회만 부릅니다.

| 사용자 | 계정 | 보내는 양 | 통과 기준 |
|---|---|---|---|
| 몰아 보내는 사용자 | `k6-access-member-credentials` | 초당 약 9건, `/api/users/me` · `/api/orgs` 번갈아(경로마다 따로 세지 않는지) | 1분 창마다 200이 300건 이하(시계 차이 5건 허용), 429마다 `Retry-After`와 `RATE_LIMITED` |
| 정상 사용자 | `k6-access-owner-credentials` | 2초마다 1건(화면 하나) | 429 0건 |
| 위조 요청 | 토큰 없음, 정상 사용자의 ID 헤더 | 초당 약 9건 | 모두 401(서비스), 429 0건. 정상 사용자 429도 0건이어야 헤더를 지운 것 |
| 기준 부하 계정 | `k6-loadtest-credentials` | 초당 약 9건 | 429 0건(한도 제외) |

- 실행 · 정리는 6장의 부하 테스트와 같고 폴더만 `deploy/loadtest/ratelimit/`, Job 이름은 `k6-rate-limit`입니다.
  cp의 `kubectl logs -f`가 끊기면 `kubectl -n loadtest wait --for=condition=complete --timeout=6m job/k6-rate-limit` 뒤 `logs`로 봅니다
- 같은 1분 창 안에서 다시 돌리면 앞 실행의 횟수가 남아 있으니, 끝나고 1분 넘게 기다린 뒤 다시 돌립니다
- `run.env`의 `ABUSE=0`은 몰아 보내는 사용자와 위조 요청을 뺀 대조군입니다. 정상 사용자의 p95(`http_req_duration{scenario:normal}`)를 `ABUSE=1`과 비교합니다
- 한도 횟수는 user · chat과 같은 DB VM Redis에 있습니다. Redis를 멈추는 장애 주입(RS-06) 중에는 한도도 꺼지므로 결과를 읽을 때 감안합니다

#### 결과 (12/15, dev)

한도 정책 `29eb87f`(#380), 08:19 ~ 08:22 UTC, 3분 1회, k6 `grafana/k6:2.4.0`. 기준을 모두 통과했습니다.

| 사용자 | 429 | 확인한 것 |
|---|---:|---|
| 몰아 보내는 사용자 | 545건 | 1분 창별 200이 275 · 300 · 300 · 289건(한도 300). 429 545건 모두 `Retry-After`와 `RATE_LIMITED` |
| 정상 사용자 | 0건 | - |
| 위조 요청 | 0건 | 1,747건 모두 401. 정상 사용자의 한도를 깎지 못함 |
| 기준 부하 계정 | 0건 | 한도 제외가 동작 |

- **합쳐서 셉니다.** 두 경로를 번갈아 불렀는데도 합친 200이 창마다 300건을 넘지 않았습니다
- k6의 실패율 43.69%(2,292건)는 일부러 낸 429 545건과 401 1,747건입니다
- 브라우저(12/15): 웹 채팅 · 파일 화면을 20여 초 쓰는 동안 `/api/` 요청에 401 · 429 없음, 채팅 WebSocket 연결됨, Keycloak 관리 콘솔(`/admin`) 로그인됨
- **정상 사용자의 응답 시간도 그대로입니다.** 같은 날 08:38 UTC까지 대조군과 이어서 한 번씩 더 쟀습니다. 정상 사용자는 2초에 1건이라 표본이 회차마다 약 90건이고, 0.17ms 차이는 의미를 둘 크기가 아닙니다

| 조건 | 정상 사용자 p95 | 정상 사용자 429 | 몰아 보내는 사용자 |
|---|---:|---:|---|
| 몰아 보내는 사용자 없음 (`ABUSE=0`) | 7.7ms | 0건 | - |
| 있음 (`ABUSE=1`) | 7.87ms | 0건 | 창별 200 300 · 300 · 300 · 248건, 429 566건 |

- **웹 안내(12/15):** 브라우저 계정으로 300건을 채운 뒤 채팅 메시지를 보내자 "보내지 못했어요: 요청이 너무 많습니다. 1분 뒤 다시 시도해 주세요."가 보였고, 쓰던 글은 입력칸에 남았습니다. 대시보드의 15초 자동 조회는 429를 받으면 안내 없이 그 카드만 `–`로 두고 다음 조회에서 회복합니다(코드로 확인)
- **아직 확인하지 않은 것:** 회의 입장. dev 웹에 회의 메뉴가 없어, 화면이 올라오면 `/rtc`가 401 없이 연결되는지 봅니다

### 채팅 실시간 전달 측정 (dev, #240)

US-06 성공 기준인 다른 파드 사용자에게 메시지 100건을 1초 이내에 전달하는지 확인했습니다.
k6 스크립트는 [deploy/loadtest/chat-delivery/](../deploy/loadtest/chat-delivery/)에 있습니다.

#### 측정 환경

- 측정 일시: 2026-11-27 11:38:58 ~ 11:40:00 (KST).
- 환경: dev, `ideaconnection-dev` namespace.
- chat 이미지: `d48ca96` (Redis Publisher · Subscriber 30초 PING 적용, #249).
- chat 파드 2개를 서로 다른 워커에 배치한 상태에서 측정했습니다. 두 파드 모두 재시작 0회였습니다.
- k6 이미지: `grafana/k6:2.4.0`.
- k6 Job: `loadtest/k6-chat-delivery`, 워커 w2 고정.
- k6 리소스: CPU requests 100m · limits 500m, 메모리 requests 64Mi · limits 256Mi.
- 테스트 조직: 7, 채널: `k6-chat-100`.
- 테스트 계정: `k6-loadtest-credentials`(OWNER), `k6-access-member-credentials`(MEMBER).
- 비밀번호 · 토큰 · Secret 값은 기록하지 않습니다.

| 역할 | 파드 | 노드 | Pod IP |
|---|---|---|---|
| 송신자 (OWNER) | chat-service-59b96d5ffb-m4mpl | t4-dev-w2 | 10.244.150.145 |
| 수신자 (MEMBER) | chat-service-59b96d5ffb-s6pdx | t4-dev-w1 | 10.244.48.151 |
| k6 | k6-chat-delivery-zf95p | t4-dev-w2 | 10.244.150.156 |


#### 재실행 방법

- [deploy/loadtest/chat-delivery/](../deploy/loadtest/chat-delivery/)의 파일을 cp 임시 폴더에 복사합니다.
- 현재 chat 파드의 IP와 노드를 확인합니다.

```bash
kubectl -n ideaconnection-dev get pods -l app.kubernetes.io/instance=chat-service -o wide
```

- 송신 파드와 k6 Job은 반드시 같은 워커 노드에서 실행합니다.
  서버의 메시지 시각(sentAt)은 송신 chat 파드에서 저장할 때 생성되므로,
  k6가 다른 노드에서 실행되면 노드 간 시계 차이가 전달 시간에 섞일 수 있습니다.
- 현재 job.yaml의 nodeSelector는 t4-dev-w2로 설정되어 있습니다.
  재측정 시 송신 파드를 w2에서 선택하거나, nodeSelector를 송신 파드가
  실행 중인 노드에 맞춰 변경합니다.
- 수신 파드는 송신 파드와 다른 파드를 지정합니다.
- `run.env`에 테스트 전용 `CHANNEL_ID`와 현재 파드 주소를 지정합니다.
- `CHAT_HTTP_URL`과 `SENDER_WS_URL`은 같은 송신 파드, `WS_URL`은 다른 수신 파드의 주소를 지정합니다.
- 두 계정의 조직 소속과 채널 접근 권한을 확인하고, 권한 회수 측정과 실행 시간이 겹치지 않도록 합니다.
- 필수 주소 누락 · 주소 형식 오류 · 송수신 주소 중복 · 송신 HTTP와 WS 주소 불일치 시 실행을 중단합니다.
- 기본값인 `MESSAGE_COUNT=1`로 사전 측정한 뒤, 성공하면 Job과 ConfigMap을 삭제하고 `MESSAGE_COUNT=100`으로 변경해 본 측정을 진행합니다.

```bash
kubectl apply -k .
kubectl -n loadtest logs -f job/k6-chat-delivery
```

측정 결과와 Prometheus 지표를 보존한 뒤 테스트 리소스를 정리합니다.

```bash
kubectl delete -k .
```

기존 namespace · Secret은 삭제하지 않습니다.


#### 측정 방법

- 두 계정의 인증 · 조직 소속 · 채널 접근 권한을 먼저 확인합니다.
- 서로 다른 chat 파드에 WebSocket을 직접 연결하고 같은 채널을 구독합니다.
- Prometheus에서 파드별 WebSocket 연결 수를 확인할 수 있도록 60초 대기합니다.
- 송신 파드의 메시지 전송 API에 고유한 `clientMessageId`를 가진 메시지 100건을 순차 전송합니다.
- 수신 파드의 `MESSAGE_CREATED` 이벤트를 확인하고 메시지 ID를 대조해 누락 · 중복을 확인합니다.
- `chat_delivery_ms`: 서버 메시지의 `sentAt`부터 수신자의 WebSocket 이벤트 수신까지 걸린 시간입니다.
- `chat_e2e_ms`: HTTP 전송 요청 시작부터 WebSocket 이벤트 수신까지 걸린 시간입니다.
- 전송 후 최대 10초 동안 수신을 기다리고, 추가 1초 동안 중복 수신을 확인합니다.
- 합격선: 메시지 100건 전송 · 수신, 개별 메시지 전달 시간 1초 이하, 누락 · 중복 · 시간값 오류 · 테스트 오류 0건.

#### 측정 결과

| 날짜 | 측정 | 전송 | 수신 | 1초 이내 | 1초 초과 | 누락 | 중복 | 판정 |
|---|---|---|---|---|---|---|---|---|
| 11/27 | 사전 측정 | 1건 | 1건 | 100% | 0건 | 0건 | 0건 | ✅ PASS |
| 11/27 | 본 측정 | 100건 | 100건 | 100% | 0건 | 0건 | 0건 | ✅ PASS |

본 측정의 전달 시간은 다음과 같습니다.

| 지표 | 최소 | 평균 | 중앙값 | p95 | p99 | 최대 |
|---|---|---|---|---|---|---|
| 서버 메시지 시각 → WS 수신 | 2ms | 2.62ms | 3ms | 3ms | 4.02ms | 6ms |
| HTTP 요청 시작 → WS 수신 | 12ms | 15.15ms | 15ms | 19ms | 22.02ms | 24ms |

- 테스트 ID: `5c8320a7-0f53-488d-9fcf-bc1d706067ac`.
- HTTP 요청 실패: 0/108건(인증 · 접근 확인 요청 포함).
- 잘못된 시간값 · 테스트 오류: 0건.
- k6 Threshold: 8개 모두 통과.
- 전체 관찰 시간: 2,561ms(100건 순차 전송 및 추가 중복 확인 시간 포함).
- Job 실행 결과: `Completed`, 재시작 0회.

#### 리뷰 반영 후 추가 검증 (11/27, #264)

- 누락 건수와 미전송(HTTP 성공 미확인) 건수를 분리했습니다.
- 송신·수신 WebSocket의 ERROR 응답 처리와 JSON 파싱 예외 처리를 보완했습니다.
- 채널 목록 응답의 배열 여부를 검증하도록 수정했습니다.
- JavaScript 문법 검사 및 Git 공백 검사를 통과했습니다.

| 독립 로직 검증 | 결과 |
|---|---|
| 주소 검증 | 5/5 통과 |
| 누락·미전송 집계 | 6/6 통과 |
| 채널 응답 배열 검증 | 7/7 통과 |
| WebSocket 오류 처리 | 8/8 통과 |
| 합계 | 26/26 통과 |

수정된 스크립트로 dev 환경에서 메시지 1건을 추가 측정했습니다.

- 측정 일시: 2026-11-27 15:02:07 ~ 15:03:08 (KST).
- 테스트 ID: `9d4f192d-576f-4f8e-a000-2012dd1a2dcc`.
- 기존 송신·수신 chat 파드와 동일한 조건에서 실행했습니다.
- k6 실행 노드: t4-dev-w2 (송신 파드와 동일).
- 전송·수신: 1/1건, 1초 이내 전달 비율 100%.
- 메시지 전달 시간: 4ms, HTTP 요청 시작부터 수신까지 23ms.
- 미전송·누락·중복·1초 초과·시간값 오류·테스트 오류: 모두 0건.
- k6 Threshold 8개 모두 통과, Job 정상 종료.
- 측정 로그 저장 후 Job 및 ConfigMap 2개 삭제 완료.

독립 로직 테스트는 가상 입력을 이용한 검증이며,
실제 서버의 오류 상황을 강제로 발생시키지는 않았습니다.
오전 100건 본 측정 결과는 유지하며, 오후 측정은
리뷰 반영 버전의 정상 실행을 확인하기 위한 사전 측정입니다.

#### Prometheus 교차 검증

WebSocket 연결 수는 다음 쿼리로 확인했습니다.

```promql
chat_websocket_connections{namespace="ideaconnection-dev"}
```

메시지 전송 API의 HTTP 201 응답 누적값은 다음 쿼리로 확인했습니다.

```promql
http_server_requests_seconds_count{
  namespace="ideaconnection-dev",
  job="chat-service",
  method="POST",
  status="201",
  uri="/api/chat/channels/:id/messages"
}
```

| 검증 항목 | 송신 파드 (m4mpl) | 수신 파드 (s6pdx) |
|---|---|---|
| 측정 전 WebSocket 연결 수 | 0 | 0 |
| 측정 중 WebSocket 연결 수 | 1 | 1 |
| 측정 후 WebSocket 연결 수 | 0 | 0 |
| HTTP 201 누적 요청 수 | 5 → 105 | 5 → 5 |
| HTTP 201 증가량 | 100건 | 0건 |

두 파드의 WebSocket 구독 로그와 Prometheus 연결 지표를 대조했습니다.
송신 파드의 메시지 전송 요청만 100건 증가했고, 수신 파드에서는 증가하지 않았습니다.
k6 수신 결과까지 함께 확인해 서로 다른 파드 간 메시지 100건의 실시간 전달을 검증했습니다.

#### 측정 범위와 한계

- 채팅 HTTP 전송과 WebSocket 연결은 서로 다른 파드를 확실히 지정하기 위해 Pod IP로 직접 연결했습니다.
  인증 · 조직 소속 · 채널 접근 확인은 dev Gateway를 경유했습니다.
- Gateway를 경유하는 채팅 전체 경로의 성능이나 prod 환경의 전달 성능을 측정한 결과는 아닙니다.
- 메시지 100건을 순차 전송한 1회 본 측정이며, 동시 다수 사용자 부하나 초당 100건 처리량을 검증한 것은 아닙니다.
- 성공 기준은 100건 전체의 전송 소요 시간이 아니라 각 메시지의 전달 시간이 1초 이내인지 여부입니다.
- 서버 메시지의 sentAt은 송신 chat 파드에서 메시지를 저장할 때 생성됩니다.
  이번 측정에서는 송신 파드와 k6 Job을 같은 노드(t4-dev-w2)에 배치하여
  노드 간 시계 차이의 영향을 피했습니다.
  재측정 시에도 송신 파드와 k6 Job의 실행 노드를 일치시켜야 합니다.
- Prometheus 지표는 수집 간격에 따라 실제 연결 · 해제 시각과 차이가 날 수 있습니다.
- 중복 수신 여부는 테스트 관찰 구간을 기준으로 판정했습니다.
- 장애 중 메시지 보존 및 재연결 후 복구는 별도 검증 항목입니다(#241, US-07).

#### 정리

- 측정 결과 로그 저장 후 k6 Job 1개와 ConfigMap 2개를 삭제했습니다.
- 기존 namespace · Secret · 서비스 배포 설정은 변경하지 않았습니다.
- 테스트 채널 및 메시지는 유지하고, MEMBER 계정도 조직 7에 소속된 상태로 유지했습니다.
- chat 파드 재시작이나 Redis 장애 주입 없이 측정했습니다.

**결과: dev 환경에서 US-06 교차 파드 메시지 100건 전달 기준 통과.
1초 이내 전달 비율 100%, p95 3ms, 최대 6ms, 누락 · 중복 0건.**

## 3. 로그 형식 (모든 서비스 같게)
```json
{"time":"2026-11-04T09:00:00+09:00","level":"info","service":"<서비스>","request_id":"<id>","message":"<내용>"}
```

- dev 로그는 Loki에 모읍니다([deploy/README.md](../deploy/README.md#로그-dev)). Grafana Explore에서 Loki를 고르고
  `{namespace="ideaconnection-dev", app="user-service"} | json | request_id="<id>"`로 한 요청의 로그를 찾습니다.
- user · file은 공통 `JsonLogFormatter`로 이 형식을 씁니다. chat(NestJS)은 아직 기본 형식입니다.
- user · file은 시작할 때와 5xx 서버 오류가 날 때만 로그를 남기고, 평소 요청과 4xx 응답에는 남기지 않습니다. 그래서
  5xx가 난 요청만 `request_id`로 찾습니다(11/24 확인, #169). file이 user를 부를 때 `X-Request-Id`를 넘겨 두 서비스 로그의 ID는 같습니다.
- 이대로 두기로 했습니다(팀 결정 11/25, #169). 장애를 찾을 때 필요한 5xx는 user → file까지 이어서 보이고, S5 측정은 k6 결과로
  판정해서 앱 로그가 필요 없기 때문입니다. 요청마다 로그를 남기면 세 서비스 모두 코드를 고쳐야 하고, 부하 테스트(초당 약 2,000건)
  한 번에 dev Loki(5Gi · 3일)가 찰 수 있습니다. **포기하는 점:** 403 · 404 같은 요청은 하나씩 따라갈 수 없습니다

## 4. 알림 기준
| 조건 | 받는 사람 | 대응 문서(런북) |
|---|---|---|
| (dev · prod) 사용자 요청 5xx 비율이 5분 · 30분 모두 7.2% 초과, 1시간 50건 이상 (`IdeaConnectionErrorBudgetBurnCritical`, critical) | Discord #alertmanager-관리 · 앱 채팅 · 예비 메일 (앱 채팅 · 메일은 dev만) | [HTTP 5xx 경보 대응](runbook.md#http-5xx-에러율-경보-대응) |
| (dev · prod) 사용자 요청 5xx 비율이 30분 · 6시간 모두 3% 초과, 1시간 50건 이상 (`IdeaConnectionErrorBudgetBurnWarning`, warning) | Discord #alertmanager-관리 | 같음 |
| (dev · prod) 1시간 50건 미만일 때 사용자 요청 5xx가 10분 동안 5건 이상 (`IdeaConnectionErrorsLowTraffic`, warning) | Discord #alertmanager-관리 | 같음 |
| (dev · prod) 앱 Deployment의 준비된 파드가 1분 넘게 0개 (`IdeaConnectionServiceDown`, critical) | Discord #alertmanager-관리 · 앱 채팅 · 예비 메일 (앱 채팅 · 메일은 dev만) | 파드 이벤트 · 로그 확인, 같은 런북 |
| (dev · prod) 사용자 요청 중 500ms 넘은 비율이 5분 · 30분 모두 30% 초과, 1시간 50건 이상 (`IdeaConnectionLatencyBudgetBurnFast`, warning) | Discord #alertmanager-관리 | 느린 경로 · DB · 호출 대상 지연 확인 |
| (dev · prod) 사용자 요청 중 500ms 넘은 비율이 30분 · 6시간 모두 15% 초과, 1시간 50건 이상 (`IdeaConnectionLatencyBudgetBurnSlow`, warning) | Discord #alertmanager-관리 | 같음 |
| 내부 호출(`/internal`) 5xx가 10분 동안 5건 이상 (`IdeaConnectionInternalErrors`) | Discord #alertmanager-관리 | 해당 서비스 로그 · 호출한 쪽(예약 알림, 경보 웹훅 등) 확인 |
| dev · prod cp 남은 메모리 500Mi 미만이 3분 지속 (`IdeaConnectionControlPlaneMemoryLow`) | Discord #alertmanager-관리 · 예비 메일 (메일은 dev만) | cp에서 VS Code 원격 접속 · 빌드 중단, API 서버 메모리 확인 |
| (dev · prod) DB VM의 Redis · MySQL · MongoDB · PostgreSQL 중 하나가 1분 넘게 연결 안 됨 (`IdeaConnectionDatabaseDown`, critical) | Discord #alertmanager-관리 · 예비 메일 (메일은 dev만) | [Redis가 멈춤](runbook.md#redis가-멈춤--새-메시지가-실시간으로-안-옴) · [MongoDB가 멈춤](runbook.md#mongodb가-멈춤--채팅-메시지를-저장--조회하지-못함) · [PostgreSQL이 멈춤](runbook.md#postgresql이-멈춤--일정--회의를-저장--조회하지-못함) · [user 서비스가 멈춤](runbook.md#user-서비스가-멈춤--조직-api가-503)(MySQL) |
| (dev · prod) DB VM exporter에 2분 넘게 접속 안 됨 (`IdeaConnectionDatabaseScrapeDown`, warning). 여러 개가 함께 울리면 DB VM 전체가 꺼졌을 수 있음 | Discord #alertmanager-관리 | DB VM 상태 · exporter 컨테이너 확인(bastion 경유) |
| (dev · prod) DB VM 남은 메모리 10% 미만이 5분 (`IdeaConnectionDatabaseVmMemoryLow`, warning). DB 4개가 VM 하나를 나눠 씀(#292) | Discord #alertmanager-관리 | DB 컨테이너 메모리(`docker stats`) 확인, 계속 모자라면 팀장에게 VM 메모리 증설 요청 |
| (dev) Alertmanager가 최근 10분 동안 Discord · 앱 채팅 · 메일 중 하나로 경보를 못 보냄 (`IdeaConnectionAlertDeliveryFailed`, critical). prod는 다른 길(메일)이 없어 보내지 않고 Prometheus 경보 화면에서만 봄 | Discord #alertmanager-관리 · 예비 메일 | 받는 쪽(Discord 웹후크 · notification · Gmail 앱 비밀번호) 상태, Alertmanager 로그 |
| 기본 경보: 파드 반복 재시작(`KubePodCrashLooping`) · 파드 수 미달(`KubeDeploymentReplicasMismatch`) · 파드 15분 넘게 준비 안 됨(`KubePodNotReady`) · 지표 수집 끊김(`TargetDown`) | Discord #alertmanager-관리 | 파드 이벤트 · 로그 확인 (dev · prod. TargetDown만 meeting · document 제외) |

### Alertmanager → Discord 연동

- 설정 파일: `deploy/manifests/monitoring/dev/ideaconnection-discord.yaml`, `deploy/manifests/monitoring/prod/ideaconnection-discord.yaml`
- Alertmanager 네임스페이스: `monitoring`
- 알림 대상 네임스페이스: `monitoring`, `ideaconnection-dev`(prod는 `ideaconnection-prod`)
- 알림 대상 경보(dev): `IdeaConnectionErrorBudgetBurnCritical`, `IdeaConnectionErrorBudgetBurnWarning`, `IdeaConnectionErrorsLowTraffic`,
  `IdeaConnectionServiceDown`, `IdeaConnectionLatencyBudgetBurnFast`, `IdeaConnectionLatencyBudgetBurnSlow`,
  `IdeaConnectionInternalErrors`, `IdeaConnectionControlPlaneMemoryLow`, `IdeaConnectionDatabaseDown`,
  `IdeaConnectionDatabaseScrapeDown`, `IdeaConnectionDatabaseVmMemoryLow`, `IdeaConnectionAlertDeliveryFailed`,
  `KubePodCrashLooping`, `KubeDeploymentReplicasMismatch`, `KubePodNotReady`, `TargetDown`. meeting · document는
  지표 주소가 없어 TargetDown이 계속 울려서, 지표가 생길 때까지 그 두 서비스의 TargetDown만 뺀다(#327)
- prod도 같은 경보를 보낸다(#391). 다만 `IdeaConnectionAlertDeliveryFailed`는 빼고, 앱 채팅 · 예비 메일 경로가 없다. 예전 prod 경보 `IdeaConnectionHighErrorRate`(5xx 5%가 5분, #132)는 지웠다
- 메시지에는 `summary`와 함께 대상 이름이 든 `description`을 보낸다. 줄마다 앞에 등급(`[critical]` · `[warning]`)을 붙인다(dev · prod, #391)
- DB VM · 부하 발생기 VM(`db-vm-*`, `loadgen-node`)은 `namespace` 라벨이 없어 이 경로로 TargetDown이 오지 않는다. 그래서 DB VM 경보(멈춤 2개 · 메모리 1개)에 `namespace: monitoring`을 붙여 따로 보낸다(#391). PostgreSQL은 `db-vm-postgres`(9187)로 모아 멈춤 경보에 함께 본다
- DB 멈춤 경보는 promtool 가짜 데이터로만 시험했다. 실제로 멈춰서 지표가 0이 되는지는 Redis만 장애 주입 시험 3(#389)에서 확인하고, MySQL · MongoDB · PostgreSQL은 일부러 멈추지 않아 실제 확인 기록이 없다
- cp 메모리 경보는 cp가 멈춰 지표가 사라져도 15분 동안 유지한다(`keep_firing_for`)
- Discord 웹후크 이름: `IdeaConnection-Alertmanager`
- 웹후크 Secret: `monitoring/ideaconnection-discord-webhook`
- Secret 키: `webhook-url`
- 경보 해제 알림: `sendResolved: true`
- 같은 묶음을 다시 보내는 간격: 5분(`groupInterval`). 첫 알림은 10초 안에 간다. 12/23 시험 때 1분 간격이라 같은 경보가 여러 번 와서 늘렸다(#391)
- 소진 속도 경보(critical · warning)는 조건이 풀려도 5분 동안 유지한다(`keep_firing_for`). 비율이 기준선 근처에서 오르내리면 풀렸다 다시 울렸기 때문이다. 그래서 RESOLVED는 실제 회복보다 최대 5분 늦게 온다. 회복 시간(MTTR)은 RESOLVED가 아니라 서비스가 다시 정상 응답한 시각으로 잰다
- 네임스페이스 전략: `OnNamespaceExceptForAlertmanagerNamespace`
- Helm 설정: `deploy/values/monitoring/values.yaml`

Discord 웹후크 URL은 Git에 저장하지 않는다.
새 클러스터에서는 웹후크 Secret을 별도로 생성해야 한다.
설정 변경 후 Argo CD 동기화 및 실제 Alertmanager 라우팅을 확인한다.

### Alertmanager → 예비 메일 (dev, #391)

- 설정 파일: `deploy/manifests/monitoring/dev/ideaconnection-email.yaml`
- Discord가 고장 나거나 Discord로 못 보낼 때를 대비한 예비 경로다. 받는 곳은 공용 Gmail `hellocloud.alerts@gmail.com`(12/16 팀 결정, 김기선 관리)
- 메일로도 보내는 경보: `IdeaConnectionErrorBudgetBurnCritical`, `IdeaConnectionServiceDown`, `IdeaConnectionControlPlaneMemoryLow`, `IdeaConnectionDatabaseDown`, `IdeaConnectionAlertDeliveryFailed`. Discord에는 그대로 간다
- 보내는 길: Gmail SMTP(`smtp.gmail.com:587`, TLS). 앱 비밀번호는 Secret `monitoring/ideaconnection-alert-email`(키 `password`)에만 있다. 만드는 법은 `deploy/cluster/README.md`
- `IdeaConnectionAlertDeliveryFailed`: 최근 10분 동안 Discord · 앱 채팅(webhook) · 메일 중 하나로 못 보내면 울린다. 메일 실패는 메일로 다시 보내지 않고 Discord로만 받는다(#339와 같은 고리 방지)
- 전달 실패 경보는 몇 분 늦을 수 있다. 시간 초과처럼 다시 시도하는 실패는 묶음 간격이 지나야 실패로 집계되기 때문이다(앱 채팅 약 1분, 메일 최대 약 5분)
- dev Alertmanager 파드에서 `smtp.gmail.com:587`로 나가는 것을 12/16에 확인했다. NetworkPolicy를 걸 때 이 길을 열어 둬야 한다(#334)

### Alertmanager → 앱 채팅 (dev, US-19)

- 설정 파일: `deploy/manifests/monitoring/dev/ideaconnection-chat.yaml`
- critical 경보(`IdeaConnectionErrorBudgetBurnCritical`, `IdeaConnectionServiceDown`)를 Discord와 함께 notification-service로 보내고, notification이 장애 채널에 남긴다
- notification-service 자신의 경보는 보내지 않고 Discord로만 받는다. notification이 고장 나면 전달 실패가 다시 경보가 되어 되풀이되기 때문이다(#339)
- 첫 전달은 1초 안에 보낸다(US-19 "5초 안에 도착"). 같은 묶음을 다시 보내는 간격은 1분으로 둬서, 고리가 생겨도 3초마다 쏟아지지 않게 한다

### 검증 결과 (2026-11-23)

- 테스트 환경: `ideaconnection-dev`
- 테스트 서비스: `ideaconnection-alert-test`
- HTTP 500 요청을 반복 발생시켜 5xx 에러율 5% 초과
- Prometheus에서 `IdeaConnectionHighErrorRate`의 `firing` 상태 확인
- Discord에서 `FIRING - IdeaConnection` 수신 성공
- 요청 중단 후 Prometheus 활성 경보 해제 확인
- Discord에서 `RESOLVED - IdeaConnection` 수신 성공
- 테스트용 Deployment, Service, ConfigMap 삭제 완료

**결과: 경보 발생부터 해제 알림까지 전체 흐름 검증 성공.**

## 5. 코드에 처음부터 넣을 것
- [x] `/metrics` 엔드포인트 (user, file, chat)
- [ ] 요청 ID 헤더를 받아서 다음 서비스로 전달

## 6. 부하 테스트 (dev, #146)

k6(가상 사용자를 만들어 요청을 계속 보내는 도구)로 user · file의 읽기 API 3개
(`GET /api/users/me`, `GET /api/orgs`, `GET /api/files?orgId=`)를 반복해서 부릅니다.
같은 시나리오를 HPA를 끈 상태와 켠 상태로 한 번씩 돌려 비교합니다.

- 합격선: 사용자 수가 일정한 5분 구간에서 p95 500ms 이하([요구사항](requirements.md)), 에러율 1% 이하.
  워밍업 2분과 마무리 1분은 숫자가 흔들려서 판정에서 뺍니다.
- k6는 클러스터 안 `loadtest` 네임스페이스에서 Job으로 한 번 돌고 끝납니다. 실제 사용자와 같은
  입구(dev Gateway)를 지나고, cp와 CPU를 나눠 쓰지 않기 위해서입니다. 한 번 쓰고 지우는 도구라
  Argo CD 밖에서 손으로 올립니다(팀장 승인). 파일은 [deploy/loadtest/](../deploy/loadtest/)에 있습니다.
- k6 파드는 CPU를 0.5~2개로 제한하고, 전후 비교가 같은 조건이 되도록 w2에 고정합니다(`nodeSelector`). 워커가 2대라
  측정 대상과 같은 노드일 수 있어 k6 CPU를 결과에 함께 적습니다. cp에는 두지 않습니다(apiserver · etcd가 느려지면 HPA · Argo까지
  흔들림). 서비스 파드를 피하는 규칙(podAntiAffinity)은 쓰지 않습니다. 스케줄러가 이 규칙을 거꾸로도 적용해 서비스 파드가 k6 노드를
  피하면서 배치가 흔들렸습니다(11/24, #214 댓글).

### 준비 (한 번)

- dev Keycloak에 테스트 전용 클라이언트 `k6-loadtest`: Direct Access Grants(아이디 · 비밀번호로 바로
  토큰 받기) 켜기, access token 수명 15분. 8분 시나리오 중에 토큰이 끊기면 401이 에러율에 섞이기 때문입니다.
  수명은 realm 전체가 아니라 이 클라이언트 설정(Advanced)에만 겁니다. 웹 클라이언트 `hellocloud-web`은
  로그인 화면을 거치므로 켜지 않습니다(dev는 꺼져 있음).
- 테스트 계정: 테스트 조직에 속하고, 그 조직에 파일이 몇 개 있어야 합니다. 조직 번호는 `run.env`의 `ORG_ID`에
  적습니다. 계정이 그 조직에 없으면 k6가 시작하자마자 멈춥니다.
- dev의 문서·회의 API도 `k6-loadtest` 토큰을 허용해 배포 후 실제 요청을 검증합니다. prod는 웹 클라이언트만 허용합니다.
- `loadtest` namespace와 테스트 계정 Secret `k6-loadtest-credentials`(키 `username`, `password`)는 Keycloak 담당이
  손으로 만듭니다(시크릿 생성 예외). 비밀번호는 채팅 · 문서에 쓰지 않고 Secret에만 둡니다.
- 로그인은 가상 사용자마다 처음 한 번만 합니다. 매번 하면 user · file이 아니라 Keycloak을 재게 됩니다.

### 실행 (cp)

팀 공용 저장소 폴더는 건드리지 않고, 파일을 임시 폴더에 내려받아 씁니다.

```bash
mkdir -p /tmp/k6-loadtest && cd /tmp/k6-loadtest
for f in kustomization.yaml job.yaml read-apis.js run.env; do
  curl -fsSLO "https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team03-HelloCloud/main/deploy/loadtest/$f"
done

# 1. 테스트 계정 Secret이 있는지 이름만 확인한다 (값은 출력하지 않는다)
kubectl -n loadtest get secret k6-loadtest-credentials

# 2. smoke: 1명, 30초. 토큰 · 주소 · 이미지가 맞는지만 본다 (run.env 기본값)
kubectl apply -k .
kubectl -n loadtest get pods -o wide   # k6는 w2에 고정. Pending이면 w2 자리(describe nodes)를 확인한다. 그대로 두면 15분 뒤 실패
kubectl -n loadtest logs -f job/k6-read-apis

# 3. 병목 찾기: 2분마다 10 → 30 → 50 → 100 → 200명. HPA를 끈 뒤(파드 1개의 한계를 본다) 채널에 시간대를 알리고 시작한다
kubectl -n loadtest delete job k6-read-apis
printf 'MODE=step\nORG_ID=7\n' > run.env
kubectl apply -k .
kubectl -n loadtest logs -f job/k6-read-apis

# 4. 본 실행: Job은 고칠 수 없어 지우고 다시 만든다. VUS는 3에서 찾은 병목 칸의 사람 수
#    11/23 값: 200명 · 쉬는 시간 0.2초(STEPS=100,200,300 · THINK_SECONDS=0.2로 찾음). Istio 전후 비교도 이 값으로 돌린다
kubectl -n loadtest delete job k6-read-apis
printf 'MODE=full\nVUS=200\nTHINK_SECONDS=0.2\nORG_ID=7\n' > run.env
kubectl apply -k .
kubectl -n loadtest logs -f job/k6-read-apis
```

- 병목 찾기(`MODE=step`): 사람 수를 칸마다 30초에 걸쳐 늘리고(한꺼번에 늘리면 새 가상 사용자 로그인으로 Keycloak CPU가 튐)
  나머지 90초는 그대로 둡니다. 요약에 칸(`step:10`, `step:30` …)마다 p95 · 에러율이 따로 나오고, 로그에
  `step 30명 시작 <시각>`이 칸마다 한 줄 찍힙니다. 꺾이는 지점은 이 시각으로 Grafana 시간대별 p95 · 요청 수를 보고 찾습니다
- 그 칸에서 먼저 한계에 닿는 것(user · file CPU, DB 연결, 메모리)이 병목입니다. k6 자신과 Keycloak의 CPU도 같이 봅니다.
  k6가 먼저 지치면 서비스가 아니라 측정 도구의 한계입니다. file 목록 API는 user의 소속 확인을 부르므로 file p95에는 user
  시간이 섞입니다. 병목이 DB나 소속 확인 호출이면 HPA만으로는 나아지지 않으니 인덱스나 캐시를 두 번째 개선으로 잡습니다
- 어느 칸이든 에러가 5%를 넘으면(30초 지켜본 뒤) dev를 지키려고 k6가 스스로 멈춥니다. 칸은 `STEPS`(예: `STEPS=10,30,50`),
  칸 길이는 `STEP_SECONDS`(기본 120)로 바꿉니다. Job은 15분이 지나면 강제로 끝나니 칸 수 × 칸 길이 + 30초가 15분을 넘지 않게 합니다
- 가상 사용자 한 명은 API 3개를 부르고 `THINK_SECONDS`(기본 1초)만큼 쉽니다. 사람 수를 더 늘리기 어려우면 이 값을 줄여(예: `0.2`)
  같은 사람 수로 요청을 더 많이 보냅니다. 결과에는 사람 수와 함께 이 값을 적습니다
- 로그 끝의 요약에서 `http_req_duration{scenario:load,type:api}`의 p(95)와
  `http_req_failed{scenario:load,type:api}`를 봅니다. 합격선을 넘으면 ✗가 붙습니다.
- 같은 시간대의 Grafana 화면(요청 수, 에러율, p95, CPU, 파드 수)을 캡처합니다. 전후 비교 그래프는 시간 범위 길이를 같게
  맞춥니다. 2차(HPA 켬)는 파드 수 패널을 꼭 캡처합니다(P4 심화 (3) "Pod 수 · 응답 시간 그래프")
- Istio 전후 비교는 requests · HPA 상태와 배치(user · file이 어느 노드에 있는지)를 같게 두고, 사이드카 CPU · 메모리도 같이 적습니다.
  dev user는 file이 있는 노드를 되도록 피합니다(#214). 측정 전후 `kubectl -n ideaconnection-dev get pods -o wide`로 배치를 기록합니다

### HPA 끄고 켜기

dev Argo 앱은 손으로 바꾼 것을 되돌리므로(`selfHeal`), 1차 · 2차 전환은 user · file의
`deploy/values/<서비스>/values-dev.yaml`에서 `autoscaling.enabled`를 바꾸는 PR로 합니다.
2026-11-23에는 병목인 user만 바꿨습니다(1차 `false`, 2차 `true`). file까지 켜면 둘 다 바로 3개가 돼 워커가 빠듯하고,
원인 → 조치 → 효과를 나눠 보기 어렵기 때문입니다(팀장 결정). 머지 후 `kubectl -n ideaconnection-dev get hpa`로 상태를 확인하고 실행합니다.

HPA는 CPU requests 대비 사용률로 늘리고, 스케줄러는 requests로 노드 자리를 봅니다. requests가 실사용보다 작으면 새 파드가
한 노드에 몰립니다(2차-1: user requests 100m, 새 파드 2개가 file과 같은 w1에 떠 w1 CPU 100%). file도 requests가 100m라 file이 있는 노드가
한가해 보였습니다. 그래서 dev user · file 모두 CPU requests를 실사용(파드당 약 1코어)에 맞추고, user는 노드에 나눠 띄웁니다(#207). 실행 전 `kubectl describe nodes`의 Allocated resources로
워커 여유를 봅니다(k6 파드 · chat 포함).

### 정리

```bash
cd /tmp/k6-loadtest && kubectl delete -k .   # Job과 설정(ConfigMap)만 지운다. namespace · Secret은 남는다
cd / && rm -rf /tmp/k6-loadtest
```

### 결과

에러율은 k6 `http_req_failed`(4xx도 실패로 셈)를 씁니다. 대시보드 에러율 패널은 5xx만 셉니다.

| 회차 | 날짜 | HPA · CPU requests | 가상 사용자 | p95 | 처리량(초당 요청) | 에러율 | 최대 파드 수 |
|---|---|---|---|---|---|---|---|
| 병목 찾기 (쉬는 시간 1초) | 11/23 | 끔 · 100m | 10 → 400명 | 7 → 11ms | 약 26 → 1,140 | 0% | 1 |
| 병목 찾기 (쉬는 시간 0.2초) | 11/23 | 끔 · 100m | 100 → 200 → 300명 | 11 → 111 → 232ms | 약 1,210 → 1,920 → 1,990 | 0% | 1 |
| 1차 | 11/23 | 끔 · 100m | 200명 (0.2초) | 114ms | 약 1,980 | 0% | 1 |
| 2차-1 | 11/23 | 켬(1~3) · 100m | 200명 (0.2초) | 227ms | 약 1,730 | 0.0002% (1건) | 3 |
| 2차-2 | 11/23 | 켬(1~3) · 1000m, 노드에 나눔 | 200명 (0.2초) | 94ms | 약 2,100 | 0.0003% (2건) | 3 |
| Istio 후 ① (참고) | 11/24 | 2차-2 + 사이드카(user · file) | 200명 (0.2초) | 383ms | 약 1,560 | 0.0013% (7건) | 3 |
| Istio 후 ② (참고) | 11/24 | ① + file 노드 피하기(#214) | 200명 (0.2초) | 319ms | 약 1,815 | 0% | 3 |
| Istio 후 ③ | 11/24 | ② + k6 피하기 규칙 뺌 | 200명 (0.2초) | 256ms | 약 1,970 | 0.0013% (8건) | 3 |

- 쉬는 시간 1초로는 400명까지 꺾이는 칸이 없어, 쉬는 시간을 0.2초로 줄여 200명에서 병목을 찾았습니다. 본 실행(1 · 2차)은 이 칸으로 돌립니다
- 병목은 user-service입니다. 파드 1개가 약 2.1코어에서 처리량이 평평해집니다(파드 3개로 나누면 파드당 약 1코어). file은 요청마다 user에 소속을 물어 더 느립니다
  (파드가 다 뜬 뒤 서버 쪽 p95: 1차 file 152ms · user 52ms → 2차-2 file 61ms · user 8ms)
- 같은 측정 동안 DB VM CPU는 약 55%, DB 연결 수는 파드 수만큼만 늘어 DB는 병목이 아니었습니다
- 표의 p95 · 처리량은 k6 판정 구간 5분 전체입니다. 2차-1 · 2차-2는 HPA가 파드를 늘리는 동안(새 파드의 첫 요청은 느림)도
  들어 있습니다. 파드가 다 뜬 뒤만 본 값은 위의 서버 쪽 p95입니다(판정 구간 안에 남은 시간이라 2차-1 2분 30초 · 2차-2 1분)
- k6는 매번 측정 대상과 같은 워커(w2)에서 돌았습니다. 1차 · 2차-1은 user와, 2차-2는 file · user 1개와 같은 노드입니다.
  k6 CPU는 1차 약 0.85코어, 2차-1 약 0.6코어, 2차-2 약 0.7코어라 그 노드 CPU에 이만큼이 섞여 있습니다.
  11/24부터는 k6를 w2에 고정하고 k6 CPU를 함께 적습니다(Istio 후 ①~③ 0.41~0.47코어)
- **Istio 전후 공식 비교는 2차-2와 ③입니다.** 둘 다 file 노드에 user 1개, 다른 노드에 user 2개입니다(③은 w1 file + user 1 / w2 user 2 + k6).
  다만 k6 이웃은 다릅니다(2차-2: file + user 1 / ③: user 2). 가장 영향이 큰 file이 2차-2에서는 k6와 CPU를 나눠 썼으니, 94 → 256ms가 모두 사이드카 비용은 아닙니다.
  p95 94 → 256ms(약 2.7배), 처리량 약 2,100 → 1,970/초(약 6% 감소). 사이드카(istio-proxy) CPU 합계 약 1.56코어(file 0.59, user 0.25~0.47)로
  앱 CPU의 약 46%, 워커 2대(8코어)의 약 20%이고, 메모리는 파드당 약 40~52MiB입니다. 노드 CPU는 w1 86% · w2 76%입니다
- 서버 쪽 p95는 ③에서 user 33ms · file 345ms입니다. file은 요청을 받을 때와 user를 부를 때 사이드카를 두 번 더 지나서 가장 영향을 받습니다
- ① · ②는 user 새 파드가 file 노드(w1)에 2개 몰려(w1 93~96%, w2 43~55%) 느렸습니다. 원인은 k6 Job의 서비스 파드 피하기 규칙을 스케줄러가
  거꾸로도 적용해, user에게 w1(file)과 w2(k6)가 똑같이 피할 노드가 된 것입니다. 그래서 k6는 w2 고정만 두고 이 규칙을 뺐습니다.
  2차-2도 이 규칙의 영향을 받았을 수 있습니다
- 조건마다 1회 측정입니다. ①~③처럼 배치만 달라도 p95가 256~383ms로 흔들렸으니 숫자는 대략값으로 봅니다
- 사이드카만 붙인 상태의 비용입니다. 접근 정책(허용 목록)이나 mTLS 강제를 넣으면 조금 더 늘 수 있습니다
- 자세한 기록과 그래프는 #146 · #204 · #214 댓글에 있습니다

### 최적화 보고서

P4 기본 (3)의 결과물입니다. 병목마다 아래 세 칸으로 적습니다.

| 문제 (무엇이 먼저 한계에 닿았나) | 조치 (무엇을 바꿨나, PR) | 효과 (전후 p95 · 처리량) |
|---|---|---|
| user 파드 1개가 약 2.1코어에서 막힘(1차 p95 114ms, 약 1,980/초에서 평평) | user HPA 켬: 파드 1~3개, CPU 70% (#205) | 나빠짐: p95 227ms, 약 1,730/초(파드가 늘어나는 동안 포함). 새 파드 2개가 file과 같은 w1에 몰려 w1 CPU 100% |
| CPU requests가 100m로 실사용(파드 1개일 때 약 2.1코어, 3개로 나누면 파드당 약 1코어)보다 작아, 스케줄러가 새 파드를 한 노드에 몰아 넣음 | user · file CPU requests 1000m, user 파드를 노드에 나눠 띄움(`topologySpreadConstraints`) (#207). HPA 목표 70%라 user는 파드당 0.7코어부터 늘기 시작(파드 1개가 막히는 2.1코어보다 낮음). 나눠 띄우기는 user끼리만 세므로, 2차-2에서 user 2개가 file과 다른 노드에 뜬 것은 배치 결과(Istio 후 ① · ②에서는 겹침). 그래서 dev user가 file 노드를 되도록 피하게 함(#214) | 이 변경만(2차-1 → 2차-2): p95 227 → 94ms, 약 1,730 → 2,100/초. HPA와 합친 효과(1차 → 2차-2): p95 114 → 94ms(약 18% 감소), 약 1,980 → 2,100/초(약 6% 증가). 파드가 다 뜬 뒤 file p95 152 → 61ms |
| (잠정) 워커 CPU 총량(2차-2에서 두 노드 모두 약 95%, w2에는 k6 약 0.7코어 포함). Istio 사이드카가 약 1.56코어(워커의 약 20%)를 더 씀(Istio 후 ③ w1 86% · w2 76%) | 조치 없음(측정만). 사이드카 requests를 실사용(user 약 300m, file 약 600m)에 맞추면 user 파드 하나가 1,300m, file이 1,600m가 되어 w2 예약이 4,000m를 넘음 → prod(워커 2대)에 Istio를 넣으려면 워커 여유가 먼저 필요. 다음 후보: file 2개(지금 배치에서는 w2에 자리 없음), file의 소속 확인 캐시(권한 회수 5초 안에서), 노드 추가. 팀에서 정함 | Istio 전후(2차-2 → ③, file 노드에 user 1개는 같고 k6 이웃은 다름): p95 94 → 256ms, 약 2,100 → 1,970/초 |


### 레플리카 간 요청 분산 (dev, #268)

P4 기본 (2) "서비스 디스커버리 · 레플리카 간 분산"의 결과입니다. 파드가 여러 개일 때 요청이 한 파드에 몰리지 않는지 봅니다.

누가 요청을 나누나:

- 외부 요청(브라우저 · k6 → user): Envoy Gateway가 Service 뒤의 파드 주소 목록을 받아 파드로 직접 나눕니다
- 내부 호출(file → user 소속 확인): file은 Service 이름(`user-service`)으로 부릅니다. dev는 file 옆의 Istio 사이드카가, Istio가 없는 prod는 쿠버네티스 Service(kube-proxy)가 파드를 고릅니다
- WebSocket(chat)은 처음 연결한 파드에 계속 붙습니다. 다른 파드 사용자에게는 Redis로 전달합니다(#240)

방법: 6장의 읽기 API 부하를 100명 · 쉬는 시간 0.2초로 8분 돌리고, user HPA가 파드를 1 → 3개로 늘리는 동안 Prometheus에서
user 파드별 초당 요청 수를 외부 요청과 내부 호출(`/internal/…`)로 나눠 봤습니다. 스크립트는
[deploy/loadtest/distribution/run.sh](../deploy/loadtest/distribution/run.sh)입니다. cp에서 한 번 실행하면 결과를 `/tmp/k6-distribution/out`에 남기고 Job을 지웁니다.

![user-service 파드별 요청 수](images/s5-2026-11-30/replica-distribution.png)

| 시점 (11/30 UTC) | user 파드 | 외부 요청 비율 | 내부 호출 비율 |
|---|---|---|---|
| 01:33:05 ~ 01:34:05 | 2개: zj6rl(w2) · x747q(w1) | 55 : 45 | 53 : 47 |
| 01:35:55 | 3개: zj6rl(w2) · x747q(w1) · kmdhn(w2) | 33 : 34 : 33 | 33 : 34 : 33 |
| 01:36:25 (마무리 구간 섞임) | 3개 | 34 : 34 : 32 | 34 : 34 : 32 |

- 파드 3개가 다 뜬 뒤에는 외부 요청과 내부 호출 모두 거의 같게(33~34%) 나뉘었습니다
- 파드 2개일 때는 원래 파드가 조금 더 받았습니다(55 : 45). 새 파드 x747q는 막 떠서 JVM이 덜 데워졌고, 바쁜 file과 같은 w1에 있었습니다.
  Gateway와 사이드카가 진행 중인 요청이 적은 파드를 고르는 방식이면 느린 파드가 덜 받으므로 그 영향으로 봅니다(추정, 따로 확인하지 않음)
- 전체 처리량은 파드 수와 관계없이 초당 약 830건(user 기준)으로 비슷했습니다. 100명이 응답을 받아야 다음 요청을 보내는 방식이라 총량은 k6가 정합니다
- k6 요약: load 구간 p95 38.66ms, 에러 0건(362,610건 중). Prometheus 5분 합계(약 23만 건)는 k6의 user 요청 수(load 구간의 3분의 2, 약 24만 건)보다 약 4% 적어 거의 맞습니다(Prometheus는 30초마다 모아 어림합니다)

한계: 파드 3개가 함께 받은 시간이 약 1분뿐입니다(HPA가 부하 6분째에 셋째 파드를 띄움). 1회 측정이고, 스크립트가 함께 뽑는
"마지막 2분 · 5분 합계"는 셋째 파드가 늦게 떠 비율이 기울어 보이니 위처럼 파드가 다 뜬 뒤의 초당 비율로 봅니다.

### user 지연 시 file · chat 측정 (dev, 심화 S1, #322)

user-service가 느려질 때 file · chat이 같이 느려지거나 실패하는지 봅니다. 제한 시간 · 재시도 · 차단기(#322)를 넣기 전과 후에
같은 조건으로 재서 비교합니다.

방법: Istio 장애 주입으로 **file · chat이 user를 부를 때만** 2초 늦춥니다. 브라우저 · k6 → user(`/api/users/me`)는 늦추지 않아
대조군이 됩니다. 앱 코드는 건드리지 않습니다. dev Istio 기본 재시도(`reset-before-request` 2회)는 지연된 요청을 다시 보내지 않아
결과에 섞이지 않습니다.

| 부르는 API | 안에서 부르는 것 | 지금 제한 시간 | 2초 지연 시 예상 |
|---|---|---|---|
| `GET /api/files` | file → user 소속 확인 | 1초 | 약 1초 뒤 503 |
| `GET /api/chat/channels` | chat → user 소속 확인 | 3초 | 약 2초 늦게 성공 |
| `GET /api/users/me` | (user 직접, 대조군) | - | 변화 없음 |

파일: [deploy/loadtest/resilience/](../deploy/loadtest/resilience/) (`resilience.js` k6 스크립트, `run.sh` 실행, `fault-user-delay.yaml` 장애 주입).
k6는 부하 발생기 VM(t3-loadgen)에서, 장애 주입은 dev cp에서 합니다. 워밍업 30초 + 측정 3분, 10명 · 쉬는 시간 1초.

```bash
# 부하 발생기 VM, 저장소 루트. 비밀번호는 입력만 하고 파일에 쓰지 않는다
read -rp "Keycloak username: " K6_USERNAME; read -rsp "Keycloak password: " K6_PASSWORD; echo
export K6_USERNAME K6_PASSWORD

# 1. 지연 없이
LABEL=before bash deploy/loadtest/resilience/run.sh

# 2. dev cp: 장애 주입 (팀 채널에 시간대를 먼저 알린다)
kubectl apply -f deploy/loadtest/resilience/fault-user-delay.yaml

# 3. 부하 발생기 VM: 지연 2초 상태로
LABEL=delay-2s bash deploy/loadtest/resilience/run.sh

# 4. dev cp: 끝나면 바로 지운다
kubectl delete -f deploy/loadtest/resilience/fault-user-delay.yaml
kubectl get virtualservice -n ideaconnection-dev   # 남은 것이 없어야 한다
```

결과는 `deploy/loadtest/resilience/out/<시각>-<LABEL>/result.txt`(대상별 요청 수 · 에러율 · p95 표)에 남습니다.
측정 구간 시각(KST)은 k6 첫 줄에 찍히니 Grafana 5xx · 지연 패널과 같은 시간대로 맞춰 봅니다.

### 장애 주입 MTTD · MTTR (dev, 심화 S3, RS-06 · OB-05)

2026-12-23 dev에서 user 2초 지연(시험 1)과 user 파드 삭제(시험 2 "전")를 넣고 경보와 복구 시각을 쟀습니다(#389).
12/24에는 user 파드를 2개로 늘린 삭제(시험 2 "후")와 Redis 중지(시험 3 "전")를 쟀습니다.
에러율과 p95는 [안정성 기준 6절](advanced/resilience.md#rs-06-장애-주입-결과-dev), 절차는 [시험 계획](advanced/fault-injection-plan.md)에 있습니다.

MTTD는 장애 시작부터 Discord에 **첫 경보**가 온 때까지, MTTR은 장애 시작부터 file · chat이 모두 200으로 안정된 때까지입니다.
Discord 시각은 메시지 링크의 메시지 ID에서 밀리초까지 계산했습니다. 시험 2 "전"의 장애 시작은 파드를 지울 때 터미널에 찍힌 시각(11:07:55)입니다. 복구는 약 0.5초마다 호출해 확인했습니다.

| 시험 | 공식 MTTD | 첫 경보 | critical | 판정 (5분 이하) |
|---|---|---|---|---|
| 1. user 2초 지연 | **3분 20초** | warning 09:44:34.5 | 09:45:04.5 (3분 50초) | 통과 |
| 2 "전". user 파드 삭제 | **약 1분 9초** | warning 11:09:04.5 | 울리지 않음 | 통과 |

| 시험 · 회차 | 장애 시작 | 복구 시작 | 모두 정상 | MTTR | critical (Prometheus) |
|---|---|---|---|---:|---|
| 1 · 1회 (공식 MTTD) | 09:41:15 | 09:43:56 | 09:44:04 | 2분 49초 | 09:45:00 |
| 1 · 2회 | 09:46:24 | 09:53:21 | 09:53:29 | 7분 5초 | 09:47:30 (참고) |
| 1 · 3회 | 09:59:11 | 10:06:31 | 10:06:35 | 7분 24초 | 10:00:30 (참고) |
| 1 · 4회 | 10:09:05 | 10:16:23 | 10:16:31 | 7분 26초 | 3회차부터 계속 울림 |
| 2 · 1회 | 10:34:14 | 자동 | 10:34:40 | 26초 | 10:35:30 (참고) |
| 2 · 2회 (공식 MTTD) | 11:07:55 | 자동 | 11:08:19 | 24초 | 울리지 않음 |
| 2 · 3회 | 11:33:56 | 자동 | 11:34:22 | 26초 | 11:35:00 (참고) |

- **MTTR은 모두 15분 이하로 통과입니다.** 시험 1의 2 ~ 4회가 7분대인 것은 부하 측정이 끝날 때까지 일부러 지연을 유지해서입니다. 지운 뒤에는 모두 10초 안에 돌아왔습니다.
- **앞 시험의 에러가 섞이면 경보가 더 빨리 울립니다.** 소진 속도 경보는 최근 30분을 함께 봅니다. 그래서 앞 에러가 30분 창에 없는 회차만 공식 MTTD로 쓰고 나머지는 참고로 둡니다. 다시 시험할 때는 앞 장애가 끝나고 30분을 비웁니다.
- **시험 1의 critical은 지연을 지운 뒤에 울렸습니다.** 지연이 2분 41초로 짧았고, 지우기 약 30초 전까지는 부하가 배경 2명뿐이었습니다. 부하가 다르면 MTTD도 달라집니다.
- **시험 2에서 critical과 `IdeaConnectionServiceDown`이 울리지 않은 것은 정상입니다.** 새 파드가 1분 안에 떴고, warning이 울릴 때 30분 에러율은 file 3.494% · chat 3.679%로 critical 기준 7.2%보다 낮았습니다.
- **시험 2의 warning은 조건이 완전히 깨끗하지 않습니다.** 30분 창은 비웠지만 6시간 창에는 시험 1의 에러가 남아 있어, 평소에도 똑같이 울린다고 할 수는 없습니다.
- **user 자신의 경보는 두 시험 모두 없었습니다.** 시험 2에서 `/api/users/me`도 실패했지만, 파드가 없는 동안의 503은 gateway가 돌려줘 앱 지표에 남지 않습니다([소진 속도 경보](#소진-속도-경보-s2-298)의 "남는 한계"). file · chat의 경보로 user 장애를 알게 됩니다.
- **에러 예산:** 12/23 09:41 ~ 11:34의 5xx는 일부러 낸 것이라 dev SLO 결과를 볼 때 따로 표시합니다.

**12/24 시험 3 "전". Redis 중지**

시각은 DB VM의 docker 기록과 Discord 메시지 시각이라 초까지 정확합니다. 경보는 `IdeaConnectionDatabaseDown`입니다.

| 회차 | Redis 멈춤 | 경보 도착 | MTTD | Redis 켬 | 경보 해제 | 새 메시지 확인 |
|---|---|---|---:|---|---|---|
| 1 | 10:52:04.8 | 10:53:49.3 | 1분 44초 | 10:53:53.9 | 10:54:50.1 | 10:58 |
| 2 | 11:01:45.6 | 11:03:19.3 | 1분 34초 | 11:03:44.0 | 11:04:19.2 | 11:04 |
| 3 | 11:06:57.4 | 11:08:49.2 | 1분 52초 | 11:08:39.7 | 11:09:49.3 | 11:10 |

- **MTTD는 평균 1분 43초로 통과입니다(5분 이하).** 경보 조건 1분에 수집 간격 30초가 더해진 값입니다.
- **MTTR은 길게 잡아도 7분 안이라 통과입니다(15분 이하).** 새 메시지 확인 시각은 화면에 분까지만 나오고 Redis를 켠 뒤 바로 보내지 않아, 정확한 복구 시간이 아니라 상한입니다.
- **짧게 멈추면 경보가 복구 뒤에 올 수 있습니다.** 3회차는 Redis를 켠 지 약 10초 뒤에 경보가 왔습니다.
- **에러율 경보는 3회 모두 울리지 않았습니다.** Redis가 멈춰도 5xx가 늘지 않으므로 `IdeaConnectionDatabaseDown`이 있어야 알 수 있습니다.

12/24 시험 2 "후"는 에러가 0건이고 3회 모두 경보가 울리지 않아 잴 MTTD가 없습니다.

### 기준 성능 측정 (dev, 심화 S1, SC-01)

2026-12-10 서비스 노드와 분리된 부하 발생기 VM(t3-loadgen)에서
기존 k6 읽기 API 시나리오를 사용하여 기준 성능을 측정했습니다(#303, #309).

10 · 30 · 50 VU 사전 측정을 거쳐 공식 기준 부하를 50 VU로 선정했습니다.
워밍업 2분 · 본 측정 5분 · 부하 감소 1분, 쉬는 시간 1초,
회차 간 대기 3분으로 동일한 조건에서 3회 반복 측정했습니다.

| 지표 | 공식 측정 결과 |
|---|---:|
| 가상 사용자 수 | 50 VU |
| 총 API 요청 수 | 132,279건 |
| 평균 처리량 | 146.98 RPS |
| 평균 응답 시간 | 6.45ms |
| 회차별 p95 평균 | 12.08ms |
| 회차별 p99 평균 | 15.34ms |
| API 에러율 | 0.00% |
| 반복 측정 | 3/3회 PASS |
| Prometheus 교차 검증 | 3/3회 PASS |
| 부하 발생기 최대 CPU | 4.2% |

- 측정 전후 배포 이미지와 HPA 설정이 일치했습니다.
- 측정 중 user · file 파드 수 변동과 HTTP 5xx 오류는 없었습니다.
- 50 VU는 이후 성능 비교를 위한 기준 부하이며 최대 처리 용량은 아닙니다.
- p95 · p99는 각 회차 백분위수의 산술평균입니다.
- SLO 목표값은 본 측정 결과를 참고하여 팀에서 별도 확정합니다(#289).

**SC-01 측정 결과: PASS (2026-12-10)**

상세 측정 조건 · 회차별 결과 · 교차 검증 · 재측정 방법은
[SC-01 기준 성능 측정 결과](advanced/sc01-baseline-results.md)를 참고합니다.


### VM 증설 이후 기준 성능 재측정 (dev, 심화 S2, SC-01)

2026-12-14 dev 클러스터 VM 증설 및 서비스 배포 환경 변경에 따라
기존 50 VU 조건으로 기준 성능을 3회 재측정했습니다.

부하 발생기 VM과 읽기 API 시나리오는 기존과 동일하게 유지했으며,
user-service HPA는 최소 1개 · 최대 2개, CPU 목표 사용률 70%로
설정했습니다(#361).

| 지표 | 기존 측정 (12/10) | 재측정 (12/14) |
|---|---:|---:|
| 가상 사용자 수 | 50 VU | 50 VU |
| 총 API 요청 수 | 132,279건 | 132,203건 |
| 평균 처리량 | 146.98 RPS | 146.89 RPS |
| 평균 응답 시간 | 6.45ms | 6.83ms |
| 회차별 p95 평균 | 12.08ms | 13.40ms |
| 회차별 p99 평균 | 15.34ms | 16.02ms |
| API 에러율 | 0.00% | 0.00% |
| 반복 측정 | 3/3회 PASS | 3/3회 PASS |
| Prometheus 교차 검증 | 3/3회 PASS | 3/3회 PASS |
| 부하 발생기 최대 CPU | 4.2% | 3.8% |

- k6와 Prometheus 요청 수의 상대 차이는 약 0.032%입니다.
- HTTP 5xx 오류 및 부하 관련 경보는 발생하지 않았습니다.
- user-service의 HPA CPU 최대 사용률은 45%이며, 파드 1개를 유지했습니다.
- VM 증설 이후에도 처리량과 에러율은 기존과 비슷한 수준을 유지했습니다.
- 서비스 이미지와 파드 배치도 변경되었으므로 응답 시간 차이를 VM 증설의 단독 효과로 해석하지 않습니다.
- 측정 종료 직후 배포 이미지 및 HPA 설정 재조회는 수행하지 않았습니다.
- 기존 12/10 결과는 S1 공식 기준값으로 보존하고, 12/14 결과는 변경된 dev 환경의 기준 성능으로 활용합니다.

**SC-01 기준 성능 재측정 결과: PASS (2026-12-14)**

상세 측정 환경 · 회차별 결과 · CPU 사용률 · 파드 배치 비교 및 측정 한계는
[SC-01 기준 성능 측정 결과 13장](advanced/sc01-baseline-results.md#13-vm-증설-이후-기준-성능-재측정-2026-12-14)을 참고합니다.

SC-02에서는 멤버십 캐시 적용 이후 재조정된 300 VU
부하 조건에서 HPA 자동 확장 및 축소를 3회 검증했습니다.

상세 결과는 [SC-02 HPA 자동 확장 검증 결과](advanced/sc02-hpa-test-results.md)를 참고합니다.

SC-03에서는 동일한 부하 조건으로 CPU 목표 사용률 70%와 60%를 비교합니다.

## 7. S5 prod 장애 검증 결과 (#241)

2026-11-26 운영 환경에서 수행한 #241 결과입니다. 근거는 [기획서](plan.md)와
[요구사항](requirements.md)의 가용성·US-07입니다. #173 권한 회수 측정과 구분합니다.
기선님과 작업 시간을 분리했으며, #253 추가 설치 전에 시험했습니다.

### 환경과 방법

- prod cp: `t4-prod-cp` (10.10.24.21), namespace: `ideaconnection-prod`.
- 워커: `t4-prod-w1` (10.10.24.22), `t4-prod-w2` (10.10.24.23).
- DB VM: `t3-prod-db` (10.10.24.20), `/opt/redis`의 Docker Compose 서비스 `redis`.
- web·user·file·chat은 각각 2개 중 Worker 1 파드 하나만 지정해 삭제했습니다.
  Keycloak·DB 파드는 시험 대상으로 삼지 않았습니다. replicas·HPA·Git 배포 설정은 변경하지 않았습니다.
- Redis 시험은 파드 시험 복구 확인 후 별도로 수행했습니다. MySQL·MongoDB는 중지하지 않았습니다.
- 두 시험 계정은 같은 채팅 채널을 사용했습니다. 서로 다른 chat 파드 연결 여부는 확인하지 않았습니다.
- 실제 실행 이미지 태그, 연속 HTTP 응답, 메시지 ID·seq 대조는 수집하지 않았습니다.
  비밀번호·토큰·Cookie·Secret 값은 기록하지 않습니다.

### A. 파드 하나 중단

| 서비스 | 삭제 시작 시각(KST) | 삭제한 파드 | 새 파드 | 새 파드 생성 후 Ready | 기능 관찰 |
|---|---|---|---|---|---|
| web | 09:39:08 | web-6688957c7b-2wqbh | web-6688957c7b-wlw2t | 약 7초 | 복구 후 접속 정상. 중단 중 새 요청 연속 성공 여부는 확인 제한 |
| user | 09:42:38 | user-service-79c69bf4d4-qhxkh | user-service-79c69bf4d4-ff2j9 | 약 10초 | 멤버 목록 정상 표시 |
| file | 09:44:03 | file-service-c956d5fb5-tkvpt | file-service-c956d5fb5-6fjbr | 약 11초 | 파일 기능 정상 동작 확인 |
| chat | 09:46:45 | chat-service-98c8c9b8d-2bthh | chat-service-98c8c9b8d-vrg7b | 약 6초 | 두 계정의 메시지 송수신 정상 확인 |

각 시험에서 Worker 2의 나머지 파드는 Running을 유지했습니다. 위 시간은 `kubectl get pods -w`의
새 파드 AGE를 기준으로 한 관찰값이며 서비스 중단 시간이나 정밀 측정값이 아닙니다.
web은 09:39:08 시험 전에 한 차례 삭제·복구했으나, 중단 중 확인을 놓쳐 복구 후 접속만 확인했습니다.

삭제한 기존 user·file·chat 파드는 종료 과정에서 `Error`로 표시됐습니다. 정확한 종료 원인은
추가 분석하지 않았습니다. 새 파드의 Ready와 최종 Deployment 상태를 별도로 확인했습니다.
연속 요청의 실패 건수와 WebSocket 종료·재연결 시각은 측정하지 않아 무중단·오류 0건을 선언하지 않습니다.

09:52:51에 서비스 4종 모두 2/2, Keycloak 1/1로 파드 시험 복구를 확인했습니다.

![prod 파드 중단 시험 가용 파드 수](images/s5-2026-11-26/prod-pod-availability.png)

쿼리: `kube_deployment_status_replicas_available{namespace="ideaconnection-prod"}`.
file은 약 09:44에 가용 파드 수 `2 → 1 → 2`가 관측됐습니다. 다른 서비스는 감소가 잡히지 않았습니다.
짧은 변화가 수집·표시 간격 사이에 지나갔을 가능성이 있으나 이 그래프만으로 원인을 확정하지 않습니다.
Keycloak은 시험하지 않았고 1을 유지했습니다.

### B. Redis 중지·복구

| 단계 | 시각(KST) 또는 결과 |
|---|---|
| 중지 명령 실행 직전 `date -Is` | 09:57:33 |
| `docker compose start redis` 직후 확인 시각 | 09:58:42 |
| 명령 기록 기준 시험 구간 | 약 69초. Redis가 실제 연결 가능한 상태로 돌아온 정확한 시각은 미측정 |
| 중지 중 메시지 | 발신자 화면에만 표시되고 상대방 실시간 수신 안 됨 |
| 재시작 후 신규 메시지 | 새로고침 없이 상대방에게 자동 도착 |
| 중지 중 메시지 자동 보충 | Redis 복구 후에도 상대방 화면에 자동 표시되지 않음 |
| 상대방 화면 새로고침 | 중지 중 메시지가 조회됨 |
| 최종 상태 | Redis healthy, 서비스 4종 2/2, Keycloak 1/1 |

Redis 중지·재시작에는 `/opt/redis`에서 `docker compose stop redis`와
`docker compose start redis`를 사용했습니다. Compose 전체 down, 볼륨 삭제, 인증 변경은 하지 않았습니다.

![prod Redis 중단 복구 상태](images/s5-2026-11-26/prod-redis-up.png)

쿼리: `redis_up{job="db-vm-redis"}`. Redis 연결 상태 `1 → 0 → 1`을 관측했습니다.
`up{job="db-vm-redis"}`는 exporter 수집 여부이므로 Redis 자체 상태와 구분합니다.
그래프의 선 연결은 이산적으로 수집한 값을 표시한 것이며 정확한 장애 길이를 뜻하지 않습니다.

### 성공 기준 판정

- 파드 하나 중단: 남은 파드의 실행 유지와 기능 동작을 관찰했습니다. web은 복구 후 접속을 확인했으며, 무중단·오류 0건은 측정하지 않았습니다.
- Redis 중지: S5의 **메시지 보존은 확인 통과**입니다. 중단 중 보낸 시험 메시지가 상대방의 새로고침 후 조회됐습니다.
- US-07 자동 보충: Redis 복구 시 브라우저 WebSocket 재연결이 발생하지 않아 이번 자동 보충 판정 대상에는 해당하지 않습니다. 새로고침 후 조회를 확인했으며, 순서·누락·중복 전수 대조는 수행하지 않았습니다.

### 최종 상태와 한계

10:01:54 최종 확인에서 Redis는 healthy, web·user·file·chat은 모두 READY·AVAILABLE 2개,
Keycloak은 1개였습니다. 새 장애 주입 없이 정상 상태를 확인하고 종료했습니다.

Redis 복구 후 신규 메시지 전달은 재개됐으며, 중단 중 메시지는 상대방의 새로고침 후 조회됐습니다.
이는 저장·재조회 경로의 동작을 확인한 결과입니다. MongoDB 직접 조회, ID·seq 기준 전체 메시지의
순서·누락·중복 대조, 인증 PONG 및 Publisher·Subscriber 복구 로그 수집은 수행하지 않았습니다.
Redis 내부 재연결과 브라우저 WebSocket 재연결을 동일한 사건으로 판단하지 않습니다.

US-07의 수용 기준은 재연결 후 놓친 메시지가 순서대로 누락 없이 표시되는 것입니다.
이번에는 수동 새로고침으로 조회를 확인했으며, 자동 증분 복구와 파드 간 전달까지 통과했다고
판정하지 않습니다. 자동 보충 기대 동작과 추가 검증 여부는 chat 담당과 #241에서 확인합니다.

### 재시험 시 주의

시험 환경과 시간을 먼저 공유하고 다른 측정·배포와 분리합니다. 파드는 현재 이름을 조회해
하나만 지정하며 전체 selector 삭제·강제 삭제·노드 drain은 사용하지 않습니다.
Redis 중지 전 같은 서버의 복구 명령을 준비하고, 예상 밖 영향이 있으면 즉시 재시작합니다.
실시간 발표 장애 주입은 팀과 별도 결정하며 확인한 결과와 한계만 설명합니다.

## 8. SLI · SLO (심화 S1, #282)

> SLI는 "무엇을 잴지", SLO는 "얼마면 정상인지"입니다. 목표값은 심화 S1 기준 성능 측정(SC-01, #328)과
> 아침 첫 요청 시험(#314)을 보고 **12/11 확정**했습니다(#289). S2 경보 정책과 S3 SLO 검증은 이 표를 기준으로 합니다.

### 현황 (2026-12-07, prod)

| 항목 | 상태 |
|---|---|
| 직접 만든 경보 | `IdeaConnectionHighErrorRate` 1개 (Discord 연결) |
| 차트 기본 경보 | 약 30개 묶음. `KubePodCrashLooping` 등이 있지만 Discord로 가지 않음 (`ideaconnection-discord.yaml`의 alertname 조건이 `=`) |
| 저장된 대시보드 | 차트 기본 대시보드만 있음. 앱 · DB VM 대시보드 없음 → #283 (12/8 dev · prod 반영) |
| 지표 보관 | `retention: 3d` (prod Prometheus) → 12/9 `7d`로 늘림 (#298) |

### SLI · SLO (12/11 확정, #289)

에러 예산 기간은 7일입니다(아래 "정할 것").

| 대상 | SLI (무엇을 잴지) | SLO | 근거 |
|---|---|---|---|
| user · file · chat | 가용성: 5xx가 아닌 요청 비율 | 99.5% 이상 | 50 VU 3회 반복 오류 0%(#328), 부하 200명에서 에러율 최대 0.0013% |
| user · file · chat | 지연: 응답 시간 p95 (서비스별) | 500ms 이하 | 성공 기준, 50 VU 기준 p95 12.08ms(#328) |
| chat | 다른 파드 사용자 메시지 전달 시간 | 1초 이하 | 성공 기준, 측정 p95 3ms |
| user · file · chat | 권한 회수: 탈퇴 후 첫 403까지 | 5초 이하 | 성공 기준, 측정 최대 43ms |
| DB VM | MySQL · MongoDB · Redis 연결 상태 | 99.5% 이상 | exporter 4개 수집 중 |

### 계산식 (Prometheus)

가용성과 지연은 [1장](#1-공통-지표-모든-서비스--골든-시그널-지연--트래픽--에러--포화)과 같은 지표를 씁니다.
SLI는 **사용자 요청만** 셉니다. `/health` · `/metrics`(점검 · 수집)와 `/internal`(서비스끼리의 호출)을 빼고,
분자 · 분모 · 느린 요청 · "1시간 50건" 요청 수에 **똑같은 조건**(`uri!~"/health/.*|/metrics|/internal/.*"`)을 씁니다.
하나라도 다르면 비율이 틀어집니다. `/internal`의 5xx는 `IdeaConnectionInternalErrors` 건수 경보로 따로 봅니다(12/14, #298).

```promql
# 가용성: 5xx가 아닌 요청 비율 (서비스별, 최근 1일)
# 5xx가 한 번도 없으면 5xx 시계열이 아예 생기지 않아 결과가 "No data"가 된다.
# 그래서 5xx 쪽이 비면 같은 서비스의 전체 요청 × 0(= 에러 0건)으로 채운다(`or`)
1 - (
  (
    sum by (job)(rate(http_server_requests_seconds_count{namespace="ideaconnection-prod", status=~"5..", uri!~"/health/.*|/metrics|/internal/.*"}[1d]))
    or
    sum by (job)(rate(http_server_requests_seconds_count{namespace="ideaconnection-prod", uri!~"/health/.*|/metrics|/internal/.*"}[1d])) * 0
  )
  /
  sum by (job)(rate(http_server_requests_seconds_count{namespace="ideaconnection-prod", uri!~"/health/.*|/metrics|/internal/.*"}[1d]))
)

# 지연: p95 (서비스별, 최근 5분)
histogram_quantile(0.95, sum by (job, le)(rate(http_server_requests_seconds_bucket{namespace="ideaconnection-prod", uri!~"/health/.*|/metrics|/internal/.*"}[5m])))

# DB 연결 상태 — 지금 값 (1 = 정상, 0 = 연결 실패). 대시보드 · 경보용
mysql_up{job="db-vm-mysql"}
mongodb_up{job="db-vm-mongodb"}
redis_up{job="db-vm-redis"}

# DB 연결 상태 — 기간 비율 (최근 1일 중 연결된 비율). SLO 99.5% 판정용
avg_over_time(mysql_up{job="db-vm-mysql"}[1d])
avg_over_time(mongodb_up{job="db-vm-mongodb"}[1d])
avg_over_time(redis_up{job="db-vm-redis"}[1d])
```

- chat 전달 시간과 권한 회수는 Prometheus 지표가 없어 측정 스크립트(6장 · 2장)로 잽니다.
- **아침 첫 요청 지연도 SLO에 넣습니다.** 사용자가 실제로 겪기 때문입니다. 첫 요청은 부팅 2시간 뒤 약 0.4초,
  부팅 직후 약 1.1초이고 그다음은 0.1초 안팎입니다(#314). prod는 요청이 적어(7일 file 약 350건) 이 몇 건이 p95를
  끌어올립니다. 12/11 기준 지난 7일 prod p95는 user 0.34초 · chat 0.45초 · file 0.45~0.54초(0.5초 경계가 없어 정확히
  판단 못 함, 넘었을 가능성 큼)입니다. 그래서 **#314 대응이 SLO 유지 조건**입니다. 대응 전까지 file은 위험 구간으로 봅니다.
- 요청이 몇 건뿐이면 파드가 새로 뜬 직후의 첫 요청을 `rate()` · `increase()`가 놓치기도 합니다(시계열이 처음 생길 때의 값은
  늘어난 양으로 세지 않음). 이때는 누적 값(`_count` · `_sum`)으로 확인합니다(#314 12/11).

### 기록 규칙 (S2, #298)

소진 속도 경보와 에러 예산 패널은 아래 미리 계산한 값을 씁니다(`deploy/manifests/monitoring/dev/ideaconnection-slo.yaml`, dev 먼저).

| 이름 | 뜻 |
|---|---|
| `namespace_job:idcn_requests:rate5m` · `30m` · `1h` · `6h` | 사용자 요청 수(초당) |
| `namespace_job:idcn_error_ratio:rate…` | 그중 5xx 비율. 5xx가 없으면 0 |
| `namespace_job:idcn_slow_ratio:rate…` | 그중 500ms를 넘은 비율 |
| `namespace_job:idcn_requests:increase1h` | 최근 1시간 요청 수(경보의 50건 조건) |

- **사용자 요청만 셉니다.** `/health` · `/metrics`와 함께 `/internal`(서비스끼리의 호출)도 뺍니다. dev 7일 기준
  notification은 경보 웹훅 503(#339)이 요청의 약 16%, user는 소속 확인이 약 32%라 넣으면 사용자가 겪는 품질과
  달라집니다. 소속 확인처럼 사용자 요청 중에 부르는 내부 호출은 실패하면 호출한 쪽 사용자 요청에 5xx로 잡히지만,
  예약 알림 · 경보 웹훅 · 메일 수신자 조회 · LiveKit 웹훅 같은 뒤쪽 호출은 잡히지 않아 `/internal` 5xx 건수 경보
  (`IdeaConnectionInternalErrors`, 10분 5건 이상)를 따로 둡니다(12/14, #298). 다만 LiveKit 웹훅은 받는 쪽 meeting에
  지표(`/metrics`)가 생긴 뒤부터 잡히고(#327), 메일 수신자 조회는 메일 한 통에 최대 3번만 시도해 5xx가 3건까지라
  한 통 실패는 놓칠 수 있습니다.
- 5xx 시계열은 첫 오류 때 생겨서 그 첫 값은 `increase()`가 세지 못합니다. 짧게 몰렸다 끝난 오류는 건수 경보가 놓칠 수 있고,
  요청이 적은 prod에서는 오류가 1건 있어도 7일 가용성 예산이 100%로 보일 수 있습니다.
- 0.5초 구간은 dev Spring에 12/14부터 있어서, 느린 요청 비율은 그 전 구간을 포함하는 동안(최대 6시간) 실제보다 높게 나옵니다.
- 7일 응답 예산은 분모도 0.5초 구간이 있는 요청만 셉니다. 분모를 전체 요청으로 세면 12/14 전 요청이 모두 "느림"으로 잡혀
  dev file · user가 −1,200%대로 나왔습니다(12/14). 그래서 0.5초 구간이 생긴 뒤 7일 동안은 7일보다 짧은 구간입니다(dev는 12/14 → 12/21).
  prod는 0.5초 구간이 있는 이미지를 올린 날부터 셉니다. 0.5초 구간이 없는 이미지의 서비스(12/15 기준 prod user · file `738af54`)는
  응답 예산 패널에 나오지 않습니다.
- 서비스 대시보드(`IdeaConnection 서비스`) 맨 아래에 **남은 에러 예산(7일, 가용성 · 응답 500ms)**과 **소진 속도(1시간 · 6시간)**
  패널을 둡니다. 응답 SLO p95 500ms는 "500ms 넘는 요청 5%까지"로 바꿔 셉니다. 7일 예산은 원래 지표로 계산해 dev · prod 모두
  보이고(응답 예산은 0.5초 구간이 있는 서비스만), 소진 속도는 기록 규칙을 써서 지금은 dev만 보입니다. 요청이 없으면 0%가 아니라 "요청 없음"으로 보입니다.
- dev 예산은 일부러 넣는 장애 시험(#322) · 부하 테스트 때문에 자주 0% 아래로 내려갑니다(12/14 기준 file −400%, chat −4,710%).
  dev 패널은 경보가 제대로 도는지 보는 용도이고, 실제 서비스 품질은 prod 패널로 봅니다.

### 소진 속도 경보 (S2, #298)

가용성 예산(7일, 5xx 0.5%)을 쓰는 빠르기로 경보를 겁니다(OB-03). 규칙은 `deploy/manifests/monitoring/{dev,prod}/ideaconnection-error-rate.yaml`입니다. dev에서 먼저 쓰고, 장애 주입 시험(#389) 뒤 prod에도 같은 규칙을 넣었습니다(#391).

| 경보 | 조건 | 등급 | 완전 장애 때 탐지 |
|---|---|---|---|
| `IdeaConnectionErrorBudgetBurnCritical` | 5분 · 30분 창 모두 14.4배(5xx 7.2%) 초과, 1시간 50건 이상 | critical | 약 3~3.5분 |
| `IdeaConnectionErrorBudgetBurnWarning` | 30분 · 6시간 창 모두 6배(5xx 3%) 초과, 1시간 50건 이상 | warning | 일부 실패용 |
| `IdeaConnectionErrorsLowTraffic` | 1시간 50건 미만일 때 10분 동안 5xx 5건 이상 | warning | 요청 적을 때 보충 |
| `IdeaConnectionServiceDown` | 앱 Deployment(replicas > 0)의 준비된 파드가 1분 넘게 0개 | critical | 약 2분 |
| `IdeaConnectionLatencyBudgetBurnFast` | 500ms 넘는 비율이 5분 · 30분 창 모두 6배(30%) 초과, 1시간 50건 이상 | warning | 전부 느려지면 약 9분, 절반이면 약 18분 |
| `IdeaConnectionLatencyBudgetBurnSlow` | 500ms 넘는 비율이 30분 · 6시간 창 모두 3배(15%) 초과, 1시간 50건 이상 | warning | 조금씩 오래 느린 경우용 |

- **critical 긴 창을 30분으로 줄였습니다.** SRE 책의 1시간 창은 30일 예산 기준입니다. 우리는 7일 예산이고 MTTD 5분(OB-05)이 목표라,
  1시간 창으로는 완전 장애 때 7.2%에 닿는 데만 약 4.3분이 걸려 수집 · 평가 · `for`를 더하면 약 6분입니다. 30분 창은 약 2.2분이고,
  `for` 없이 수집 30초 · 평가 30초 · Discord 대기 10초를 더해 약 3~3.5분입니다. 울릴 때 7일 예산의 약 4%를 쓴 상태라 지나치지 않습니다.
  1~2분 순간 튐은 30분 창에서 7.2%가 안 돼 울리지 않고, 3분쯤 이어지는 완전 장애부터 울립니다(12/15, #298).
- **파드가 모두 내려가면** 앱이 5xx를 남기지 못해 비율 경보가 울리지 않습니다. 그래서 준비된 파드 수로 따로 봅니다.
  앱 네임스페이스로 한정했고, 배포할 때마다 0개가 되는 방식(Recreate)인 livekit(dev) · keycloak(prod)은 같은 네임스페이스에 있어
  이름으로 뺐습니다. 12/15 dev 대상은 web · user · file · chat · board · calendar · notification · meeting · document입니다.
- **파드 1개를 지우는 장애 주입(RS-06)**: dev는 chat 말고는 파드가 1개라 지우면 잠깐 0개가 됩니다. 새 파드가 1분 안에 Ready가 되면
  경보가 울리지 않는 것이 정상이고, 장애 기록에는 "1분 안에 자동 복구"로 적습니다. 1분을 넘겨 0개면 `IdeaConnectionServiceDown`이
  울립니다. 12/23 시험에서는 15초 만에 Ready가 되어 울리지 않았고, file · chat의 warning이 먼저 왔습니다
  ([결과](#장애-주입-mttd--mttr-dev-심화-s3-rs-06--ob-05)).
- **남는 한계**: 파드가 내려간 동안 들어온 요청은 envoy-gateway가 503으로 돌려보내는데, 이 503은 앱 지표에 없어 에러 예산에 잡히지
  않습니다. 파드는 Ready인데 응답 없이 멈춰 gateway에서 시간 초과(504)가 나는 경우도 같아서, 소진 속도 경보도
  `IdeaConnectionServiceDown`도 울리지 않습니다. gateway 지표를 SLI에 보탤지는 S3에서 합성 감시(주기적으로 대신 요청해 보는 감시)와 함께 봅니다. 요청이 아주 적은 prod에서
  앱은 살아 있고 5xx만 몇 건 나면 건수 경보(5건)에도 못 미칠 수 있습니다.
- **응답 500ms 경보는 배수를 낮추고 warning만 둡니다(⑤).** 응답 예산은 5%라 소진 속도는 아무리 빨라도 20배(전부 느림)가 한계입니다.
  SRE 책의 14.4배는 예산이 1% 이하라 한계가 100배 이상일 때의 숫자라, 그대로 쓰면 72%가 되어 "전부 느려짐"만 잡고 절반 느려짐은
  `Slow`가 울리기까지 약 3.6시간 걸립니다(#373 리뷰). 그래서 6배(30%) · 3배(15%)로 낮췄습니다. 그래도 전부 느려졌을 때 약 9분이라
  MTTD 5분 대상이 될 수 없습니다. 다른 서비스를 부르는 쪽에 시간 초과가 걸려 있으면 느려질 때 5xx가 나서 가용성 critical이 먼저
  울립니다(RS-06 user 2초 지연 때 file의 1초 시간 초과로 5xx, #322). 사용자 요청이 그냥 느리기만 하면 5xx가 나지 않으니, 그런
  품질 저하는 warning으로 받습니다. 요청이 적을 때의 건수 경보는
  두지 않습니다(몇 건으로 비율이 크게 흔들림). prod는 #331대로 당분간 대시보드로 봅니다.
- 소진 속도 경보는 1시간 50건 조건이 있어 dev 시험 · ⑧ 리허설 때는 k6로 배경 요청을 같이 흘립니다.
- critical 두 개는 앱 채팅(US-19)에도 보냅니다. notification-service 자신의 경보는 보내지 않습니다(#339). 앱 채팅은 notification → chat
  순서로 전달되니 chat-service 자신의 다운도 Discord로만 받습니다.

### 지표가 없는 구간과 실제 장애 구분

| 상황 | Prometheus에 남는 것 | SLO 계산 |
|---|---|---|
| 계획된 종료 (수업 VM 야간 꺼짐) | Prometheus도 같이 꺼져 **기록 자체가 없음** | `rate()` · `avg_over_time()`이 빈 구간을 빼고 계산 → **장애로 세지 않음** |
| 실제 장애 (Prometheus는 살아 있음) | 5xx 응답, exporter의 `*_up = 0`, 대상의 `up = 0`이 **기록됨** | **장애로 셈** |
| Prometheus까지 멈춘 장애 | 계획된 종료처럼 기록이 비어 버림 | 자동으로는 구분 안 됨 → 런북 · 장애 기록에 시간을 남기고 따로 반영 |

- 12/8 10:29 dev cp 메모리 부족 때는 API 서버가 멈췄지만 Prometheus는 워커에서 돌고 있었습니다. 이때 수집이 이어졌는지는 S3 장애 탐지 훈련(OB-05)에서 확인합니다.
- 계획된 종료 · 장애 시간은 Grafana 주석(annotation)으로 대시보드에 표시하는 방안을 S2 경보 정책에서 정합니다.

### 정할 것

- **SLO 기간:** 30일 SLO는 디스크(Prometheus PVC 5Gi · 상한 4GB)에 담을 수 없어 **에러 예산 기간을 7일**로 정했습니다(12/8, #298).
  보관도 3일에서 7일로 늘렸습니다(12/9). 3일치가 약 392MB라 7일은 약 0.9GB입니다.
- **측정 시간:** 수업용 VM은 야간에 꺼져 그 시간에는 지표가 없습니다(12/7 19:00 ~ 12/8 09:04, `up{job="apiserver"}`와
  DB `*_up`이 같은 구간에서 빔). 꺼진 시간을 장애로 세지 않도록 SLO는 서버 가동 시간 기준으로 계산합니다.
  위 가용성 식은 `rate()`라 데이터가 없는 구간을 자동으로 뺍니다. 위 "지표가 없는 구간과 실제 장애 구분" 참고.
- **목표값 확정:** 12/11 확정(#289). MTTD 5분 이하 · MTTR 15분 이하도 함께 정했습니다(OB-05).
- **경보 연결:** 지연 · DB 연결 · 에러 버짓 경보는 S2 경보 정책에서 만듭니다(#298). 응답 시간은 "500ms를 넘은 요청 비율"을
  가용성과 같은 소진 속도 · 1시간 50건 조건으로 겁니다. 이를 위해 Spring 서비스 5개에 0.5초 구간
  (`le="0.5"`)을 더했습니다(#298). chat은 원래 0.5초 구간이 있습니다.
  prod는 요청이 1시간 10건 안팎이라 50건 조건으로는 당분간 울리지 않습니다. 그래서 prod는 대시보드와 5xx 건수 경보로 봅니다.
