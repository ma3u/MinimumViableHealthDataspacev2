#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# Show status of all Azure services and endpoints.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/env.sh"

echo ""
echo "╔══════════════════════════════════════════════════════════════════╗"
echo "║          MVHD Azure Deployment Status                          ║"
echo "╚══════════════════════════════════════════════════════════════════╝"
echo ""

# ── Resource group ───────────────────────────────────────────────────────────
RG_STATE=$(az group show --name "$RG" --query "properties.provisioningState" -o tsv 2>/dev/null || echo "NOT FOUND")
echo "Resource Group: ${RG} [${RG_STATE}]"
echo ""

if [[ "$RG_STATE" == "NOT FOUND" ]]; then
  err "Resource group ${RG} does not exist. Run 01-foundation.sh first."
  exit 1
fi

# ── Container Apps ───────────────────────────────────────────────────────────
echo "── Container Apps ─────────────────────────────────────────────────"
printf "%-25s %-10s %-8s %s\n" "NAME" "STATUS" "INGRESS" "FQDN"
printf "%-25s %-10s %-8s %s\n" "────" "──────" "───────" "────"

ALL_APPS=(
  "$NEO4J_APP" "$NEO4J_PROXY_APP" "$UI_APP" "$KEYCLOAK_APP"
  "$VAULT_APP" "$NATS_APP" "$CONTROLPLANE_APP" "$SIGLET_APP"
  "$IDENTITYHUB_APP" "$ISSUER_APP" "$MATCHBOX_APP"
)

for app in "${ALL_APPS[@]}"; do
  INFO=$(az containerapp show --name "$app" --resource-group "$RG" \
    --query "{status:properties.runningStatus, ingress:properties.configuration.ingress.external, fqdn:properties.configuration.ingress.fqdn}" \
    -o json 2>/dev/null || echo '{"status":"NOT FOUND","ingress":null,"fqdn":""}')
  STATUS=$(echo "$INFO" | jq -r '.status // "unknown"')
  INGRESS=$(echo "$INFO" | jq -r 'if .ingress == true then "ext" elif .ingress == false then "int" else "—" end')
  FQDN=$(echo "$INFO" | jq -r '.fqdn // "—"')
  printf "%-25s %-10s %-8s %s\n" "$app" "$STATUS" "$INGRESS" "$FQDN"
done

echo ""

# ── ACA Jobs ─────────────────────────────────────────────────────────────────
echo "── ACA Jobs ───────────────────────────────────────────────────────"
printf "%-25s %-15s %s\n" "NAME" "LAST STATUS" "LAST RUN"
printf "%-25s %-15s %s\n" "────" "───────────" "────────"

ALL_JOBS=("$NEO4J_SEED_JOB" "$VAULT_BOOTSTRAP_JOB" "$FHIR_LOADER_JOB")
for job in "${ALL_JOBS[@]}"; do
  EXEC=$(az containerapp job execution list --name "$job" --resource-group "$RG" \
    --query "[-1:].{status:properties.status, start:properties.startTime}" \
    -o json 2>/dev/null || echo '[]')
  LAST_STATUS=$(echo "$EXEC" | jq -r '.[0].status // "never run"')
  LAST_START=$(echo "$EXEC" | jq -r '.[0].start // "—"')
  printf "%-25s %-15s %s\n" "$job" "$LAST_STATUS" "$LAST_START"
done

echo ""

# ── PostgreSQL ───────────────────────────────────────────────────────────────
echo "── PostgreSQL ─────────────────────────────────────────────────────"
PG_STATE=$(az postgres flexible-server show --resource-group "$RG" --name "$PG_SERVER" \
  --query "state" -o tsv 2>/dev/null || echo "NOT FOUND")
echo "  ${PG_SERVER}: ${PG_STATE}"
echo "  Host: ${PG_SERVER}.postgres.database.azure.com"
echo "  Databases: ${PG_DATABASES[*]}"
echo ""

# ── Public endpoints ─────────────────────────────────────────────────────────
eval "$(get_aca_fqdns)" 2>/dev/null || true
echo "── Public Endpoints ───────────────────────────────────────────────"
if [[ -n "${UI_PUBLIC_URL:-}" ]]; then
  echo "  UI:       ${UI_PUBLIC_URL}"
  echo "  Keycloak: ${KEYCLOAK_PUBLIC_URL}"
  echo "  GitHub:   https://ma3u.github.io/MinimumViableHealthDataspacev2/"
else
  echo "  (ACA environment not ready — FQDNs unavailable)"
fi
echo ""

# ── Neo4j node count ─────────────────────────────────────────────────────────
# Through cypher-shell inside the container, over Bolt. The POST to
# ${NEO4J_HTTP_URL}:7474/db/neo4j/tx/commit that used to sit here could never
# answer: mvhd-neo4j has TCP ingress with targetPort and exposedPort 7687 and
# no additionalPortMappings, so the transactional HTTP API is not served, and
# the internal ingress is not reachable from a workstation on any port either.
# This section therefore printed "(Neo4j not reachable from this network)"
# every single time (issue #205).
#
# `az containerapp exec` needs a TTY — headless it dies inside the CLI with
# `termios.error: (25, 'Inappropriate ioctl for device')`, the same limitation
# 06-post-deploy.sh and 11-claude-federation.sh document. Say so rather than
# print a wrong number.
echo "── Neo4j Graph ────────────────────────────────────────────────────"
if [[ ! -t 0 ]]; then
  echo "  (no TTY: 'az containerapp exec' cannot run here — skipped)"
else
  # exec has to be told which revision to enter. It defaults to the latest,
  # and the latest is not reliably the one serving: measured 2026-09-26,
  # mvhd-neo4j--0000166 held 100% of the traffic in ActivationFailed with zero
  # replicas while mvhd-neo4j--0000001 ran the database, and exec answered
  # "Could not find a replica for this app". Walk the active revisions and
  # take the first that has one running. minReplicas is 0, so having none at
  # all is an ordinary state and worth saying rather than calling an error.
  NEO4J_REV=""
  NEO4J_REPLICA=""
  while read -r rev; do
    [[ -z "$rev" ]] && continue
    NEO4J_REPLICA=$(az containerapp replica list \
      --name "$NEO4J_APP" --resource-group "$RG" --revision "$rev" \
      --query "[?properties.runningState=='Running'] | [0].name" -o tsv 2>/dev/null || echo "")
    if [[ -n "$NEO4J_REPLICA" && "$NEO4J_REPLICA" != "None" ]]; then
      NEO4J_REV="$rev"
      break
    fi
  done < <(az containerapp revision list --name "$NEO4J_APP" --resource-group "$RG" \
             --query "[?properties.active].name" -o tsv 2>/dev/null || true)

  if [[ -z "$NEO4J_REV" ]]; then
    echo "  (no running replica — scaled to zero, or the active revision failed to activate)"
  else
    # exec wraps the output in terminal chrome, so carry a marker through the
    # query and pull the number out of that rather than expecting a bare line.
    # 2>&1, not 2>/dev/null: which stream the CLI relays the container's output
    # on is not stable — from this script it lands on stderr, and discarding it
    # printed "Neo4j did not answer" over a query that had just succeeded.
    RESULT=$(az containerapp exec \
      --name "$NEO4J_APP" --resource-group "$RG" \
      --revision "$NEO4J_REV" --replica "$NEO4J_REPLICA" \
      --command "cypher-shell -a bolt://localhost:7687 -u ${NEO4J_USER} -p $(neo4j_password) --non-interactive --format plain \"MATCH (n) RETURN 'NODECOUNT=' + toString(count(n)) AS c\"" \
      2>&1 || echo "")
    TOTAL=$(printf '%s' "$RESULT" | sed -n 's/.*NODECOUNT=\([0-9][0-9]*\).*/\1/p' | head -1)
    if [[ -n "$TOTAL" ]]; then
      echo "  Total nodes: ${TOTAL}  (revision ${NEO4J_REV})"
    else
      echo "  (Neo4j did not answer on ${NEO4J_REV} — check the app's logs)"
    fi
  fi
fi
echo ""

echo "══════════════════════════════════════════════════════════════════"
