# IdeaConnection SC-01 기준 성능 측정

## 1. 목적

심화 프로젝트 S1의 SC-01 기준 성능 측정을 수행한다.
별도 부하 발생기 VM에서 k6를 실행하여 Kubernetes 클러스터와
부하 발생기 간의 리소스 경쟁을 최소화한다.

## 2. 실행 환경

- OS: Ubuntu 24.04 권장
- k6: 2.4.0
- Python: 3
- 대상 환경: dev
- 모니터링: Prometheus, Grafana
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

K6_USERNAME 및 K6_PASSWORD는 환경변수로 전달한다.
인증 정보는 Git에 저장하지 않는다.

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

### 기준 성능 측정

```bash
MODE=baseline VUS=10 REPEAT=3 THINK_SECONDS=1 \
  bash deploy/loadtest/baseline/run.sh
```

위 VU 수는 실행 예시이며 정식 측정 조건은 팀 협의 후 확정한다.
실행 전 클러스터 및 부하 발생기 상태를 확인하고 팀원에게 공유한다.

## 7. 성공 기준 및 중단 조건

| 지표 | 기준 |
|---|---|
| API P95 응답시간 | 500ms 미만 |
| API 에러율 | 1% 미만 |
| 본 측정 API 요청 수 | 0건 초과 |
| 평균 RPS | 기준 성능 기록 후 비교 |

누적 에러율이 5% 이상이면 설정된 평가 유예 시간 이후
자동 중단할 수 있도록 구성한다.

자동 중단 조건은 순간적인 장애를 모두 감지하지 못하므로
Grafana 모니터링을 병행한다.

## 8. 결과 저장

측정 결과는 baseline/out/ 하위에 실행 시각별로 저장한다.

| 파일 | 내용 |
|---|---|
| config.txt | 실행 조건 및 k6 버전 |
| summary.json | k6 원본 결과 |
| summary.txt | k6 콘솔 출력 |
| baseline-result.txt | 본 측정 구간 핵심 성능 지표 |
| start.txt | 실행 시작 시각 |
| end.txt | 실행 종료 시각 |
| status.txt | 실행 결과 상태 |

평균 RPS는 본 측정 구간 API 완료 건수를 300초로 나누어 계산한다.

실패 또는 결과 파싱 오류가 발생하면 후속 반복 측정을 중단한다.
측정 결과와 인증 정보는 Git 커밋 대상에서 제외한다.

## 9. Grafana 교차 검증

- 서비스별 요청 수 및 P95 응답시간
- 5xx 에러율
- 서비스 CPU 및 메모리 사용량
- Pod 수 및 재시작 횟수
- HPA 상태
- DB VM 리소스 사용량
- 부하 발생기 VM CPU, 메모리 및 네트워크 사용량

k6와 Grafana는 측정 범위가 다르므로 동일한 측정 시간대를 기준으로 비교한다.

## 10. 검증 현황

- Bash 문법 검사 완료
- baseline 모드 k6 설정 검사 완료
- 기존 smoke, full, step 모드 설정 검사 완료
- 가상 JSON 데이터 파싱 및 RPS 계산 검증 완료
- 별도 VM 실제 실행 검증 예정
- SC-01 정식 기준 성능 측정 예정
