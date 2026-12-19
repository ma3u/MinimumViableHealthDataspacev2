#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# The EDC 1.0 schema on Azure: Flyway, once per component (#930)
# =============================================================================
#   run-edc-migrations.sh <controlplane|identityhub|issuerservice|all>
#
# Since 1.0.0 an EDC runtime creates no tables: the Schema Bootstrapper and
# edc.sql.schema.autocreate are gone (Connector #6339, IdentityHub #1347).
# Each component has a migration image with its Flyway scripts,
# ghcr.io/eclipse-edc/<component>-migrations:<EDC version>, which applies them
# and exits 0. The Flexible Server is reached only from inside the Container
# Apps environment, so this runs it as a one-shot job, mvhd-edc-migrate-<x>,
# against <x>${EDC_DB_SUFFIX}, as the server admin the apps use too.
#
# Run it after create-edc-v1-databases.sh (workflow edc-v1-databases.yml) and
# before `migrate-edc-to-v1.sh app <x>`. Running it again is a no-op: Flyway
# applies only the scripts the database does not have yet. A database that
# holds an RC schema has no Flyway history, and the job fails there: EDC ships
# no migration from the RCs, so 1.0.0 starts on a new database set.
#
# Needs: az (logged in, Container Apps Contributor), python3 with PyYAML.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=env.sh
source "${SCRIPT_DIR}/env.sh"

EDC_MIGRATIONS_VERSION="${EDC_MIGRATIONS_VERSION:-1.0.0}"

case "${1:-}" in
  controlplane | identityhub | issuerservice) COMPONENTS=("$1") ;;
  all) COMPONENTS=(controlplane identityhub issuerservice) ;;
  *) sed -n '13p' "$0"; exit 2 ;;
esac

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
ENV_ID=$(az containerapp env show -n "$ACA_ENV" -g "$RG" --query id -o tsv)
PG_PW=$(pg_admin_password)
[ -n "$PG_PW" ] || { err "no Flexible Server admin password (see env.sh pg_admin_password)"; exit 1; }

migrate() {
  local component="$1" job="mvhd-edc-migrate-$1" db="$1${EDC_DB_SUFFIX}" exec_name status ws
  log "${component}: Flyway ${EDC_MIGRATIONS_VERSION} on ${db}"
  COMPONENT="$component" DB="$db" VERSION="$EDC_MIGRATIONS_VERSION" ENV_ID="$ENV_ID" \
    LOCATION="$LOCATION" PG_HOST="$PG_HOST" PG_PORT="$PG_PORT" PG_SSLMODE="$PG_SSLMODE" \
    PG_ADMIN="$PG_ADMIN" PG_PW="$PG_PW" python3 - "${work}/job.yaml" <<'PY'
import os, sys, yaml
e = os.environ
url = f"jdbc:postgresql://{e['PG_HOST']}:{e['PG_PORT']}/{e['DB']}?sslmode={e['PG_SSLMODE']}"
doc = {"location": e["LOCATION"], "properties": {"environmentId": e["ENV_ID"],
  "configuration": {"triggerType": "Manual", "replicaTimeout": 600, "replicaRetryLimit": 0,
    "manualTriggerConfig": {"parallelism": 1, "replicaCompletionCount": 1},
    "secrets": [{"name": "pg-password", "value": e["PG_PW"]}]},
  "template": {"containers": [{"name": "migrate",
    "image": f"ghcr.io/eclipse-edc/{e['COMPONENT']}-migrations:{e['VERSION']}",
    "resources": {"cpu": 0.5, "memory": "1Gi"},
    "env": [{"name": "FLYWAY_URL", "value": url},
            {"name": "FLYWAY_USER", "value": e["PG_ADMIN"]},
            {"name": "FLYWAY_PASSWORD", "secretRef": "pg-password"}]}]}}}
yaml.safe_dump(doc, open(sys.argv[1], "w"), sort_keys=False)
PY
  if az containerapp job show -n "$job" -g "$RG" -o none 2>/dev/null; then
    az containerapp job update -n "$job" -g "$RG" --yaml "${work}/job.yaml" -o none
  else
    az containerapp job create -n "$job" -g "$RG" --yaml "${work}/job.yaml" -o none
  fi
  rm -f "${work}/job.yaml"

  exec_name=$(az containerapp job start -n "$job" -g "$RG" --query name -o tsv)
  status=Pending
  for _ in $(seq 1 60); do
    status=$(az containerapp job execution show -n "$job" -g "$RG" \
      --job-execution-name "$exec_name" --query properties.status -o tsv 2>/dev/null || echo Pending)
    case "$status" in Succeeded | Failed | Stopped) break ;; esac
    sleep 10
  done

  # Flyway's own lines, from Log Analytics (they arrive a minute or two late).
  ws=$(az containerapp env show -n "$ACA_ENV" -g "$RG" \
    --query properties.appLogsConfiguration.logAnalyticsConfiguration.customerId -o tsv 2>/dev/null || true)
  if [ -n "$ws" ] && [ "${SKIP_LOGS:-}" != 1 ]; then
    sleep 90
    az monitor log-analytics query -w "$ws" --analytics-query \
      "ContainerAppConsoleLogs_CL | where ContainerGroupName_s startswith '${exec_name}' | order by TimeGenerated asc | project Log_s" \
      -o tsv 2>&1 | sed 's/\tPrimaryResult$//' | head -60
  fi
  [ "$status" = Succeeded ] || { err "${job} execution ${exec_name}: ${status}"; return 1; }
  ok "${db} is at the ${EDC_MIGRATIONS_VERSION} schema (${exec_name})"
}

for c in "${COMPONENTS[@]}"; do migrate "$c"; done
unset PG_PW
