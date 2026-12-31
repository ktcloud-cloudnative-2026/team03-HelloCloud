# SC-05 서비스 메시 적용 전후 성능 비교 계획

- 담당자: 정호윤
- 작성일: 2026-12-31
- 측정 예정일: 2027-01-05
- 대상 환경: dev Kubernetes 클러스터
- 관련 요구사항: SC-05
- 관련 PR: #445
- 문서 상태: 시험 계획 초안

## 1. 측정 목적

Istio 서비스 메시 적용 전후의 API 응답 시간, 처리량,
오류율 및 리소스 사용량을 비교한다.

동일한 애플리케이션 이미지, 파드 수, 노드 배치 및 부하 조건을
유지하여 메시 적용에 따른 성능 및 자원 사용량의 변화를 분석한다.

측정 결과는 서비스 메시의 prod 도입 여부를 판단하기 위한
근거 자료로 활용한다.

## 2. 관련 문서

- [심화 프로젝트 요구사항](requirements.md)
- [서비스 메시 선정 ADR](../adr/0002-service-mesh.md)
- [SC-01 기준 성능 측정](sc01-baseline-results.md)
- [SC-02 HPA 자동 확장 검증](sc02-hpa-test-results.md)
- [SC-03 HPA 최적화 결과](sc03-hpa-optimization-results.md)
- [메시 비활성화 PR #445](https://github.com/ktcloud-cloudnative-2026/team03-HelloCloud/pull/445)

## 3. 측정 환경

| 항목 | 설정 |
|---|---|
| 대상 클러스터 | dev |
| 부하 발생기 | t3-loadgen |
| 부하 도구 | k6 |
| 관측 도구 | Prometheus, Grafana |
| 부하 발생기 관측 | node-exporter |
| 인증 방식 | Keycloak 테스트 계정 |
| 요청 경로 | dev Gateway |
| 측정 대상 | user-service, file-service |
| 비교 대상 | Istio 메시 ON / OFF |

기존 SC-01~03에서 검증한 부하 발생기 및 k6 시나리오를 재사용한다.

## 4. 비교군 및 반복 측정 조건

| 비교군 | 메시 상태 | 부하 | 반복 횟수 |
|---|---|---:|---:|
| ON-50 | ON | 50 VU | 3회 |
| ON-300 | ON | 300 VU | 3회 |
| OFF-50 | OFF | 50 VU | 3회 |
| OFF-300 | OFF | 300 VU | 3회 |

총 12회의 공식 측정을 수행한다.

메시 ON 조건의 측정을 완료한 후 PR #445를 머지하고,
배포 및 환경 안정화를 확인한 뒤 메시 OFF 조건을 측정한다.

## 5. 환경 통제

### 5.1 서비스 이미지 및 Replica

메시 ON/OFF 측정 사이에 애플리케이션 이미지 및
애플리케이션 리소스 설정을 변경하지 않는다.

| 서비스 | Replica 제안 |
|---|---:|
| user-service | 2개 고정 |
| file-service | 1개 |
| chat-service | 2개 |
| board-service | 1개 |
| calendar-service | 1개 |
| document-service | 1개 |
| notification-service | 1개 |
| meeting-service | 1개 |
| meeting-worker | 0개 |
| web | 1개 |

위 설정은 저장소의 dev 설정을 기준으로 작성한 제안이다.
실제 파드 수 및 HPA 고정 방식은 팀 협의 후 확정한다.

user-service의 HPA에 의해 측정 중 파드 수가 달라지지 않도록
팀 승인 후 동일한 Replica 조건을 유지한다.

### 5.2 노드 배치

- 메시 ON/OFF 전후 서비스별 파드의 노드 배치를 기록한다.
- user-service와 file-service의 노드 배치를 동일하게 유지한다.
- 다른 서비스의 배치 및 자원 사용 변화도 확인한다.
- 동일 배치를 확보하지 못한 경우 측정을 보류하고 팀과 협의한다.

### 5.3 기타 통제 조건

- 다른 부하 시험 및 서비스 배포 중단
- 동일한 k6 스크립트 버전 사용
- 동일 Gateway 및 API 호출 경로 사용
- 동일 테스트 계정 및 조직 사용
- 측정 전후 애플리케이션 이미지 및 이미지 ID 기록
- DB 연결 수 및 사용량 확인
- 부하 발생기 리소스 사용량 확인
- 측정 사이 최소 180초 안정화 및 CPU 안정 상태 확인

## 6. 부하 측정 시나리오

### 6.1 대상 API

| Method | API |
|---|---|
| GET | /api/users/me |
| GET | /api/orgs |
| GET | /api/files |

### 6.2 측정 구간

| 구간 | 시간 |
|---|---:|
| 워밍업 | 120초 |
| 본 측정 | 300초 |
| 부하 감소 | 60초 |
| 전체 부하 시간 | 480초 |
| Think Time | 1초 |

성능 비교에는 본 측정 300초 구간의 지표를 사용한다.

### 6.3 실행 방법

기존 독립 부하 발생기 VM에서 실행한다.

50 VU 측정:

```bash
MODE=baseline VUS=50 REPEAT=1 THINK_SECONDS=1 \
  bash deploy/loadtest/baseline/run.sh
```

300 VU 측정:

```bash
MODE=baseline VUS=300 REPEAT=1 THINK_SECONDS=1 \
  bash deploy/loadtest/baseline/run.sh
```

각 조건은 독립적으로 3회 실행하며,
회차별 파드 상태와 환경 안정화를 확인한다.

정식 실행 시 실제 배포 이미지 정보를 환경변수로 전달한다.
인증 정보는 저장소 및 결과 문서에 포함하지 않는다.

## 7. 단계별 측정 절차

### 7.1 메시 ON 사전 점검

- HPA minReplicas: 2 변경 PR 머지 및 Argo CD Synced/Healthy 확인
- user-service 및 file-service 파드 재시작
- 서비스별 Replica 및 Ready 상태 확인
- 애플리케이션 이미지 및 노드 배치 기록
- 14.3절에 따라 목표 배치 일치 확인
- 마지막 파드 Ready 이후 180초 안정화
- 대상 파드의 istio-proxy 컨테이너 확인
- Prometheus 지표 수집 상태 확인
- Gateway 경유 API 정상 응답 확인
- Smoke 테스트 수행

### 7.2 메시 ON 공식 측정

1. 50 VU 3회 측정
2. 300 VU 3회 측정
3. 회차별 k6 원본 결과 저장
4. Prometheus 및 Grafana 측정 자료 확보
5. 메시 ON 측정 종료 및 결과 확인

### 7.3 메시 비활성화

1. 메시 ON 측정 완료를 팀에 공유한다.
2. 실제 Prometheus 조회 검증 완료 후 팀 협의하여 PR #445를 머지한다.
3. Argo CD 동기화 및 파드 재배포 완료를 확인한다.
4. 대상 파드의 istio-proxy 제거 여부를 확인한다.
5. 이미지, Replica, 노드 배치 동일 여부를 확인한다.
6. 모니터링 및 Gateway API 정상 동작을 확인한다.
7. 목표 노드 배치 및 마지막 파드 Ready 이후 180초 안정화를 확인한다.
8. Smoke 테스트 후 공식 측정을 시작한다.

### 7.4 메시 OFF 공식 측정

1. 50 VU 3회 측정
2. 300 VU 3회 측정
3. 회차별 k6 원본 결과 저장
4. Prometheus 및 Grafana 측정 자료 확보
5. 환경 정상 상태 및 최종 설정 확인

시험 종료 후 메시 및 HPA 설정의 최종 유지 또는 원복 여부는
팀 협의를 통해 결정한다.

## 8. 수집 지표

| 지표 | 수집 방법 |
|---|---|
| 평균 RPS | k6 |
| API p95 | k6 |
| API 오류율 | k6 |
| HTTP 429 | k6 |
| 서비스 요청 수 | Prometheus |
| 서비스 p95 | Prometheus |
| HTTP 5xx | Prometheus |
| 애플리케이션 CPU | Prometheus |
| Sidecar CPU | Prometheus |
| 전체 CPU 사용량 | Prometheus |
| 애플리케이션 메모리 | Prometheus |
| Sidecar 메모리 | Prometheus |
| 전체 메모리 사용량 | Prometheus |
| 파드 수 및 상태 | kubectl, Prometheus |
| 노드 리소스 | Grafana |
| DB 연결 및 사용량 | Prometheus, Grafana |
| 부하 발생기 리소스 | node-exporter |

CPU는 core 단위, 메모리는 MiB 단위로 비교한다.

user-service와 file-service를 각각 집계하며,
애플리케이션과 istio-proxy 사용량을 구분한다.

전체 사용량에는 애플리케이션과 Sidecar를 포함하고,
집계 대상 컨테이너 및 범위는 비교군별로 일관되게 유지한다.

메시 OFF에서 Sidecar 지표가 없는 경우에는 실제 컨테이너
부재를 확인한 후 Sidecar 사용량을 0으로 처리한다.

일반적인 지표 수집 누락은 0으로 대체하지 않는다.

## 9. 성공 기준 및 중단 조건

| 항목 | 기준 |
|---|---|
| API p95 | 500ms 미만 |
| API 오류율 | 1% 미만 |
| HTTP 429 | 전체 구간 0건 |
| 본 측정 요청 수 | 0건 초과 |
| 파드 상태 | 정상 Ready 유지 |
| 비교 조건 | 이미지, Replica, 노드 배치 동일 |

기존 k6 스크립트의 자동 중단 조건을 유지한다.

- 예상하지 못한 파드 재시작 또는 확장 발생
- DB 연결 및 리소스 이상 발생
- 비교 조건 불일치
- 지표 수집 중단 및 환경 장애

위 상황 발생 시 측정을 중단하거나 보류하고 팀에 공유한다.

실패한 결과는 삭제하거나 임의로 제외하지 않는다.
외부 요인에 따른 재측정은 사유와 기존 결과를 보존하고
팀 협의 후 진행한다.

## 10. 결과 비교 방법

### 10.1 통계 분석

각 조건의 3회 독립 측정 결과에서 다음 항목을 비교한다.

- 평균
- 중앙값
- 최솟값 및 최댓값
- 모집단 표준편차
- 메시 ON/OFF 간 변화량 및 변화율

오류율 차이는 퍼센트포인트(%p)로 함께 표시한다.

### 10.2 메시 오버헤드 계산

메시 비활성화 상태를 기준으로 계산한다.

상대 변화율:

```
(ON 측정값 - OFF 측정값) / OFF 측정값 × 100
```

처리량 감소율:

```
(OFF RPS - ON RPS) / OFF RPS × 100
```

OFF 값이 0인 경우 상대 변화율은 N/A로 표시한다.

### 10.3 결과 정리 양식

| 부하 | 메시 | RPS | p95 | 오류율 | CPU | 메모리 |
|---|---|---:|---:|---:|---:|---:|
| 50 VU | ON | - | - | - | - | - |
| 50 VU | OFF | - | - | - | - | - |
| 300 VU | ON | - | - | - | - | - |
| 300 VU | OFF | - | - | - | - | - |

회차별 결과 및 원본 증빙은 별도로 보존한다.

## 11. 측정 한계

- PR #445는 Sidecar 주입 설정뿐 아니라 일부 Istio 내부 호출
  정책 설정도 제거한다.
- 따라서 결과는 서비스 메시 구성 적용 전후의 비교이며,
  순수 Envoy 프록시 오버헤드만을 분리한 결과는 아니다.
- Prometheus 수집 간격 및 rate 집계 구간에 따른 편차가 존재한다.
- 메시 ON 측정 후 OFF 측정을 수행하므로 시간대에 따른
  환경 변화가 영향을 줄 수 있다.
- 300 VU 결과는 시스템 최대 처리 용량을 의미하지 않는다.
- Think Time이 1초인 고정 VU 시나리오에서는 작은 지연 증가가
  RPS 변화에 크게 반영되지 않을 수 있으므로 k6 p95를 주요 판단 지표로 사용한다.

## 12. 최종 산출물

- SC-05 서비스 메시 성능 비교 결과 문서
- 회차별 k6 원본 결과
- Prometheus 시계열 CSV
- Grafana 측정 증빙
- 메시 ON/OFF 환경 비교 기록
- 성능 및 리소스 비교 그래프
- 서비스 메시 prod 도입 판단을 위한 근거 자료

## 13. Prometheus 시계열 추출 방법

추출 스크립트: [sc05_timeseries.py](evidence/sc05/sc05_timeseries.py)

실제 본 측정 시작 및 종료 시각을 KST 기준으로 전달한다.

WSL에서 저장소 루트 디렉터리를 기준으로 실행한다.

```bash
mkdir -p ~/sc05-results

ssh t4-dev-cp "python3 - --mesh ON --vus 50 --round 1 \
  --start '2027-01-05 10:00:00' \
  --end '2027-01-05 10:05:00'" \
  < docs/advanced/evidence/sc05/sc05_timeseries.py \
  > ~/sc05-results/on-50-run1.csv
```

위 시각은 사용법 설명을 위한 예시이며,
실제 측정 기록으로 교체하여 실행한다.

- Prometheus 수집 간격: 기존 설정 기준 30초
- query_range step: 15초
- rate 계산 구간: 1분
- rate_window_inside_steady=1인 시점을 rate 기반 통계에 사용
- 메모리 및 Replica는 본 측정 구간의 관측값을 사용
- Prometheus 시점별 p95는 k6 전체 본 측정 p95와 구분
- 누락 및 비정상 지표는 빈칸으로 보존
- Sidecar 부재는 실제 파드 상태와 대조하여 확정

### 사전 검증 결과 (2026-12-31)

- [x] Python 문법 검사
- [x] Mock CSV 생성 검증
- [x] Sidecar 지표 부재 처리 검증
- [x] rate 계산 구간 구분 검증
- [ ] 실제 Prometheus 조회 및 지표 라벨 검증

사전 검증 과정에서 실제 dev 클러스터에 부하를 발생시키거나
서비스 설정을 변경하지 않았다.

## 14. 팀장님 리뷰 반영 및 측정 조건 확정

- 리뷰 반영일: 2026-12-31
- 검토: 준형님
- 측정 예정일: 2027-01-05

본 절의 확정 사항은 기존 계획의 협의 전 제안보다 우선한다.

### 14.1 HPA 고정 및 원복

user-service의 minReplicas를 2로 변경하고
maxReplicas는 2를 유지한다.

기존 PR #426과 동일한 방식으로 별도 설정 변경 PR을 준비한다.
메시 ON 측정 전에 머지하고, 메시 OFF 측정까지 완료한 후
minReplicas를 기존 1로 원복한다.

### 14.2 재배포 및 안정화 조건 통일

PR #445 머지 시 파드가 재생성되므로 메시 ON 측정 직전에도
user-service와 file-service를 재시작한다.

ON/OFF 각 조건에서 최종 파드 Ready 확인 이후
동일한 180초 안정화 시간을 적용한다.

180초 이후에도 CPU, DB 연결 또는 서비스 상태가 안정되지 않으면
측정을 보류하며 실제 안정화 시간을 기록하고 조건을 다시 맞춘다.

동일한 Smoke 테스트를 수행한 후 공식 측정을 시작한다.

### 14.3 목표 노드 배치 및 조정

dev 워커의 CPU 사양 차이를 고려한다.

| 노드 | CPU | 목표 배치 |
|---|---:|---|
| t4-dev-w1 | 8코어 | user-service 1개, file-service 1개 |
| t4-dev-w2 | 4코어 | user-service 1개 |

목표 배치는 시험 당일 노드의 실제 가용 자원 확인 후 확정한다.

조정 절차:

1. kubectl get pods -o wide로 실제 배치를 기록한다.
2. kubectl describe node로 CPU 예약 및 가용 자원을 확인한다.
3. 목표 배치와 다르면 공식 측정을 시작하지 않는다.
4. 팀 승인 후 잘못 배치된 파드만 순차적으로 재생성한다.
   동일 노드에 반복 배치되면 팀 협의 후 해당 노드를 잠시 cordon하고,
   재배치 후 즉시 기존 스케줄링 상태로 원복한다.
5. Ready 상태 및 목표 배치 일치 여부를 확인한다.
6. 재배치가 반복 실패하면 강제 삭제를 반복하지 않고
   팀과 별도의 배치 정책 적용 여부를 협의한다.
7. 마지막 파드 Ready 이후 동일한 안정화 조건을 적용한다.

ON/OFF 측정에서 동일 배치를 확보하지 못하면
해당 조건의 직접 비교를 보류한다.

### 14.4 Sidecar 상태 검증

일반 containers뿐 아니라 initContainers도 확인한다.

Prometheus Sidecar Ready 집계에는 다음 두 지표를 고려한다.

- kube_pod_container_status_ready
- kube_pod_init_container_status_ready

두 시계열을 파드 및 컨테이너 기준으로 중복 제거하여 집계한다.

실제 메시 ON 환경에서 스크립트를 실행하여
Sidecar Ready 및 CPU·메모리 수집 여부를 검증한다.

2026-12-31 사전 검증 시 로컬 SSH 환경에서
dev control plane 접속 별칭을 확인하지 못하였다.
실제 Prometheus 조회 검증은 접속 경로 확인 후 수행한다.

### 14.5 prod 워커 CPU 예약 여유 확인

ADR 0002의 prod 도입 판단 기준에 따라 다음 항목을 수집한다.

- prod 워커별 Allocatable CPU
- 현재 파드의 CPU requests 합계
- 현재 CPU 예약 여유
- 메시 적용 시 추가 Sidecar CPU requests
- 추가 배포 및 Replica 증가에 필요한 CPU 예약량

측정 결과는 실제 CPU 사용량과 CPU 예약량을 구분한다.
메시 적용 후 노드별 자원 예약 가능 여부를 검토한다.

### 14.6 최종 성능 판단

메시 적용에 따른 사용자 관점의 지연 비용은 k6 p95를
주요 판단 지표로 사용한다.

Prometheus의 서비스별 p95는 병목 분석 및 교차 검증에 사용한다.

처리량, 오류율, CPU 및 메모리 변화도 함께 검토하여
서비스 메시의 prod 도입 여부를 판단한다.

### 14.7 istiod 제거 시점

메시 OFF 공식 측정 및 결과 확인 전에는 istiod를 제거하지 않는다.

측정 이후 istiod 제거 여부와 일정은 건률님과 협의한다.