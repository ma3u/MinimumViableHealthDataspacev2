#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# Phase 26: check the database server's certificate, one service at a time (#442)
# =============================================================================
# `sslmode=require` encrypts but accepts any certificate. This moves the running
# services to the checked form env.sh now renders, each on its own, so that a
# failure costs one service and is undone at once.
#
#   26-postgres-tls.sh check            read-only: the firewall rules and how each service connects
#   26-postgres-tls.sh probe            one-shot job in the environment: psql with the full check, and
#                                       the source address of every connection the server sees now
#   26-postgres-tls.sh switch SERVICE   turn the check on, wait for Healthy, go back if it is not
#   26-postgres-tls.sh rollback SERVICE turn it off again
#
# SERVICE, in this order: dataplane siglet identityhub issuerservice
#   controlplane vault keycloak. Keycloak last: without it nobody signs in.
# CFM keeps its connection inside a config file, so its own script switches it:
#   CFM_AZURE_GO="mvhd-cfm-pmanager" 20-cfm-fork.sh apps    (then tmanager, agents)
# The neo4j-proxy has checked the certificate since #566.
#
# Healthy says a service started, not that it queried the database: after each
# switch, `probe` lists the connections it holds.
#
# `probe`, `switch` and `rollback` change Azure: Matthias's go per service and
# an `az login` first. Not during a load test: every switch restarts a service.
# =============================================================================
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODE="${1:-check}"
SERVICE="${2:-}"
[ "$MODE" = rollback ] && export PG_TLS_VERIFY=0
# shellcheck source=env.sh
source "${SCRIPT_DIR}/env.sh"
WAIT_STEPS="${WAIT_STEPS:-40}"
WAIT_SECONDS="${WAIT_SECONDS:-15}"
VAULT_PG_SECRET="vault-pg-url"
SERVICES=(dataplane siglet identityhub issuerservice controlplane vault keycloak)

app_of() {
  case "$1" in
    dataplane) echo "$DATAPLANE_APP" ;;
    siglet) echo "$SIGLET_APP" ;;
    identityhub) echo "$IDENTITYHUB_APP" ;;
    issuerservice) echo "$ISSUER_APP" ;;
    controlplane) echo "$CONTROLPLANE_APP" ;;
    vault) echo "$VAULT_APP" ;;
    keycloak) echo "$KEYCLOAK_APP" ;;
    *) err "unknown service '${1}'; one of: ${SERVICES[*]}"; return 2 ;;
  esac
}
tls_of() {
  case "$1" in
    vault) echo "$PG_TLS_LIBPQ" ;;
    siglet) echo "$PG_TLS_PLAIN" ;;
    *) echo "$PG_TLS_JDBC" ;;
  esac
}

# database_urls TLS: reads `az containerapp show -o json` on stdin and prints
# "container<TAB>variable<TAB>old URL<TAB>new URL" for every plain setting that
# is a URL to the server. Only the TLS parameters change; the rest of the URL,
# the live database name included, stays as it is.
database_urls() {
  PG_HOST="$PG_HOST" python3 -I -c '
import json, os, sys
tls, host = sys.argv[1], os.environ["PG_HOST"]
drop = ("sslmode=", "sslfactory=", "sslrootcert=")
for c in json.load(sys.stdin)["properties"]["template"]["containers"]:
    for e in c.get("env") or []:
        old = e.get("value") or ""
        if "://" not in old or host not in old:
            continue
        base, _, query = old.partition("?")
        keep = [p for p in query.split("&") if p and not p.startswith(drop)]
        print(c["name"], e["name"], old, base + "?" + "&".join(keep + [tls]), sep="\t")
' "$1"
}
# Only the TLS parameters of a URL, never anything else: Vault's URL holds the
# password.
tls_part() { grep -oE '[?&](sslmode|sslfactory|sslrootcert)=[^&]*' | cut -c2- | paste -sd '&' - || true; }
show() { az containerapp show --name "$1" --resource-group "$RG" -o json; }
latest_rev() { az containerapp show --name "$1" --resource-group "$RG" --query properties.latestRevisionName -o tsv; }

wait_healthy() {
  local app="$1" rev state="" bad=0
  rev="$(latest_rev "$app")"
  for _ in $(seq 1 "$WAIT_STEPS"); do
    state="$(az containerapp revision show --name "$app" --resource-group "$RG" --revision "$rev" \
      --query properties.healthState -o tsv 2>/dev/null || true)"
    # A starting revision can read Unhealthy once; three in a row is a verdict.
    case "$state" in Healthy) break ;; Unhealthy) bad=$((bad + 1)) ;; *) bad=0 ;; esac
    [ "$bad" -lt 3 ] || break
    sleep "$WAIT_SECONDS"
  done
  echo "  ${rev}: ${state:-unknown}"
  [ "$state" = Healthy ]
}

# set_env APP <<< "container<TAB>variable<TAB>value": all settings of a
# container in one update, so one new revision.
set_env() {
  local app="$1" container="" name value c n
  local -a pairs=()
  while IFS=$'\t' read -r c n value; do
    [ -n "$c" ] || continue
    [ -z "$container" ] || [ "$container" = "$c" ] ||
      { err "${app}: database URLs in two containers (${container}, ${c})"; return 1; }
    container="$c" name="$n"
    pairs+=("${name}=${value}")
  done
  [ "${#pairs[@]}" -gt 0 ] || { err "${app}: nothing to set"; return 1; }
  az containerapp update --name "$app" --resource-group "$RG" --container-name "$container" \
    --set-env-vars "${pairs[@]}" -o none
}

# Vault and its psql sidecar read one secret, which holds the password: it
# stays in a variable and is never printed. A changed secret starts no
# revision, so one is made.
set_vault_tls() {
  local tls="$1" old new
  old="$(az containerapp secret show --name "$VAULT_APP" --resource-group "$RG" \
    --secret-name "$VAULT_PG_SECRET" --query value -o tsv)"
  case "$old" in *"@${PG_HOST}:"*) ;; *) err "${VAULT_PG_SECRET} does not name ${PG_HOST}"; return 1 ;; esac
  new="${old%%\?*}?${tls}"
  az containerapp secret set --name "$VAULT_APP" --resource-group "$RG" \
    --secrets "${VAULT_PG_SECRET}=${new}" -o none
  az containerapp update --name "$VAULT_APP" --resource-group "$RG" \
    --revision-suffix "tls$(date -u +%m%d%H%M%S)" -o none
}

cmd_check() {
  local s app rows
  echo "Firewall rules on ${PG_FLEX_NAME} (0.0.0.0 admits every Azure customer, ADR-131):"
  az postgres flexible-server firewall-rule list --server-name "$PG_FLEX_NAME" --resource-group "$RG" \
    --query "[].{rule:name,start:startIpAddress,end:endIpAddress}" -o table
  echo ""
  echo "How each service connects:"
  for s in "${SERVICES[@]}"; do
    app="$(app_of "$s")"
    if [ "$s" = vault ]; then
      printf '  %-14s %s\n' "$s" "$(az containerapp secret show --name "$app" --resource-group "$RG" \
        --secret-name "$VAULT_PG_SECRET" --query value -o tsv | tls_part)"
      continue
    fi
    rows="$(show "$app" | database_urls "$(tls_of "$s")")"
    [ -n "$rows" ] || { printf '  %-14s no plain database URL found\n' "$s"; continue; }
    while IFS=$'\t' read -r _ name old _; do
      printf '  %-14s %s: %s\n' "$s" "$name" "$(tls_part <<<"$old")"
    done <<<"$rows"
  done
  echo "  neo4j-proxy    TASK_DB_SSL=require: checks certificate and name (task-db-config.ts)"
  echo "  cfm            in its config secrets; 20-cfm-fork.sh renders ${PG_TLS_PLAIN}"
}

cmd_probe() {
  # shellcheck source=dataplane/job-lib.sh
  source "${SCRIPT_DIR}/dataplane/job-lib.sh"
  DP_JOB_ENV="PGHOST=${PG_HOST}
PGPORT=${PG_PORT}
PGUSER=${PG_ADMIN}
PGDATABASE=postgres
PGSSLMODE=verify-full
PGSSLROOTCERT=system"
  DP_JOB_KV_SECRETS="PGPASSWORD=postgres-admin-password"
  export DP_JOB_ENV DP_JOB_KV_SECRETS
  dp_run_job mvhd-postgres-probe "docker.io/library/postgres:16-alpine" 180 ":" \
    probe-in-env.sh "${SCRIPT_DIR}/postgres/probe-in-env.sh"
}

change() {
  local app rows before
  app="$(app_of "$SERVICE")"
  if [ "$SERVICE" = vault ]; then
    before="$(az containerapp secret show --name "$app" --resource-group "$RG" \
      --secret-name "$VAULT_PG_SECRET" --query value -o tsv | tls_part)"
    [ -n "$before" ] || { err "could not read ${VAULT_PG_SECRET}"; exit 1; }
    if [ "$before" = "$PG_TLS_LIBPQ" ]; then ok "vault already has ${PG_TLS_LIBPQ}"; return 0; fi
    log "vault: ${before} -> ${PG_TLS_LIBPQ}"
    set_vault_tls "$PG_TLS_LIBPQ"
    if wait_healthy "$app"; then ok "vault"; return 0; fi
    err "vault is not healthy; going back to ${before}"
    set_vault_tls "$before"
  else
    rows="$(show "$app" | database_urls "$(tls_of "$SERVICE")")"
    [ -n "$rows" ] || { err "${app} has no plain database URL"; exit 1; }
    if awk -F'\t' '$3 != $4 {f = 1} END {exit f}' <<<"$rows"; then
      ok "${SERVICE} already has $(tls_of "$SERVICE")"
      return 0
    fi
    while IFS=$'\t' read -r _ name old new; do
      log "${SERVICE} ${name}: $(tls_part <<<"$old") -> $(tls_part <<<"$new")"
    done <<<"$rows"
    cut -f1,2,4 <<<"$rows" | set_env "$app"
    if wait_healthy "$app"; then ok "$SERVICE"; return 0; fi
    err "${SERVICE} is not healthy; going back"
    cut -f1,2,3 <<<"$rows" | set_env "$app"
  fi
  if wait_healthy "$app"; then
    err "${SERVICE} is back on its old setting and healthy; the check is NOT on"
  else
    err "${SERVICE} is still not healthy after going back: look at it now"
  fi
  err "  az containerapp logs show -n ${app} -g ${RG} --tail 80"
  exit 1
}

case "$MODE" in
  check | probe) ;;
  switch | rollback) app_of "$SERVICE" >/dev/null || exit 2 ;;
  *) sed -n '18,24p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
# Without this an expired login reads as "nothing found".
az account get-access-token --query expiresOn -o none 2>/dev/null || {
  err "az is not signed in, or its token expired: az login first"
  exit 2
}
case "$MODE" in
  check) cmd_check ;;
  probe) cmd_probe ;;
  *)
    change
    if [ "$SERVICE" = keycloak ]; then
      # Healthy is not enough for Keycloak: the authorize endpoint must reach
      # the database (CLAUDE.md, gotcha 7).
      "${SCRIPT_DIR}/check-keycloak-health.sh" "https://auth.${CUSTOM_DOMAIN}" edcv
    fi
    ;;
esac
