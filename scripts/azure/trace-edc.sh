#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# Traces every hop of a negotiation on Azure (#1430, ADR-111)
# =============================================================================
#   trace-edc.sh check   what each EDC app runs with now, change nothing
#   trace-edc.sh on      load the OpenTelemetry Java agent in the control plane,
#                        IdentityHub and IssuerService; traces only, to the
#                        collector in mvhd-observability (Tempo)
#   trace-edc.sh off     remove it again
#
# The agent is in the image (runtimes/edc/Dockerfile) and idle until
# JDK_JAVA_OPTIONS names it. `on` refuses an app whose image was built before
# the agent was added, because a JVM told to load a jar that is not there does
# not start. Each switch is a new revision, so the app restarts and its DID
# and status-list caches start cold: that is the cold run of the runbook.
#
# It records outbound HTTP (STS, DID, presentation query, status list, DSP),
# JDBC and the Jetty server side, and the collector keeps every EDC trace
# while this is on (observability/azure/otelcol-config.yaml). Metrics and logs
# stay off: Log Analytics has the logs. Switch it off after the measurement;
# the agent costs memory and a few seconds of start-up.
#
# Runbook: docs/knowledge/runbooks/fewer-hops-rollout.md. Not during someone
# else's k6 run (ADR-092): each switch restarts the three apps.
#
# Needs: az (logged in, Container Apps Contributor), git (to read which
# commit an image tag was built from).
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
# shellcheck source=env.sh
source "${SCRIPT_DIR}/env.sh"

AGENT_JAR="/app/opentelemetry-javaagent.jar"
OTLP_ENDPOINT="${OTLP_ENDPOINT:-http://mvhd-observability:4318}"
APPS=("$CONTROLPLANE_APP" "$IDENTITYHUB_APP" "$ISSUER_APP")
OTEL_VARS=(JDK_JAVA_OPTIONS OTEL_SERVICE_NAME OTEL_EXPORTER_OTLP_ENDPOINT
  OTEL_EXPORTER_OTLP_PROTOCOL OTEL_TRACES_EXPORTER OTEL_METRICS_EXPORTER
  OTEL_LOGS_EXPORTER OTEL_RESOURCE_ATTRIBUTES)

service_name() {
  case "$1" in
    "$CONTROLPLANE_APP") echo edc-controlplane ;;
    "$IDENTITYHUB_APP") echo edc-identityhub ;;
    "$ISSUER_APP") echo edc-issuerservice ;;
  esac
}

image_of() {
  az containerapp show --name "$1" --resource-group "$RG" \
    --query "properties.template.containers[0].image" -o tsv
}

env_of() {
  az containerapp show --name "$1" --resource-group "$RG" \
    --query "properties.template.containers[0].env[?name=='$2'].value | [0]" -o tsv
}

# An image tag is <EDC version>-<12 characters of the commit> (push-edc1-images.sh).
# The agent is in it when that commit's Dockerfile adds it.
image_has_agent() {
  local tag rev
  tag="${1##*:}"
  rev="${tag##*-}"
  [[ "$rev" =~ ^[0-9a-f]{12}$ ]] || return 2
  git -C "$REPO_ROOT" cat-file -e "${rev}^{commit}" 2>/dev/null || return 2
  grep -q "opentelemetry-javaagent" \
    < <(git -C "$REPO_ROOT" show "${rev}:runtimes/edc/Dockerfile" 2>/dev/null)
}

wait_healthy() {
  local app="$1" rev state=""
  rev=$(az containerapp show --name "$app" --resource-group "$RG" \
    --query properties.latestRevisionName -o tsv)
  for _ in $(seq 1 40); do
    state=$(az containerapp revision show --name "$app" --resource-group "$RG" \
      --revision "$rev" --query properties.healthState -o tsv 2>/dev/null || echo "")
    [[ "$state" == Healthy ]] && { ok "${rev} Healthy"; return 0; }
    [[ "$state" == Unhealthy ]] && break
    sleep 15
  done
  err "${rev} is '${state:-unknown}'"
  return 1
}

cmd_check() {
  local app image agent
  for app in "${APPS[@]}"; do
    image=$(image_of "$app")
    if image_has_agent "$image"; then agent="agent in image"
    else
      case $? in
        2) agent="image commit not in this checkout (git fetch?)" ;;
        *) agent="no agent in image" ;;
      esac
    fi
    printf '%-20s %-48s %-28s tracing=%s\n' "$app" "${image##*/}" "$agent" \
      "$([[ "$(env_of "$app" JDK_JAVA_OPTIONS)" == *"$AGENT_JAR"* ]] && echo on || echo off)"
  done
}

cmd_on() {
  local app image
  for app in "${APPS[@]}"; do
    image=$(image_of "$app")
    if ! image_has_agent "$image"; then
      err "${app} runs ${image##*/}, built without the agent (or from a commit this checkout lacks)."
      err "Move it to a newer image first: push-edc1-images.sh build && push, then migrate-edc-to-v1.sh app <name>."
      exit 1
    fi
  done
  for app in "${APPS[@]}"; do
    log "Tracing on: ${app} -> ${OTLP_ENDPOINT}"
    az containerapp update --name "$app" --resource-group "$RG" \
      --set-env-vars \
      "JDK_JAVA_OPTIONS=-javaagent:${AGENT_JAR}" \
      "OTEL_SERVICE_NAME=$(service_name "$app")" \
      "OTEL_EXPORTER_OTLP_ENDPOINT=${OTLP_ENDPOINT}" \
      "OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf" \
      "OTEL_TRACES_EXPORTER=otlp" \
      "OTEL_METRICS_EXPORTER=none" \
      "OTEL_LOGS_EXPORTER=none" \
      "OTEL_RESOURCE_ATTRIBUTES=deployment.environment=azure" \
      -o none
    if ! wait_healthy "$app"; then
      err "Taking tracing off ${app} again"
      az containerapp update --name "$app" --resource-group "$RG" \
        --remove-env-vars "${OTEL_VARS[@]}" -o none
      wait_healthy "$app" || true
      exit 1
    fi
  done
  ok "Tracing on. Traces in Grafana > Explore > Tempo, service.name edc-*; switch off with: $0 off"
}

cmd_off() {
  local app
  for app in "${APPS[@]}"; do
    log "Tracing off: ${app}"
    az containerapp update --name "$app" --resource-group "$RG" \
      --remove-env-vars "${OTEL_VARS[@]}" -o none
    wait_healthy "$app"
  done
  ok "Tracing off on the three EDC apps"
}

case "${1:-}" in
  check) cmd_check ;;
  on) cmd_on ;;
  off) cmd_off ;;
  *) sed -n '13,18p' "$0"; exit 2 ;;
esac
