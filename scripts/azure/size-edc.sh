#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# Gives the Java EDC apps the size env.sh names (ADR-089, ADR-120), and the
# control plane its NATS workers per subscriber (EDC_CP_NATS_WORKERS, ADR-120).
# =============================================================================
#   size-edc.sh                 apply the sizes to the IssuerService, the
#                               IdentityHub and the control plane, in that
#                               order, one at a time
#   size-edc.sh <app> [<app>]   only these apps
#   size-edc.sh --check         show what the apps run with now, change nothing
#
# The IdentityHub takes EDC_IH_CPU and EDC_IH_MEMORY (env.sh), the same as the
# IssuerService unless set. #1430 measures it at 0.5 vCPU:
#   EDC_IH_CPU=0.5 EDC_IH_MEMORY=1Gi size-edc.sh mvhd-identityhub
# and `size-edc.sh mvhd-identityhub` puts it back.
#
# Container Apps bills what an app is given, not what it uses. Over seven days
# the three apps used 630 MiB of their 4 GiB and under 0.02 of their 2 vCPU
# (2026-11-11), so they go to 1 vCPU and 2 GiB between them.
#
# Two things can go wrong, and the script handles both:
#   - the heap: a JVM takes a quarter of the container's memory, so half the
#     container is half the heap. EDC_JVM_HEAP_OPTS goes into
#     JAVA_TOOL_OPTIONS next to what is there, and the ceiling stays;
#   - the start: a JVM starts slower on less CPU. If the new revision is not
#     healthy in ten minutes the app gets its old size back and the script
#     exits 1.
#
# Each app restarts once: no negotiation, no credential issuance, no k6 run.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=env.sh
source "${SCRIPT_DIR}/env.sh"

ALL_APPS=("$ISSUER_APP" "$IDENTITYHUB_APP" "$CONTROLPLANE_APP")

size_of() { # <app>: the cpu and memory env.sh names for it
  if [[ "$1" == "$CONTROLPLANE_APP" ]]; then
    echo "$EDC_CP_CPU $EDC_CP_MEMORY"
  elif [[ "$1" == "$IDENTITYHUB_APP" ]]; then
    echo "$EDC_IH_CPU $EDC_IH_MEMORY"
  else
    echo "$EDC_ID_CPU $EDC_ID_MEMORY"
  fi
}

# JAVA_TOOL_OPTIONS with our heap option in it once, and for the control plane
# its NATS worker count: what is there stays, an earlier -XX:MaxRAMPercentage
# and earlier worker settings go. Reads the app as $1 and the old value as $2.
# The words are split by read, not by an unquoted expansion: the control
# plane's options carry JSON lists, and a [ or * in one must not be matched
# against file names.
with_jvm_opts() {
  local app="$1" kept=() words=() word
  read -ra words <<<"$2"
  for word in ${words[@]+"${words[@]}"}; do
    case "$word" in
      -XX:MaxRAMPercentage=*) ;;
      -Dedc.nats.cn.subscriber.workers=* | -Dedc.nats.tp.subscriber.workers=*)
        [[ "$app" == "$CONTROLPLANE_APP" ]] || kept+=("$word") ;;
      *) kept+=("$word") ;;
    esac
  done
  kept+=("$EDC_JVM_HEAP_OPTS")
  if [[ "$app" == "$CONTROLPLANE_APP" ]]; then
    kept+=("-Dedc.nats.cn.subscriber.workers=${EDC_CP_NATS_WORKERS}"
      "-Dedc.nats.tp.subscriber.workers=${EDC_CP_NATS_WORKERS}")
  fi
  echo "${kept[*]}"
}

# The worker settings in a JAVA_TOOL_OPTIONS value, and nothing else of it.
workers_in() {
  local words=() word out=()
  read -ra words <<<"$1"
  for word in ${words[@]+"${words[@]}"}; do
    [[ "$word" == -Dedc.nats.??.subscriber.workers=* ]] && out+=("${word#-Dedc.nats.}")
  done
  if [[ ${#out[@]} -eq 0 ]]; then echo "not set, so one (the EDC default)"; else echo "${out[*]}"; fi
}

show() { # never prints JAVA_TOOL_OPTIONS itself, only whether the heap option is in it
  local app jto
  for app in "${ALL_APPS[@]}"; do
    az containerapp show --name "$app" --resource-group "$RG" --query "{
        app: name,
        cpu: properties.template.containers[0].resources.cpu,
        memory: properties.template.containers[0].resources.memory,
        latestRevision: properties.latestRevisionName}" -o json
    jto="$(az containerapp show --name "$app" --resource-group "$RG" \
      --query "properties.template.containers[0].env[?name=='JAVA_TOOL_OPTIONS'].value | [0]" -o tsv)"
    if [[ " $jto " == *" $EDC_JVM_HEAP_OPTS "* ]]; then
      echo "  heap option: $EDC_JVM_HEAP_OPTS"
    else
      echo "  heap option: not set (the JVM takes a quarter of the container)"
    fi
    if [[ "$app" == "$CONTROLPLANE_APP" ]]; then
      echo "  NATS workers: $(workers_in "$jto")"
    fi
  done
}

wait_healthy() { # <app>: 0 when the latest revision is Healthy within ten minutes
  local app="$1" latest health=""
  latest="$(az containerapp show --name "$app" --resource-group "$RG" \
    --query properties.latestRevisionName -o tsv)"
  for _ in $(seq 1 40); do
    health="$(az containerapp revision show --name "$app" --resource-group "$RG" \
      --revision "$latest" --query properties.healthState -o tsv)"
    [[ "$health" == Healthy ]] && { ok "$latest healthy"; return 0; }
    sleep 15
  done
  err "$latest is '$health' after 10 minutes"
  return 1
}

if [[ "${1:-}" == "--check" ]]; then
  show
  exit 0
fi

APPS=("$@")
[[ ${#APPS[@]} -gt 0 ]] || APPS=("${ALL_APPS[@]}")

for app in "${APPS[@]}"; do
  known=false
  for a in "${ALL_APPS[@]}"; do [[ "$a" == "$app" ]] && known=true; done
  if [[ "$known" != true ]]; then
    err "$app is not one of: ${ALL_APPS[*]}"
    exit 1
  fi

  read -r cpu memory <<<"$(size_of "$app")"
  old_cpu="$(az containerapp show --name "$app" --resource-group "$RG" \
    --query "properties.template.containers[0].resources.cpu" -o tsv)"
  old_memory="$(az containerapp show --name "$app" --resource-group "$RG" \
    --query "properties.template.containers[0].resources.memory" -o tsv)"
  old_jto="$(az containerapp show --name "$app" --resource-group "$RG" \
    --query "properties.template.containers[0].env[?name=='JAVA_TOOL_OPTIONS'].value | [0]" -o tsv)"
  if [[ -z "$old_cpu" || -z "$old_memory" ]]; then
    err "could not read the size of $app; nothing changed"
    exit 1
  fi

  log "Sizing $app: ${old_cpu} vCPU, ${old_memory} -> ${cpu} vCPU, ${memory}"
  # --set-env-vars merges, so every other variable stays.
  az containerapp update --name "$app" --resource-group "$RG" \
    --cpu "$cpu" --memory "$memory" \
    --set-env-vars "JAVA_TOOL_OPTIONS=$(with_jvm_opts "$app" "$old_jto")" \
    -o none

  if ! wait_healthy "$app"; then
    warn "Giving $app its old size and JVM options back: ${old_cpu} vCPU, ${old_memory}"
    az containerapp update --name "$app" --resource-group "$RG" \
      --cpu "$old_cpu" --memory "$old_memory" \
      --set-env-vars "JAVA_TOOL_OPTIONS=${old_jto}" -o none
    wait_healthy "$app" || err "$app is not healthy at its old size either"
    exit 1
  fi
done
show
