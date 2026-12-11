#!/usr/bin/env bash
# 심화 S1 (#322) 장애 주입 전후 측정. 부하 발생기 VM(t3-loadgen)에서 실행한다.
# 사용: LABEL=before bash deploy/loadtest/resilience/run.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

LABEL="${LABEL:?LABEL이 필요합니다 (예: before, delay-2s, after)}"
BASE_URL="${BASE_URL:-http://10.10.24.101}"
ORG_ID="${ORG_ID:-7}"
VUS="${VUS:-10}"
THINK_SECONDS="${THINK_SECONDS:-1}"

command -v k6 >/dev/null || { echo "ERROR: k6가 없습니다."; exit 1; }
: "${K6_USERNAME:?K6_USERNAME 환경변수가 필요합니다.}"
: "${K6_PASSWORD:?K6_PASSWORD 환경변수가 필요합니다.}"
[[ "$LABEL" =~ ^[a-z0-9-]+$ ]] || { echo "ERROR: LABEL은 소문자 · 숫자 · '-'만 씁니다."; exit 1; }

OUT="$SCRIPT_DIR/out/$(date -u +%Y%m%dT%H%M%SZ)-$LABEL"
mkdir -p "$OUT"

cat > "$OUT/config.txt" <<CFG
LABEL=$LABEL
BASE_URL=$BASE_URL
ORG_ID=$ORG_ID
VUS=$VUS
THINK_SECONDS=$THINK_SECONDS
GIT_COMMIT=$(git -C "$SCRIPT_DIR" rev-parse HEAD 2>/dev/null || echo unknown)
START_UTC=$(date -u +%FT%TZ)
CFG
k6 version >> "$OUT/config.txt"

set +e
k6 run \
  -e BASE_URL="$BASE_URL" -e ORG_ID="$ORG_ID" -e VUS="$VUS" \
  -e THINK_SECONDS="$THINK_SECONDS" -e LABEL="$LABEL" -e OUT_DIR="$OUT" \
  "$SCRIPT_DIR/resilience.js" 2>&1 | tee "$OUT/k6.log"
K6_EXIT=${PIPESTATUS[0]}
set -e

echo "END_UTC=$(date -u +%FT%TZ)" >> "$OUT/config.txt"
echo "K6_EXIT=$K6_EXIT" >> "$OUT/config.txt"
echo "결과: $OUT/result.txt (k6 종료 코드 $K6_EXIT)"
exit "$K6_EXIT"
