#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# A k6 run against the live hub from inside the Azure environment (#519).
# =============================================================================
#   run-load-test.sh <scenario> [testid]     smoke | load | stress | spike | soak | audited | contracts | contracts-stress | proxy | signin
#
# The run is the Container Apps job mvhd-load-test (load-tests/azure): its
# metrics go to mvhd-observability's Prometheus, so the whole run, k6 rows and
# server-side rows, shows on https://grafana.ehds.mabu.red. load-tests/run.sh
# remains the way to run k6 from the laptop.
#
# Variables: TIME_SCALE, ABORT_ON=failures, KC_USER/KC_PASSWORD (signin), YES=1
# (no question for stress, spike, soak or contracts-stress), WAIT=0 (do not wait
# for the end), K6_CPU/K6_MEMORY (the runner's size, 2.0/4Gi; 4.0/8Gi for a
# stress run, so k6 is never what limits it, #1451).
#
# While the job's execution runs, deploy-azure.yml waits (#571: a merge
# redeployed the UI and the proxy in the middle of a stress run; ADR-092). The
# execution is the signal, so nothing has to be set or cleared, WAIT=0 included:
# scripts/azure/hold-deploys.sh check shows what a deploy would see.
#
# The other way round, it refuses to start while a deploy is past its hold
# (hold-deploys.sh deploying): once at the start, and again right before the
# execution starts. A deploy still building will wait for the run instead.
# DEPLOY_CHECK=skip starts anyway, for when the GitHub API cannot be read.
#
# Sessions are forged here (8 hours valid) and handed to the job as a secret;
# nothing is printed. Jobs need the PIM role rol-ssg-prd-project_owner active:
# Container Apps Contributor has no Microsoft.App/jobs action.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
# shellcheck source=env.sh
source "${SCRIPT_DIR}/env.sh"

SCENARIO="${1:-}"
case "$SCENARIO" in
  smoke | load | stress | spike | soak | audited | contracts | contracts-stress | proxy | signin) ;;
  *) sed -n '13,21p' "$0"; exit 64 ;;
esac
TESTID="${2:-$(date -u +%Y%m%d-%H%M)-${SCENARIO}-aca}"
JOB="mvhd-load-test"
BASE_URL="https://${CUSTOM_DOMAIN}"
GRAFANA_URL="https://grafana.${CUSTOM_DOMAIN}"

case "$SCENARIO" in
  stress | spike | soak | contracts-stress)
    if [[ "${YES:-}" != 1 ]]; then
      echo "$SCENARIO scales the live apps out and costs money (ADR-053: inside office hours, announced)."
      read -r -p "Continue? [y/N] " answer
      [[ "$answer" == y ]] || exit 1
    fi ;;
esac

refuse_during_deploy() {
  if [[ "${DEPLOY_CHECK:-on}" == skip ]]; then
    warn "DEPLOY_CHECK=skip: not checking for a deploy in progress"
    return 0
  fi
  local out rc=0
  out="$(cd "$REPO_ROOT" && "${SCRIPT_DIR}/hold-deploys.sh" deploying)" || rc=$?
  case "$rc" in
    0) return 0 ;;
    3)
      err "a deploy is replacing the UI and the proxy; start the run when it has finished:"
      echo "$out" >&2
      exit 1
      ;;
    *)
      err "could not check for a deploy in progress (gh signed in?); DEPLOY_CHECK=skip starts anyway"
      exit 1
      ;;
  esac
}
refuse_during_deploy

TAG="$(git -C "$REPO_ROOT" log -1 --format=%h -- load-tests)"
IMAGE="${ACR_LOGIN_SERVER}/mvhd-k6:${TAG}"
if ! az acr repository show-tags --name "$ACR_NAME" --repository mvhd-k6 -o tsv 2>/dev/null | grep -qx "$TAG"; then
  log "Building $IMAGE"
  az acr build --registry "$ACR_NAME" --image "mvhd-k6:${TAG}" \
    --file "${REPO_ROOT}/load-tests/azure/Dockerfile" "${REPO_ROOT}/load-tests" --no-logs -o none
fi

SESSIONS_FILE="$(mktemp)"
SPEC="$(mktemp)"
trap 'rm -f "$SESSIONS_FILE" "$SPEC"' EXIT
if [[ "$SCENARIO" != signin ]]; then
  log "Forging sessions"
  NEXTAUTH_SECRET="$(az containerapp secret show --name "$UI_APP" --resource-group "$RG" \
    --secret-name nextauth-secret --query value -o tsv)"
  NEXTAUTH_SECRET="$NEXTAUTH_SECRET" COOKIE_NAME="__Secure-next-auth.session-token" \
    SESSIONS="$SESSIONS_FILE" "${REPO_ROOT}/load-tests/forge-sessions.sh" >/dev/null
  unset NEXTAUTH_SECRET
else
  echo '{}' > "$SESSIONS_FILE"
fi

ENV_ID="$(az containerapp env show --name "$ACA_ENV" --resource-group "$RG" --query id -o tsv)"
ACR_PASSWORD="$(az acr credential show --name "$ACR_NAME" --query 'passwords[0].value' -o tsv)"
# The job, as YAML (flags cannot express every field). Secrets are written to
# the temporary file only, which the trap removes.
export SCENARIO TESTID BASE_URL ENV_ID IMAGE ACR_PASSWORD ACR_NAME ACR_LOGIN_SERVER LOCATION NEO4J_PROXY_APP CONTROLPLANE_APP
export K6_CPU="${K6_CPU:-2.0}" K6_MEMORY="${K6_MEMORY:-4Gi}"
export TIME_SCALE="${TIME_SCALE:-1}" ABORT_ON="${ABORT_ON:-}" KC_USER="${KC_USER:-researcher}"
export KC_PASSWORD="${KC_PASSWORD:-${KC_USER}}"
python3 - "$SPEC" "$SESSIONS_FILE" <<'PY'
import json, os, sys
spec_path, sessions_path = sys.argv[1], sys.argv[2]
e = os.environ
env = {
    "SCENARIO": e["SCENARIO"], "TESTID": e["TESTID"], "BASE_URL": e["BASE_URL"],
    "PROXY_URL": "http://" + e["NEO4J_PROXY_APP"], "TIME_SCALE": e["TIME_SCALE"],
    # the compose name `controlplane` does not resolve here (docs/gotchas.md, 2026-11-11)
    "DSP_ADDRESS": "http://" + e["CONTROLPLANE_APP"] + ":8082/api/dsp",
    "ABORT_ON": e["ABORT_ON"], "KC_USER": e["KC_USER"],
    "K6_PROMETHEUS_RW_SERVER_URL": "http://mvhd-observability:9090/api/v1/write",
}
spec = {
    "location": e["LOCATION"],
    "properties": {
        "environmentId": e["ENV_ID"],
        "configuration": {
            "triggerType": "Manual",
            "replicaTimeout": 10800,
            "replicaRetryLimit": 0,
            "manualTriggerConfig": {"parallelism": 1, "replicaCompletionCount": 1},
            "registries": [{"server": e["ACR_LOGIN_SERVER"], "username": e["ACR_NAME"],
                            "passwordSecretRef": "acr-password"}],
            "secrets": [
                {"name": "acr-password", "value": e["ACR_PASSWORD"]},
                {"name": "sessions-json", "value": open(sessions_path).read()},
                {"name": "kc-password", "value": e["KC_PASSWORD"]},
            ],
        },
        "template": {"containers": [{
            "name": "k6", "image": e["IMAGE"],
            "resources": {"cpu": float(e["K6_CPU"]), "memory": e["K6_MEMORY"]},
            "env": [{"name": k, "value": v} for k, v in env.items()]
                   + [{"name": "SESSIONS_JSON", "secretRef": "sessions-json"},
                      {"name": "KC_PASSWORD", "secretRef": "kc-password"}],
        }]},
    },
}
json.dump(spec, open(spec_path, "w"))
PY
unset ACR_PASSWORD KC_PASSWORD
if az containerapp job show --name "$JOB" --resource-group "$RG" --query name -o tsv >/dev/null 2>&1; then
  log "Updating job $JOB"
  az containerapp job update --name "$JOB" --resource-group "$RG" --yaml "$SPEC" -o none
else
  log "Creating job $JOB"
  az containerapp job create --name "$JOB" --resource-group "$RG" --yaml "$SPEC" -o none
fi
rm -f "$SPEC" "$SESSIONS_FILE"

refuse_during_deploy
log "Starting $SCENARIO, testid $TESTID, runner ${K6_CPU} vCPU / ${K6_MEMORY}"
EXECUTION="$(az containerapp job start --name "$JOB" --resource-group "$RG" --query name -o tsv)"
ok "execution $EXECUTION; deploys wait while it runs"
echo "Watch: ${GRAFANA_URL}/d/mvhd-load-test/load-and-stress-test?var-testid=${TESTID}&from=now-30m&to=now&refresh=10s"
[[ "${WAIT:-1}" == 1 ]] || exit 0

while true; do
  state="$(az containerapp job execution show --name "$JOB" --resource-group "$RG" \
    --job-execution-name "$EXECUTION" --query properties.status -o tsv)"
  case "$state" in
    Succeeded) ok "$EXECUTION succeeded (k6 thresholds held)"; exit 0 ;;
    Failed) warn "$EXECUTION failed: k6 exits non-zero when a threshold is crossed; read the run on Grafana"; exit 1 ;;
    Stopped | Degraded) warn "$EXECUTION $state"; exit 1 ;;
  esac
  sleep 30
done
