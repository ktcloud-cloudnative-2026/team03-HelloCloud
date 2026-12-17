#!/usr/bin/env bash
# SC-01 기준 성능 측정용 실행 스크립트
# 별도 부하 발생기 VM에서 실행한다.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
K6_SCRIPT="$SCRIPT_DIR/../read-apis.js"

# read-apis.js의 baseline 측정 구간과 동일하게 유지한다.
WARMUP_SECONDS=120
MEASUREMENT_SECONDS=300
RAMPDOWN_SECONDS=60

# 테스트 환경 설정
BASE_URL="${BASE_URL:-http://10.10.24.101}"
MODE="${MODE:-smoke}"
VUS="${VUS:-10}"
ORG_ID="${ORG_ID:-7}"
THINK_SECONDS="${THINK_SECONDS:-1}"
REPEAT="${REPEAT:-3}"
COOLDOWN="${COOLDOWN:-180}"

# 배포 환경 메타데이터
USER_SERVICE_IMAGE="${USER_SERVICE_IMAGE:-unknown}"
FILE_SERVICE_IMAGE="${FILE_SERVICE_IMAGE:-unknown}"
CHAT_SERVICE_IMAGE="${CHAT_SERVICE_IMAGE:-unknown}"
WEB_IMAGE="${WEB_IMAGE:-unknown}"

GIT_COMMIT="$(git -C "$SCRIPT_DIR" rev-parse HEAD 2>/dev/null || echo unknown)"

# 필수 환경 확인
command -v k6 >/dev/null || {
  echo "ERROR: k6가 설치되어 있지 않습니다."
  exit 1
}

: "${K6_USERNAME:?K6_USERNAME 환경변수가 필요합니다.}"
: "${K6_PASSWORD:?K6_PASSWORD 환경변수가 필요합니다.}"

if [[ "$MODE" != "smoke" && "$MODE" != "baseline" ]]; then
  echo "ERROR: MODE는 smoke 또는 baseline이어야 합니다."
  exit 1
fi

if [[ "$MODE" == "baseline" ]]; then
  command -v python3 >/dev/null || {
    echo "ERROR: Python3가 설치되어 있지 않습니다."
    exit 1
  }
fi

# 실행 조건 검증
if ! [[ "$VUS" =~ ^[1-9][0-9]*$ && "$REPEAT" =~ ^[1-9][0-9]*$ && "$COOLDOWN" =~ ^(0|[1-9][0-9]*)$ ]]; then
  echo "ERROR: VUS와 REPEAT는 양의 정수, COOLDOWN은 0 이상의 정수여야 합니다."
  exit 1
fi

if [[ "$MODE" == "smoke" ]]; then
  REPEAT=1
  VUS=1
fi

# 결과 저장 디렉터리
RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$SCRIPT_DIR/out/$RUN_ID"

mkdir -p "$SCRIPT_DIR/out"
mkdir "$OUT"

# 측정 조건 기록 (인증 정보 제외)
cat > "$OUT/config.txt" <<EOF
BASE_URL=$BASE_URL
MODE=$MODE
VUS=$VUS
ORG_ID=$ORG_ID
THINK_SECONDS=$THINK_SECONDS
REPEAT=$REPEAT
COOLDOWN=$COOLDOWN
WARMUP_SECONDS=$WARMUP_SECONDS
MEASUREMENT_SECONDS=$MEASUREMENT_SECONDS
RAMPDOWN_SECONDS=$RAMPDOWN_SECONDS
GIT_COMMIT=$GIT_COMMIT
USER_SERVICE_IMAGE=$USER_SERVICE_IMAGE
FILE_SERVICE_IMAGE=$FILE_SERVICE_IMAGE
CHAT_SERVICE_IMAGE=$CHAT_SERVICE_IMAGE
WEB_IMAGE=$WEB_IMAGE
EOF

k6 version >> "$OUT/config.txt"

echo "========================================"
echo "IdeaConnection SC-01 Load Test"
echo "Mode: $MODE"
echo "VUs: $VUS"
echo "Repeat: $REPEAT"
echo "Git commit: $GIT_COMMIT"
echo "Output: $OUT"
echo "========================================"

for ((i=1; i<=REPEAT; i++)); do
  RUN_DIR="$OUT/run-$i"
  mkdir -p "$RUN_DIR"

  echo "[$i/$REPEAT] 테스트 시작"

  date -u +%FT%TZ > "$RUN_DIR/start.txt"
  echo "RUNNING" > "$RUN_DIR/status.txt"

  # k6 실패 시에도 결과 파일 분석을 수행하기 위해
  # k6와 tee의 종료 코드를 각각 보존한다.
  set +e

  k6 run \
    -e BASE_URL="$BASE_URL" \
    -e MODE="$MODE" \
    -e VUS="$VUS" \
    -e ORG_ID="$ORG_ID" \
    -e THINK_SECONDS="$THINK_SECONDS" \
    --summary-export "$RUN_DIR/summary.json" \
    "$K6_SCRIPT" 2>&1 | tee "$RUN_DIR/summary.txt"

  PIPE_RESULTS=("${PIPESTATUS[@]}")

  set -e

  K6_EXIT_CODE="${PIPE_RESULTS[0]}"
  TEE_EXIT_CODE="${PIPE_RESULTS[1]}"

  date -u +%FT%TZ > "$RUN_DIR/end.txt"

  echo "$K6_EXIT_CODE" > "$RUN_DIR/k6-exit-code.txt"

  PARSE_FAILED=0

  # k6 성공 여부와 관계없이 생성된 측정 결과를 분석한다.
  if [[ "$MODE" == "baseline" ]]; then
    if [[ -s "$RUN_DIR/summary.json" ]]; then

      if ! python3 - \
        "$RUN_DIR/summary.json" \
        "$MEASUREMENT_SECONDS" \
        "$K6_EXIT_CODE" \
        <<'PY' > "$RUN_DIR/baseline-result.txt"
import json
import sys

summary_path = sys.argv[1]
measurement_seconds = int(sys.argv[2])
k6_exit_code = int(sys.argv[3])

with open(summary_path, encoding="utf-8") as f:
    data = json.load(f)

metrics = data["metrics"]


def metric_values(name):
    metric = metrics[name]
    return metric.get("values", metric)

# SC-03: HTTP 429 구간별 발생 건수
http_429_metrics = {
    "total": "baseline_http_429_total",
    "warmup": "baseline_http_429_warmup",
    "measurement": "baseline_http_429_load",
    "rampdown": "baseline_http_429_rampdown",
    "auth": "baseline_http_429_auth",
    "setup": "baseline_http_429_setup",
}

http_429_counts = {}

for label, name in http_429_metrics.items():
    metric = metrics.get(name, {})
    values = metric.get("values", metric)
    count = values.get("count")

    http_429_counts[label] = count
    print(f"HTTP 429 {label}: {count if count is not None else 'N/A'}")

# 정상 종료한 측정은 모든 집계 지표가 존재해야 한다.
if k6_exit_code == 0:
    if any(count is None for count in http_429_counts.values()):
        raise ValueError("HTTP 429 metrics are missing")

    breakdown_total = sum(
        count for label, count in http_429_counts.items()
        if label != "total"
    )

    if http_429_counts["total"] != breakdown_total:
        raise ValueError("HTTP 429 metric counts do not match")

    if http_429_counts["total"] != 0:
        raise ValueError("HTTP 429 responses detected")

requests = metric_values("baseline_requests")["count"]
duration = metric_values("baseline_duration")
error_metric = metric_values("baseline_errors")

errors = error_metric.get("value", error_metric.get("rate"))

if errors is None:
    raise ValueError("baseline_errors metric is missing")

if requests <= 0:
    raise ValueError("No baseline API requests recorded")

print(f"Measurement seconds (planned): {measurement_seconds}")
print(f"k6 exit code: {k6_exit_code}")
print(f"API requests: {requests}")

if k6_exit_code == 0:
    print("Measurement status: COMPLETE")
    print(f"Average RPS: {requests / measurement_seconds:.2f}")
else:
    print("Measurement status: UNVERIFIED")
    print("Average RPS: N/A")
    print("Note: Full measurement window is not guaranteed.")

print(f"Average latency: {duration['avg']:.2f} ms")
print(f"P95 latency: {duration['p(95)']:.2f} ms")
print(f"P99 latency: {duration['p(99)']:.2f} ms")
print(f"Error rate: {errors * 100:.2f}%")
PY
      then
        PARSE_FAILED=1
        echo "ERROR: 측정 결과 분석 실패."
        echo "원본 summary.json을 확인해 주세요."
      fi

    else
      PARSE_FAILED=1

      cat > "$RUN_DIR/baseline-result.txt" <<EOF
Measurement status: UNAVAILABLE
k6 exit code: $K6_EXIT_CODE
Reason: summary.json is missing or empty.
EOF

      echo "ERROR: summary.json이 없거나 비어 있습니다."
    fi
  fi

  # k6 실행 실패를 우선적으로 기록한다.
  if (( K6_EXIT_CODE != 0 )); then
    echo "FAIL" > "$RUN_DIR/status.txt"

    if (( PARSE_FAILED != 0 )); then
      echo "PARSE_ERROR" > "$RUN_DIR/analysis-status.txt"
    else
      echo "PASS" > "$RUN_DIR/analysis-status.txt"
    fi

    echo "테스트 실패. 추가 반복 측정을 중단합니다."
    echo "결과 저장 위치: $RUN_DIR"
    exit 1
  fi

  if (( TEE_EXIT_CODE != 0 )); then
    echo "LOG_ERROR" > "$RUN_DIR/status.txt"
    echo "ERROR: 테스트 로그 저장 실패."
    exit 1
  fi

  if (( PARSE_FAILED != 0 )); then
    echo "PARSE_ERROR" > "$RUN_DIR/status.txt"
    echo "PARSE_ERROR" > "$RUN_DIR/analysis-status.txt"
    exit 1
  fi

  echo "PASS" > "$RUN_DIR/status.txt"

  if [[ "$MODE" == "baseline" ]]; then
    echo "PASS" > "$RUN_DIR/analysis-status.txt"
  fi

  if (( i < REPEAT )); then
    echo "안정화 대기: ${COOLDOWN}초"
    sleep "$COOLDOWN"
  fi
done

echo "========================================"
echo "모든 테스트 완료"
echo "결과 저장 위치: $OUT"
echo "========================================"