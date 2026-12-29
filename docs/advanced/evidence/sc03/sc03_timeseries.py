#!/usr/bin/env python3
"""SC-03(12/23) 9회 동안의 시계열을 Prometheus에서 뽑아 CSV로 표준 출력에 쓴다 (읽기 전용).

dev cp에서 kubectl로 Prometheus API를 부른다. 클러스터에는 아무것도 바꾸지 않는다.
사용법(내 PC WSL):
  ssh t4-dev-cp 'python3 -' < sc03_timeseries.py > sc03_timeseries_1223.csv
요청이 없거나 5xx가 한 건도 없는 시각은 0으로 쓴다(Prometheus에 기록이 없어 비는 것을 막음). 요청이 없으면 5xx 비율과 p95는 빈칸.
구간 · 간격을 바꾸려면: START="2026-12-23 15:05:00" END="2026-12-23 17:55:00" STEP=15
"""
import json
import os
import subprocess
import sys
import urllib.parse
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
PROM = "/api/v1/namespaces/monitoring/services/monitoring-kube-prometheus-prometheus:9090/proxy/api/v1"
NS = 'namespace="ideaconnection-dev"'
API_URIS = "/api/users/me|/api/orgs|/api/files"
REQ = NS + f', uri=~"{API_URIS}"'
USER_POD = NS + ', pod=~"user-service-.*"'

START = os.environ.get("START", "2026-12-23 15:05:00")
END = os.environ.get("END", "2026-12-23 17:55:00")
STEP = int(os.environ.get("STEP", "15"))

# 회차 구간(부하 시작 ~ 끝, KST). sc03-crosscheck-record.md와 같다
RUNS = [
    ("A1", "15:11:02", "15:19:03"), ("A2", "15:26:37", "15:34:38"), ("A3", "15:42:12", "15:50:13"),
    ("B1", "16:03:01", "16:11:01"), ("B2", "16:25:32", "16:33:32"), ("B3", "16:40:53", "16:48:54"),
    ("C1", "17:06:33", "17:14:34"), ("C2", "17:23:06", "17:31:07"), ("C3", "17:38:41", "17:46:41"),
]

# (열 이름, PromQL)
SERIES = [
    ("rps_user", f'(sum(rate(http_server_requests_seconds_count{{{REQ}, job="user-service"}}[1m])) or vector(0))'),
    ("rps_file", f'(sum(rate(http_server_requests_seconds_count{{{REQ}, job="file-service"}}[1m])) or vector(0))'),
    ("err5xx_pct_user", f'100 * (sum(rate(http_server_requests_seconds_count{{{REQ}, job="user-service", status=~"5.."}}[1m])) or vector(0)) / sum(rate(http_server_requests_seconds_count{{{REQ}, job="user-service"}}[1m]))'),
    ("err5xx_pct_file", f'100 * (sum(rate(http_server_requests_seconds_count{{{REQ}, job="file-service", status=~"5.."}}[1m])) or vector(0)) / sum(rate(http_server_requests_seconds_count{{{REQ}, job="file-service"}}[1m]))'),
    ("p95_ms_user", f'1000 * histogram_quantile(0.95, sum by (le) (rate(http_server_requests_seconds_bucket{{{REQ}, job="user-service"}}[1m])))'),
    ("p95_ms_file", f'1000 * histogram_quantile(0.95, sum by (le) (rate(http_server_requests_seconds_bucket{{{REQ}, job="file-service"}}[1m])))'),
    ("user_cpu_cores", f'sum(rate(container_cpu_usage_seconds_total{{{USER_POD}, container!=""}}[1m]))'),
    ("user_cpu_pct_of_request", f'100 * sum(rate(container_cpu_usage_seconds_total{{{USER_POD}, container!=""}}[1m])) / sum(kube_pod_container_resource_requests{{{USER_POD}, resource="cpu"}})'),
    ("user_mem_mib", f'sum(container_memory_working_set_bytes{{{USER_POD}, container!=""}}) / 1048576'),
    ("hpa_desired", f'max(kube_horizontalpodautoscaler_status_desired_replicas{{{NS}, horizontalpodautoscaler=~"user-service.*"}})'),
    ("hpa_current", f'max(kube_horizontalpodautoscaler_status_current_replicas{{{NS}, horizontalpodautoscaler=~"user-service.*"}})'),
    ("user_ready_pods", f'max(kube_deployment_status_replicas_available{{{NS}, deployment="user-service"}})'),
]


def to_unix(s):
    return datetime.strptime(s, "%Y-%m-%d %H:%M:%S").replace(tzinfo=KST).timestamp()


def query_range(q, start, end, step):
    params = {"query": q, "start": f"{start:.0f}", "end": f"{end:.0f}", "step": str(step)}
    url = PROM + "/query_range?" + urllib.parse.urlencode(params)
    out = subprocess.run(["kubectl", "get", "--raw", url], capture_output=True, text=True, check=True)
    data = json.loads(out.stdout)
    if data.get("status") != "success":
        raise RuntimeError(data)
    res = data["data"]["result"]
    return {float(t): v for t, v in res[0]["values"]} if res else {}


def run_label(t):
    hms = datetime.fromtimestamp(t, KST).strftime("%H:%M:%S")
    for name, a, b in RUNS:
        if a <= hms <= b:
            return name
    return ""


def fmt(v):
    if v is None or v in ("NaN", "+Inf", "-Inf"):
        return ""
    return f"{float(v):.3f}".rstrip("0").rstrip(".")


def main():
    start, end = to_unix(START), to_unix(END)
    cols = {}
    for name, q in SERIES:
        cols[name] = query_range(q, start, end, STEP)
        print(f"{name}: {len(cols[name])}점", file=sys.stderr)
    print("time_kst,run," + ",".join(n for n, _ in SERIES))
    t = start
    while t <= end:
        row = [datetime.fromtimestamp(t, KST).strftime("%Y-%m-%d %H:%M:%S"), run_label(t)]
        row += [fmt(cols[n].get(t)) for n, _ in SERIES]
        print(",".join(row))
        t += STEP


if __name__ == "__main__":
    main()
