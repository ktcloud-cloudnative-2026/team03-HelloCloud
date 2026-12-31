#!/usr/bin/env python3
"""SC-05 Prometheus 시계열 추출 스크립트 (읽기 전용)."""

import argparse
import csv
import json
import math
import subprocess
import sys
import urllib.parse
from datetime import datetime, timedelta, timezone


KST = timezone(timedelta(hours=9))

PROM = (
    "/api/v1/namespaces/monitoring/services/"
    "monitoring-kube-prometheus-prometheus:9090/proxy/api/v1"
)

NS = 'namespace="ideaconnection-dev"'
API_URIS = "/api/users/me|/api/orgs|/api/files"

SERVICES = ("user-service", "file-service")


def parse_time(value):
    return datetime.strptime(
        value, "%Y-%m-%d %H:%M:%S"
    ).replace(tzinfo=KST).timestamp()


def build_queries():
    queries = {}

    for service in SERVICES:
        name = service.replace("-", "_")

        req = (
            NS
            + f',job="{service}",uri=~"{API_URIS}"'
        )

        # 일반 Deployment 파드만 집계한다.
        # 카나리 시험용 파드는 제외한다.
        pod = (
            NS
            + f',pod=~"{service}-[a-z0-9]+-[a-z0-9]+"'
        )

        total = pod + ',container!="",container!="POD"'
        app = total + ',container!="istio-proxy"'
        proxy = pod + ',container="istio-proxy"'

        rps = (
            f"sum(rate(http_server_requests_seconds_count"
            f"{{{req}}}[1m]))"
        )

        errors = (
            f"sum(rate(http_server_requests_seconds_count"
            f'{{{req},status=~"5.."}}[1m]))'
        )

        queries[f"{name}_rps"] = rps

        queries[f"{name}_p95_ms"] = (
            "1000 * histogram_quantile(0.95,"
            "sum by (le) (rate("
            f"http_server_requests_seconds_bucket{{{req}}}[1m]"
            ")))"
        )

        queries[f"{name}_5xx_pct"] = (
            f"100 * ({errors} or (0 * {rps})) / ({rps})"
        )

        for group, selector in (
            ("app", app),
            ("sidecar", proxy),
            ("total", total),
        ):
            queries[f"{name}_{group}_cpu_cores"] = (
                "sum(rate(container_cpu_usage_seconds_total"
                f"{{{selector}}}[1m]))"
            )

            queries[f"{name}_{group}_memory_mib"] = (
                "sum(container_memory_working_set_bytes"
                f"{{{selector}}}) / 1048576"
            )

        queries[f"{name}_ready_replicas"] = (
            "max(kube_deployment_status_replicas_available"
            f'{{{NS},deployment="{service}"}})'
        )

        queries[f"{name}_sidecar_ready"] = (
            "sum(max by (namespace,pod,container) ("
            f"kube_pod_container_status_ready{{{proxy}}} or "
            f"kube_pod_init_container_status_ready{{{proxy}}}"
            "))"
        )

    return queries


def query_range(query, start, end, step):
    params = {
        "query": query,
        "start": str(int(start)),
        "end": str(int(end)),
        "step": str(step),
    }

    url = PROM + "/query_range?" + urllib.parse.urlencode(params)

    result = subprocess.run(
        ["kubectl", "get", "--raw", url],
        text=True,
        capture_output=True,
        check=True,
        timeout=120,
    )

    data = json.loads(result.stdout)

    if data.get("status") != "success":
        raise RuntimeError(data)

    series = data["data"]["result"]

    if not series:
        return {}

    if len(series) != 1:
        raise RuntimeError("Unexpected multiple time series")

    return {
        int(float(timestamp)): value
        for timestamp, value in series[0]["values"]
    }


def format_value(value):
    if value is None:
        return ""

    number = float(value)

    if not math.isfinite(number):
        return ""

    return f"{number:.4f}"


def main():
    parser = argparse.ArgumentParser()

    parser.add_argument("--mesh", choices=["ON", "OFF"], required=True)
    parser.add_argument("--vus", type=int, choices=[50, 300], required=True)
    parser.add_argument("--round", type=int, choices=[1, 2, 3], required=True)
    parser.add_argument("--start", required=True)
    parser.add_argument("--end", required=True)
    parser.add_argument("--step", type=int, default=15)

    args = parser.parse_args()

    start = int(parse_time(args.start))
    end = int(parse_time(args.end))

    if end <= start:
        parser.error("end must be later than start")

    if args.step <= 0:
        parser.error("step must be positive")

    if end - start != 300:
        print(
            "WARNING: Measurement duration is not 300 seconds.",
            file=sys.stderr,
        )

    queries = build_queries()
    columns = {}

    for name, query in queries.items():
        columns[name] = query_range(
            query, start, end, args.step
        )

        print(
            f"{name}: {len(columns[name])} samples",
            file=sys.stderr,
        )

    fields = [
        "time_kst",
        "mesh",
        "vus",
        "round",
        "rate_window_inside_steady",
        *queries.keys(),
    ]

    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(fields)

    for timestamp in range(start, end + 1, args.step):
        time_kst = datetime.fromtimestamp(
            timestamp, KST
        ).strftime("%Y-%m-%d %H:%M:%S")

        # 1분 rate 계산 구간 전체가 본 측정에 포함되는지 표시한다.
        rate_inside = int(timestamp - 60 >= start)

        row = [
            time_kst,
            args.mesh,
            args.vus,
            args.round,
            rate_inside,
        ]

        for name in queries:
            row.append(
                format_value(columns[name].get(timestamp))
            )

        writer.writerow(row)


if __name__ == "__main__":
    main()