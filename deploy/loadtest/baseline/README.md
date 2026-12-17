# IdeaConnection SC-01 기준 성능 측정

## 1. 목적

심화 프로젝트 S1의 SC-01 기준 성능 측정을 수행한다.
별도 부하 발생기 VM에서 k6를 실행하여 Kubernetes 클러스터와
부하 발생기 간의 리소스 경쟁을 최소화한다.

동일한 조건에서 반복 측정한 응답 시간, 처리량 및 오류율을
이후 HPA 최적화와 서비스 메시 성능 비교의 기준 자료로 활용한다.

## 2. 실행 환경

- OS: Ubuntu 24.04
- 부하 발생기: t3-loadgen
- VM 사양: 2 vCPU / 3.8 GiB RAM
- k6: 2.4.0
- Python: 3.12.3
- 대상 환경: dev
- 연결 방식: dev Gateway 직접 연결
- 모니터링: Prometheus, Grafana, node-exporter
- 인증: Keycloak 테스트 계정

## 3. 측정 대상 API

| Method | API | 설명 |
|---|---|---|
| GET | /api/users/me | 사용자 정보 조회 |
| GET | /api/orgs | 조직 목록 조회 |
| GET | /api/files | 조직 파일 목록 조회 |

## 4. 측정 시나리오

| 구간 | 시간 | 설명 |
|---|---|---|
| 워밍업 | 2분 | 목표 VU까지 점진적으로 증가 |
| 본 측정 | 5분 | 일정한 VU 유지 |
| 종료 | 1분 | VU를 점진적으로 감소 |

- 동일 조건으로 기본 3회 반복한다.
- 반복 측정 사이에는 기본 180초의 안정화 시간을 둔다.
- 실제 성능 지표는 본 측정 300초 구간만 집계한다.
- 인증 요청은 본 측정 API 지표에서 제외한다.
- 측정 시간을 변경할 경우 read-apis.js의 baseline 설정과
  run.sh의 측정 시간 상수를 함께 수정한다.

### 기준 VU 선정

10 VU 사전 검증 이후 30 VU, 50 VU 순서로 단계별 측정을
진행하고 다음 조건을 충족하는 가장 높은 VU를 선정한다.

- API 오류율 0%
- P95 응답 시간이 SLO(500ms) 대비 충분히 낮고 안정적일 것
- 서비스 노드 CPU 최대 사용률 50~60% 이내
- 부하 발생기 VM CPU 최대 사용률 50% 이내
- 단계별 Pod 수 및 HPA replica 변동 여부 기록

기준 VU 선정 단계에서는 기존 HPA 설정을 유지한다.
정식 반복 측정 조건은 팀 내 협의를 통해 확정한다.

## 5. 실행 환경변수

| 변수 | 기본값 | 설명 |
|---|---|---|
| BASE_URL | http://10.10.24.101 | dev Gateway 주소 |
| MODE | smoke | smoke 또는 baseline |
| VUS | 10 | 목표 가상 사용자 수 |
| ORG_ID | 7 | 테스트 대상 조직 |
| THINK_SECONDS | 1 | Iteration 간 대기 시간 |
| REPEAT | 3 | 반복 측정 횟수 |
| COOLDOWN | 180 | 반복 측정 간 대기 시간(초) |
| USER_SERVICE_IMAGE | unknown | user-service 배포 이미지 |
| FILE_SERVICE_IMAGE | unknown | file-service 배포 이미지 |
| CHAT_SERVICE_IMAGE | unknown | chat-service 배포 이미지 |
| WEB_IMAGE | unknown | web 배포 이미지 |

K6_USERNAME 및 K6_PASSWORD는 환경변수로 전달한다.
인증 정보는 Git 및 결과 설정 파일에 저장하지 않는다.

실행 스크립트의 Git 커밋은 자동으로 조회하여 기록한다.
서비스 이미지는 실제 dev 클러스터에 배포된 이미지 정보를
확인한 후 환경변수로 전달한다.

부하 발생기 VM에는 별도의 Kubernetes 접근 권한을 요구하지 않는다.
이미지 정보가 전달되지 않은 경우 unknown으로 기록된다.

정식 측정에서는 결과 재현성을 확보하기 위해 실제 배포 이미지
정보를 확인하고 기록한 후 실행한다.

## 6. 실행 방법

저장소 루트 디렉터리에서 실행한다.

### 인증 정보 설정

```bash
read -rp "Keycloak username: " K6_USERNAME
read -rsp "Keycloak password: " K6_PASSWORD
echo
export K6_USERNAME K6_PASSWORD
```

### Smoke 테스트

```bash
MODE=smoke bash deploy/loadtest/baseline/run.sh
```

가상 사용자 1명으로 30초간 실행한다.

### 기준 VU 선정용 사전 측정

```bash
MODE=baseline VUS=30 REPEAT=1 \
  bash deploy/loadtest/baseline/run.sh
```

30 VU 측정 결과 및 Grafana 리소스 상태를 확인한 후
50 VU 측정 진행 여부를 판단한다.

### 기준 성능 측정

```bash
MODE=baseline VUS=10 REPEAT=3 THINK_SECONDS=1 \
  bash deploy/loadtest/baseline/run.sh
```

위 VU 수는 실행 예시이며 정식 측정 조건은 팀 협의 후 확정한다.
실행 전 클러스터 및 부하 발생기 상태를 확인하고 팀원에게 공유한다.

### 측정 환경 메타데이터

정식 측정 전 dev 클러스터에서 확인한 실제 배포 이미지 정보를
USER_SERVICE_IMAGE, FILE_SERVICE_IMAGE, CHAT_SERVICE_IMAGE,
WEB_IMAGE 환경변수로 전달한다.

전달한 이미지 정보와 실행 스크립트의 Git 커밋은
config.txt에 저장된다.

## 7. 성공 기준 및 중단 조건

| 지표 | 기준 |
|---|---|
| API P95 응답시간 | 500ms 미만 |
| API 에러율 | 1% 미만 |
| 본 측정 API 요청 수 | 0건 초과 |
| HTTP 429 발생 건수 | 전체 집계 구간 0건 |
| 평균 RPS | 기준 성능 기록 후 비교 |

### 자동 중단 조건

| 대상 | 오류율 기준 | 평가 유예 시간 |
|---|---|---|
| baseline 본 측정 API | 5% 이상 | 150초 |
| baseline 시나리오 전체 HTTP 요청 | 5% 이상 | 30초 |

자동 중단 조건은 누적 오류율을 기준으로 평가한다.

순간적인 장애를 모두 감지하지 못하므로
Grafana 모니터링을 병행한다.

실패 또는 결과 분석 오류 발생 시 후속 반복 측정을 중단한다.

## 8. 결과 저장

측정 결과는 baseline/out/ 하위에 실행 시각별로 저장한다.

```text
baseline/out/
└── RUN_ID/
    ├── config.txt
    ├── run-1/
    │   ├── start.txt
    │   ├── end.txt
    │   ├── status.txt
    │   ├── k6-exit-code.txt
    │   ├── analysis-status.txt
    │   ├── summary.json
    │   ├── summary.txt
    │   └── baseline-result.txt
    ├── run-2/
    └── run-3/
```

실행 결과에 따라 일부 파일은 생성되지 않을 수 있다.

| 파일 | 내용 |
|---|---|
| config.txt | 실행 조건, k6 버전, Git 커밋, 서비스 이미지 |
| summary.json | k6 원본 결과 |
| summary.txt | k6 콘솔 출력 |
| baseline-result.txt | 본 측정 구간 핵심 성능 지표 및 HTTP 429 구간별 발생 건수 |
| start.txt | 실행 시작 시각(UTC) |
| end.txt | 실행 종료 시각(UTC) |
| status.txt | 실행 결과 상태 |
| k6-exit-code.txt | k6 프로세스 종료 코드 |
| analysis-status.txt | 결과 분석 성공 여부 |

### 실행 상태

| 상태 | 설명 |
|---|---|
| RUNNING | 테스트 실행 중 |
| PASS | 테스트 및 필요한 결과 분석 정상 완료 |
| FAIL | k6 실행 또는 Threshold 실패 |
| PARSE_ERROR | k6 정상 종료 후 결과 분석 실패 |
| LOG_ERROR | 콘솔 로그 저장 실패 |

### 실패 시 결과 보존

k6가 실패하더라도 summary.json이 존재하면
본 측정 지표의 분석을 시도한다.

전체 측정 구간이 정상적으로 완료된 경우 평균 RPS는
본 측정 API 완료 건수를 300초로 나누어 계산한다.

k6가 실패한 경우 본 측정 구간의 완료 여부를 보장할 수 없으므로
평균 RPS는 N/A로 기록하고 확인 가능한 성능 지표를 보존한다.

summary.json이 없거나 비어 있으면 baseline-result.txt에
결과 분석이 불가능한 사유를 기록한다.

필수 지표 누락 등의 분석 오류는 별도로 기록한다.

측정 결과와 인증 정보는 Git 커밋 대상에서 제외한다.

### HTTP 429 응답 검증 (SC-03)

Gateway의 사용자별 요청 제한 정책에 의해 차단된 요청은
애플리케이션 측 Prometheus 지표에서 확인하기 어려우므로,
k6가 수신한 HTTP 응답 상태 코드를 기준으로 별도 집계한다.

HTTP 429 전용 지표는 baseline 모드에서만 수집한다.

| 지표 | 집계 대상 |
|---|---|
| baseline_http_429_total | API, 인증 및 setup 응답 전체 |
| baseline_http_429_warmup | 워밍업 구간 API 응답 |
| baseline_http_429_load | 본 측정 구간 API 응답 |
| baseline_http_429_rampdown | 부하 감소 구간 API 응답 |
| baseline_http_429_auth | Keycloak 토큰 발급 응답 |
| baseline_http_429_setup | 사전 조직 확인 API 응답 |

API 응답의 측정 구간은 요청 완료 시각을 기준으로 구분한다.
인증 및 setup 응답은 구간별 API 집계와 분리하며,
전체 발생 건수에는 포함한다.

HTTP 429 이외의 응답은 0으로 집계하여 정상적인 0건과
지표 수집 누락을 구분한다.

전체 HTTP 429 발생 건수가 1건 이상이면 성공 기준을
충족하지 못한 것으로 판정한다.

정상 종료한 측정에서는 모든 HTTP 429 지표가 존재하고,
전체 발생 건수와 세부 항목의 합계가 일치해야 한다.

집계 결과는 summary.json과 baseline-result.txt에 보존한다.
지표가 누락된 경우 N/A로 기록하며, 실패하거나 중단된
측정의 집계 결과를 전체 측정 완료 결과로 간주하지 않는다.

setup 단계에서 실패한 경우 threshold가 설정된
baseline_http_429_total 지표는 응답 샘플이 없어도
0으로 표시될 수 있으며, 나머지 지표는 N/A로 기록될 수 있다.

따라서 전체 HTTP 429 발생 건수가 0이더라도
status.txt, k6-exit-code.txt 및 세부 집계 지표를
함께 확인하여 정상 측정 여부를 판단한다.

기존 SC-01 및 SC-02의 부하 조건, API 호출 순서,
성능 지표 집계 구간 및 자동 중단 정책은 유지한다.


## 9. Grafana 교차 검증

- 서비스별 요청 수 및 P95 응답시간
- 5xx 에러율
- 서비스 CPU 및 메모리 사용량
- Pod 수 및 재시작 횟수
- HPA 상태
- DB VM 리소스 사용량
- 부하 발생기 VM CPU, 메모리 및 네트워크 사용량

부하 발생기 VM은 node-exporter를 통해 리소스 지표를 수집한다.

Prometheus 및 Grafana 연동은 PR #311을 통해 구성했다.

k6와 Grafana는 측정 범위가 다르므로 동일한 측정 시간대를
기준으로 비교한다.

### HTTP 429 발생 시 요청 수 비교

Gateway에서 차단된 HTTP 429 요청은 애플리케이션의
Prometheus 요청 수에는 포함되지 않지만,
k6의 baseline_requests에는 포함된다.

따라서 HTTP 429가 발생한 회차의 교차 검증에서는
본 측정 구간의 HTTP 429 발생 건수
(baseline_http_429_load)를 제외한 요청 수도
함께 비교한다.

보정 요청 수 = baseline_requests - baseline_http_429_load

보정 전후 요청 수 차이를 함께 기록하며,
기존 k6 원본 요청 수는 변경하지 않는다.

이 보정은 요청 수 차이의 원인 분석을 위한 것이며,
HTTP 429 발생 회차의 실패 판정을 변경하지 않는다.

## 10. 검증 현황

### 사전 검증 결과 (2026-12-09)

| 항목 | Smoke | Baseline |
|---|---:|---:|
| 동시 사용자 | 1 VU | 10 VU |
| 본 측정 시간 | 30초 | 300초 |
| API 요청 수 | 87건 | 8,797건 |
| 평균 RPS | - | 29.32 |
| 평균 응답 시간 | 19.66ms | 7.37ms |
| P95 | 24.87ms | 13.73ms |
| P99 | 108.98ms | 16.25ms |
| 오류율 | 0.00% | 0.00% |
| 결과 | PASS | PASS |

### Baseline 측정 시간 (KST)

| 구간 | 시작 | 종료 |
|---|---|---|
| 워밍업 | 10:43:02 | 10:45:02 |
| 본 측정 | 10:45:02 | 10:50:02 |
| 종료 | 10:50:02 | 10:51:02 |

위 시간은 스크립트에 기록된 측정 예정 구간을 기준으로 한다.

### Grafana 교차 검증 결과

| 항목 | 측정 결과 |
|---|---:|
| 부하 발생기 VM CPU 평균 | 1.3% |
| 부하 발생기 VM CPU 최대 | 2.2% |
| 부하 발생기 가용 메모리 | 약 3.3 GiB |
| 네트워크 최대 송신량 | 약 46 KB/s |
| user-service P95 | 5.1ms |
| file-service P95 | 13.1ms |
| 서비스 5xx 오류 | 0건 |
| 클러스터 노드 CPU 최대 | 13.2% |
| DB VM CPU | 6.5% |

### 기능 검증 체크리스트

기존 구현에 대한 사전 검증 결과이며,
검증 커밋은 aa7e2b0이다.

- [x] Bash 문법 검사
- [x] baseline 모드 k6 설정 검사
- [x] 기존 smoke, full, step 모드 설정 검사
- [x] 별도 부하 발생기 VM 환경 구축
- [x] Keycloak 인증 및 API 호출
- [x] Smoke 테스트 실제 실행
- [x] 10 VU baseline 실제 실행
- [x] 실제 JSON 결과 파싱 및 RPS 계산
- [x] 결과 파일 자동 저장
- [x] Grafana 지표 교차 검증
- [x] 3회 반복 실행 검증 (Mock)
- [x] Cooldown 시간 검증 (Mock)
- [x] PASS 및 FAIL 상태 기록
- [x] 실패 시 후속 반복 중단 검증 (Mock)
- [x] PARSE_ERROR 상태 기록 검증 (Mock)
- [x] k6 오류율 기반 자동 중단 검증 (격리 테스트)

Mock 테스트는 실제 dev 서비스에 부하를 발생시키지 않고
자동화 스크립트의 반복 실행 및 실패 처리 기능을 검증했다.

격리된 k6 자동 중단 테스트에서는 오류율 100%,
중단 기준 5%, 평가 유예 시간 5초 조건에서
예정된 30초보다 이른 약 6초 만에 종료되는 것을 확인했다.

실제 baseline의 150초 평가 유예 시간 및 HTTP 오류 기반
자동 중단 조건은 설정 검토까지 완료했다.

### 리뷰 반영 후 추가 검증

- [x] 수정된 run.sh Bash 문법 검사
- [x] baseline 측정 시간 상수 적용 및 설정 검사
- [x] 기존 smoke, full, step 모드 설정 검사
- [x] Threshold 실패 시 측정 결과 보존 검증 (Mock)
- [x] k6 종료 코드 및 분석 상태 기록 검증 (Mock)
- [x] 실패 시 RPS N/A 처리 검증 (Mock)
- [x] Git 커밋 및 서비스 이미지 기록 검증 (Mock)
- [x] 3회 반복 실행 및 Cooldown 회귀 검증 (Mock)
- [x] 일반 실행 실패 및 summary.json 누락 처리 검증 (Mock)
- [x] 필수 JSON 지표 누락 시 PARSE_ERROR 처리 검증 (Mock)
- [x] Git diff --check 검사
- [x] run.sh 및 .gitignore LF 줄바꿈 확인

리뷰 반영 후 재검증은 로컬 WSL의 독립된 임시 환경에서
수행했으며, 실제 dev 클러스터에 추가 부하를 발생시키지 않았다.

Threshold 실패 상황에서도 k6 종료 코드 99와 FAIL 상태를
유지하면서 성능 지표가 정상적으로 보존되는 것을 확인했다.

Git 커밋 자동 조회 및 가상 서비스 이미지 정보 저장을 확인했으며,
실제 배포 이미지 정보는 단계별 부하 측정 전에 확인하여 전달한다.

## 공식 기준 성능 측정 결과 (2026-12-10)

SC-01 공식 Baseline은 50 VU · Think Time 1초 조건에서
3회 반복 측정하여 모두 PASS했습니다.

- 총 API 요청 수: 132,279건
- 평균 처리량: 146.98 RPS
- 회차별 p95 평균: 12.08ms
- API 에러율: 0.00%

상세 측정 환경, 회차별 결과, 통계 분석 및 Prometheus 교차 검증은
[SC-01 기준 성능 측정 결과](../../../docs/advanced/sc01-baseline-results.md)를 참고합니다.