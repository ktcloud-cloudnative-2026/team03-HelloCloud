#!/usr/bin/env bash
# 레플리카 간 요청 분산 확인 (#268). dev cp에서 한 번 실행한다.
# 기존 읽기 API 부하(read-apis.js)를 100명 · 쉬는 시간 0.2초로 8분 돌리고,
# user-service 파드별 요청 수를 외부 요청(Gateway → user)과 내부 호출(file → user 소속 확인)로 나눠 Prometheus에서 뽑는다.
# 결과는 ./out에 남고, 끝나면 Job · ConfigMap만 지운다(namespace · Secret은 남김).
set -euo pipefail

REF="${REF:-main}"
NS=ideaconnection-dev
RAW="https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team03-HelloCloud/$REF/deploy/loadtest"
WORK=/tmp/k6-distribution
OUT="$WORK/out"
mkdir -p "$OUT" && cd "$WORK"

for f in kustomization.yaml job.yaml read-apis.js; do curl -fsSLO "$RAW/$f"; done
printf 'MODE=full\nVUS=100\nTHINK_SECONDS=0.2\nORG_ID=7\n' > run.env

kubectl -n loadtest get secret k6-loadtest-credentials >/dev/null
kubectl -n "$NS" get pods -o wide > "$OUT/pods-before.txt"
kubectl -n "$NS" get hpa > "$OUT/hpa-before.txt" 2>&1 || true

kubectl apply -k .
kubectl -n loadtest wait --for=condition=complete --timeout=15m job/k6-read-apis || true
kubectl -n loadtest logs job/k6-read-apis --tail=60 > "$OUT/k6-summary.txt"
kubectl -n "$NS" get pods -o wide > "$OUT/pods-after.txt"

START=$(kubectl -n loadtest get job k6-read-apis -o jsonpath='{.status.startTime}')
END=$(kubectl -n loadtest get job k6-read-apis -o jsonpath='{.status.completionTime}')
START_S=$(date -d "$START" +%s); END_S=$(date -d "$END" +%s)
# full 시나리오: 워밍업 2분 → load 5분 → 마무리 1분. load 끝 = 완료 1분 전
LOAD_END=$((END_S - 60))

kubectl -n monitoring port-forward svc/prometheus-operated 19090:9090 >/dev/null 2>&1 &
PF=$!; trap 'kill $PF 2>/dev/null || true' EXIT
sleep 3
P=http://127.0.0.1:19090/api/v1

EXT="http_server_requests_seconds_count{namespace=\"$NS\",job=\"user-service\",uri!=\"/metrics\",uri!~\"/health.*|/internal.*\"}"
INT="http_server_requests_seconds_count{namespace=\"$NS\",job=\"user-service\",uri=~\"/internal.*\"}"

q() { curl -fsS --get "$P/query" --data-urlencode "query=$1" --data-urlencode "time=$LOAD_END"; echo; }
qr() { curl -fsS --get "$P/query_range" --data-urlencode "query=$1" \
  --data-urlencode "start=$START_S" --data-urlencode "end=$END_S" --data-urlencode "step=30"; echo; }

{
  echo "start=$START end=$END load_end=$(date -u -d @$LOAD_END +%FT%TZ)"
  echo "## 외부 요청, load 마지막 2분, 파드별 건수"; q "sum by (pod)(increase($EXT[2m]))"
  echo "## 내부 호출, load 마지막 2분, 파드별 건수"; q "sum by (pod)(increase($INT[2m]))"
  echo "## 외부 요청, load 5분 전체"; q "sum by (pod)(increase($EXT[5m]))"
  echo "## 내부 호출, load 5분 전체"; q "sum by (pod)(increase($INT[5m]))"
  echo "## 외부 요청 초당, 30초 간격"; qr "sum by (pod)(rate($EXT[1m]))"
  echo "## 내부 호출 초당, 30초 간격"; qr "sum by (pod)(rate($INT[1m]))"
  echo "## user 파드 수"; qr "kube_deployment_status_replicas_available{namespace=\"$NS\",deployment=\"user-service\"}"
} > "$OUT/prometheus.txt"

kubectl delete -k . >/dev/null
echo "끝. 결과: $OUT (pods-before/after, hpa-before, k6-summary, prometheus.txt)"
