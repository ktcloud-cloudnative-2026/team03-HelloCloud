#!/usr/bin/env bash
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# 실제 이미지 없이도 CI 종류에 관계없이 배포 설정을 검사합니다.
for app in user-service file-service chat-service web board-service calendar-service notification-service document-service meeting-service meeting-worker; do
  if [[ "$app" == *-service || "$app" == meeting-worker ]]; then
    CHART="$DEPLOY_DIR/charts/spring-service"
  else
    CHART="$DEPLOY_DIR/charts/web"
  fi
  environments=(dev prod)
  if [[ "$app" == board-service || "$app" == calendar-service || "$app" == notification-service || "$app" == document-service || "$app" == meeting-service || "$app" == meeting-worker ]]; then
    environments=(dev)
  fi
  for environment in "${environments[@]}"; do
    args=(
      --namespace "ideaconnection-$environment"
      -f "$DEPLOY_DIR/values/$app/values.yaml"
      -f "$DEPLOY_DIR/values/$app/values-$environment.yaml"
      --set-string "image.repository=example.invalid/hellocloud/$app"
      --set-string image.tag=0000000
    )
    helm lint "$CHART" --strict "${args[@]}"
    if [[ -n "${HELM_RENDER_OUTPUT_DIR:-}" ]]; then
      mkdir -p "$HELM_RENDER_OUTPUT_DIR"
      helm template "$app" "$CHART" "${args[@]}" > "$HELM_RENDER_OUTPUT_DIR/$app-$environment.yaml"
    else
      helm template "$app" "$CHART" "${args[@]}"
    fi
  done

  if helm template "$app" "$CHART" >/dev/null 2>&1; then
    echo '오류: 이미지 주소·태그 없이 렌더링되었습니다.' >&2
    exit 1
  fi

  if helm template "$app" "$CHART" \
    -f "$DEPLOY_DIR/values/$app/values.yaml" \
    -f "$DEPLOY_DIR/values/$app/values-dev.yaml" \
    --set-string 'image.tag=' >/dev/null 2>&1; then
    echo '오류: 배포 이미지 태그 없이 렌더링되었습니다.' >&2
    exit 1
  fi
done

# 일반 서비스 검사와 별도로 file-service 카나리 구성을 렌더링합니다.
canary_args=(
  --namespace ideaconnection-dev
  -f "$DEPLOY_DIR/values/file-service/values.yaml"
  -f "$DEPLOY_DIR/values/file-service/values-dev.yaml"
  -f "$DEPLOY_DIR/values/file-service/values-canary-dev.yaml"
  --set-string image.repository=example.invalid/hellocloud/file-service
  --set-string image.tag=0000000
)
canary_chart="$DEPLOY_DIR/charts/spring-service"
helm lint "$canary_chart" --strict "${canary_args[@]}"
if [[ -n "${HELM_RENDER_OUTPUT_DIR:-}" ]]; then
  helm template file-service-canary-test "$canary_chart" "${canary_args[@]}" \
    > "$HELM_RENDER_OUTPUT_DIR/file-service-canary-test-dev.yaml"
else
  helm template file-service-canary-test "$canary_chart" "${canary_args[@]}"
fi
