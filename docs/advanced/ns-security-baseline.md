# 네트워크·보안 적용 전 측정 (2026-12-14)

대상은 dev·prod의 ideaconnection 앱 네임스페이스다. 13:25~13:35 및 14:42~14:44 KST에
기존 지표와 설정을 조회했다. 부하 발생, 정책 변경, 장애 주입 없이 측정했다.
#288 · #357~360의 비교 자료이며 #289의 목표치 확정이나 정책 적용 결과는 아니다.

## 메시 비용과 암호화 (#288, #357)

| dev 측정 대상 | CPU | 메모리 |
|---|---:|---:|
| 앱 사이드카 9개 합계, kubectl top 순간값 | 23m | 432Mi |
| istiod 순간값 | 2m | 146Mi |
| 앱 사이드카 합계, 직전 1시간 평균 | 19.08m | 440.12Mi |
| 앱 사이드카 합계, 직전 1시간 최대 | 20.82m | 453.83Mi |

Prometheus에서 아래 두 식 각각에 avg_over_time과 max_over_time을 적용했다.
먼저 합산하고 1분 간격으로 평가했다. istiod와 monitoring은 시계열 합계에서 제외했다.

~~~promql
(sum(rate(container_cpu_usage_seconds_total{namespace="ideaconnection-dev",container="istio-proxy"}[2m]))*1000)[1h:1m]
(sum(container_memory_working_set_bytes{namespace="ideaconnection-dev",container="istio-proxy"})/1048576)[1h:1m]
~~~

- dev 8종 9개 프록시의 pilot-agent request GET certs 결과에서 각 프록시의 가장 이른
  만료 시각은 12/15 09:04:36~11:42:02 KST였다. 조회 시 만료 0건. 자동 갱신은 미검증이다.
- dev에 PeerAuthentication이 없었다. Prometheus에서 Istio 요청 시계열이 없어 각 프록시의
  stats/prometheus에서 istio_requests_total을 reporter="destination"으로 한정해 합산했다.
  4,674건 모두 source_workload="unknown", connection_security_policy="none"이었다.
  프록시별 기동 이후 누적치로 수집 요청 등도 포함될 수 있다. 출발 서비스가 식별된 표본이
  없어 서비스 간 mTLS 비율과 실제 호출 관계는 판정할 수 없다.
- dev의 Envoy Gateway와 Prometheus에는 사이드카가 없고 Alertmanager에는 있다.
  STRICT 전환 전 사용자 요청과 지표 수집 경로를 검증해야 한다. prod에는 Istio가 없다.
- 기존 저부하 값으로 Ambient 도입을 결정하지 않는다. 동일 조건의 구성별 부하 비교와
  평문 거부·암호화 확인은 별도 시험이다.

## 서비스 계정과 컨테이너 (#358)

| 앱 네임스페이스 | dev | prod |
|---|---:|---:|
| ServiceAccount 수(default 포함) | 9 | 1 |
| 기본 Kubernetes API 토큰 경로가 마운트된 앱 컨테이너 | 4/12 | 9/9 |
| non-root·읽기 전용 루트·권한 상승 금지·RuntimeDefault 4개 모두 명시 | 10/12 | 8/9 |
| capabilities.drop에 ALL 명시 | 0/12 | 0/9 |

Pod의 일반 컨테이너 기준이며 initContainers에 있는 Istio 프록시는 제외했다.
Pod와 컨테이너의 securityContext를 함께 확인했다. dev 토큰 경로는 user·web과 카나리 시험용
2개에서 확인했다. 4개 설정을 모두 명시하지 않은 대상은 dev 카나리 시험용 2개와 prod Keycloak이다.
명시되지 않은 값만으로 실제 실행 권한을 단정하지 않는다.

### Calico 권한 판정

Calico v3.33.0의 두 환경에서 calico-tiered-policy-passthrough가 system:authenticated에
연결돼 있다. 서비스 계정 신원과 기본 그룹 3개를 지정해 dev default·board-service와 prod default를 확인했다.

| 확인 항목 | 세 계정 공통 결과 |
|---|---|
| kubectl auth can-i create, 앱 namespace의 networkpolicies.networking.k8s.io 및 secrets | no |
| 같은 조회, networkpolicies.crd.projectcalico.org | no |
| 같은 조회, networkpolicies.projectcalico.org | yes |
| kubectl auth can-i get tiers.projectcalico.org/default | no |
| default tier로 한정한 Calico NetworkPolicy·GlobalNetworkPolicy 실제 목록 조회 | 모두 Forbidden (user cannot get tier) |

Kubernetes의 1차 인가와 [Calico의 tier별 인가](https://docs.tigera.io/calico/latest/network-policy/policy-tiers/rbac-tiered-policies)를 구분한다.
위 yes만으로 정책 변경이 가능하다고 볼 수 없다. 실제 쓰기를 시도하지 않았으며 다른 tier까지 판정하지 않았다.

## 통신과 관측 (#359, #360, #351)

- dev·prod Calico 노드 각각 3/3 Ready, 앱 namespace의 Kubernetes NetworkPolicy 각각 0개.
  [서비스 관계도](api/README.md)와 [모니터링 통신 목록](../observability.md)을 정책 작성 기준으로 사용한다.
- 앱 대상 Prometheus up은 dev 7/9, prod 6/6이었다. 직전 1시간 동안 dev document·meeting의
  up 평균은 각각 0이며 두 대상 모두 HTTP 404였다. 정책 적용 전부터 발생한 수집 실패다.
- HTTPRoute 상태 조건은 dev 12/12, prod 6/6 모두 True였다. 두 Gateway Listener는 HTTP 80이다.
  운영 공개 주소의 TLS 연결은 호스트명과 인증서 체인 검증을 통과했다. TLS 1.3이며
  인증서 만료는 2027-02-18 07:21:43 UTC다. 외부 TLS 결과만으로 터널 내부 암호화는 판정할 수 없다.
- http_server_requests_seconds_count에서 /metrics, /health.*, /actuator.*를 제외한 6시간 증가량은
  dev file·user 각 약 10건(401, URI UNKNOWN)이었다. 각각 2분 평균 RPS의 최대는 0.11이었다
  (1분 간격). prod에서 반환된 user 401 시계열 증가량은 0이었다. 누락 시계열은 0으로 간주하지 않았다.
  정상 사용자 표본이 부족해 API별 한도와 403·429·5xx 비율은 확정하지 않는다.
