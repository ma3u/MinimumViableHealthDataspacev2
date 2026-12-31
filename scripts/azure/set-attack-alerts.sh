#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# Alerts for attacks on the hub (#586): password guessing, a search through the
# API, a hidden file that was served.
# =============================================================================
#   set-attack-alerts.sh check [days]   run each rule over the last days (default 7)
#                                       and say when it would have fired; changes nothing
#   set-attack-alerts.sh apply          create or update the three rules
#   set-attack-alerts.sh remove         delete them
#
# Each rule looks at the last 30 minutes every 15 minutes and mails the action
# group `mvhd-ops`, which set-cost-guards.sh creates.
#
# 1. mvhd-signin-failures: more than 15 failed sign-ins with a password,
#    unknown names included. The lockout (wire-keycloak-lockout.sh) counts per
#    account, so it does not see somebody who tries one password on many names.
#    The health probe asks for a client that does not exist; that is another
#    error and does not count.
# 2. mvhd-api-search: more than 200 different API addresses refused (401, 403
#    or 404). That is what trying out other people's record numbers looks like.
#    Different addresses, not requests: a load test repeats a few refused calls
#    thousands of times. The limit has to stay above our own Demo Smoke, which
#    calls every route once without a session: 123 addresses on 2026-12-31,
#    with 112 routes. At the first limit of 60 that run set the alert off.
# 3. mvhd-hidden-file-served: a request for a file such as .env or .git/config
#    was answered with 2xx. Scanners ask for them every day and get a 404, so
#    the question alone alerts nobody; `check` counts it.
#
# The TLS proxy logs no query, no header and only the network part of an
# address (services/tls-proxy/Caddyfile), so no rule names a visitor.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=env.sh
source "${SCRIPT_DIR}/env.sh"

MODE="${1:-}"
DAYS="${2:-7}"
case "$MODE" in check | apply | remove) ;; *) sed -n '14,17p' "$0"; exit 64 ;; esac
[[ "$DAYS" =~ ^[1-9][0-9]?$ ]] || { err "days must be a number from 1 to 99"; exit 64; }

RULES=(mvhd-signin-failures mvhd-api-search mvhd-hidden-file-served)

# One line per request that came through the TLS proxy.
REQUESTS='ContainerInstanceLog_CL | where Message has "handled request" | extend r = parse_json(Message) | extend Host = tostring(r.request.host), Path = tostring(r.request.uri), Status = toint(r.status)'
HIDDEN='Path matches regex @"(?i)(^|/)\.(env|git|svn|aws|ssh|docker|npmrc|htaccess|htpasswd)([./_~-]|$)|/etc/passwd|\.(sql|bak|pem|key|dump|sqlite|tfstate)$"'

# The rule's query. A second argument is added to the grouping, so `check`
# reads the same query in slices of 30 minutes.
query_of() {
  local slice="${2:-}"
  case "$1" in
    mvhd-signin-failures)
      echo "ContainerAppConsoleLogs_CL | where ContainerAppName_s == \"${KEYCLOAK_APP}\" and Log_s has \"LOGIN_ERROR\" and Log_s has_any (\"user_not_found\", \"invalid_user_credentials\", \"user_temporarily_disabled\", \"user_disabled\") | summarize Found = count() by Where = ContainerAppName_s${slice} | where Found > 15"
      ;;
    mvhd-api-search)
      echo "${REQUESTS} | where Path startswith \"/api/\" and Status in (401, 403, 404) | summarize Found = dcount(Path) by Where = Host${slice} | where Found > 200"
      ;;
    mvhd-hidden-file-served)
      echo "${REQUESTS} | where Status between (200 .. 299) and ${HIDDEN} | summarize Found = count() by Where = Host${slice} | where Found > 0"
      ;;
  esac
}

describe() {
  case "$1" in
    mvhd-signin-failures) echo "More than 15 failed password sign-ins in 30 minutes." ;;
    mvhd-api-search) echo "More than 200 different API addresses refused in 30 minutes." ;;
    mvhd-hidden-file-served) echo "A hidden file such as .env was answered with 2xx." ;;
  esac
}

severity() { case "$1" in mvhd-hidden-file-served) echo 1 ;; *) echo 2 ;; esac; }

if [[ "$MODE" == check ]]; then
  WORKSPACE="$(az monitor log-analytics workspace show -g "$RG" -n "$LAW_NAME" --query customerId -o tsv)"
  ask() { az monitor log-analytics query -w "$WORKSPACE" --timespan "P${DAYS}D" --analytics-query "$1" -o json; }
  failed=0
  for rule in "${RULES[@]}"; do
    # Not in the condition of an `if`: a query that fails must not read as "quiet".
    if ! rows="$(ask "$(query_of "$rule" ", Slice = bin(TimeGenerated, 30m)") | order by Slice asc")"; then
      err "${rule}: the query failed"
      failed=1
      continue
    fi
    echo "${rule}: would have fired in $(jq length <<<"$rows") slices of 30 minutes in ${DAYS} days"
    jq -r '.[] | "  \(.Slice[0:16])Z  \(.Where)  \(.Found)"' <<<"$rows"
  done
  if rows="$(ask "${REQUESTS} | where ${HIDDEN} | summarize Asked = count(), Served = countif(Status between (200 .. 299)) by Day = format_datetime(TimeGenerated, 'yyyy-MM-dd'), Where = Host | order by Day asc")"; then
    echo "requests for hidden files, for information:"
    jq -r '.[] | "  \(.Day)  \(.Where)  asked \(.Asked)  served \(.Served)"' <<<"$rows"
  else
    err "the count of hidden files failed"
    failed=1
  fi
  exit "$failed"
fi

SUB_ID="$(az account show --query id -o tsv)"
RG_ID="/subscriptions/${SUB_ID}/resourceGroups/${RG}"
rule_url() { echo "https://management.azure.com${RG_ID}/providers/Microsoft.Insights/scheduledQueryRules/$1?api-version=2023-03-15-preview"; }

if [[ "$MODE" == remove ]]; then
  for rule in "${RULES[@]}"; do
    az rest --method delete --url "$(rule_url "$rule")" -o none
    ok "${rule} removed"
  done
  exit 0
fi

AG_ID="${RG_ID}/providers/Microsoft.Insights/actionGroups/mvhd-ops"
az rest --method get --url "https://management.azure.com${AG_ID}?api-version=2023-01-01" -o none ||
  { err "the action group mvhd-ops is missing; run set-cost-guards.sh first"; exit 1; }
LAW_ID="$(az monitor log-analytics workspace show -g "$RG" -n "$LAW_NAME" --query id -o tsv)"

for rule in "${RULES[@]}"; do
  body="$(jq -n --arg location "$LOCATION" --arg name "$rule" --arg law "$LAW_ID" --arg group "$AG_ID" \
    --arg query "$(query_of "$rule")" --argjson severity "$(severity "$rule")" \
    --arg about "$(describe "$rule") Runbook: docs/knowledge/runbooks/attacks-on-the-hub.md" \
    '{location: $location, properties: {
        displayName: $name, description: $about, severity: $severity, enabled: true,
        scopes: [$law], evaluationFrequency: "PT15M", windowSize: "PT30M",
        criteria: {allOf: [{query: $query, timeAggregation: "Count",
          operator: "GreaterThan", threshold: 0,
          failingPeriods: {numberOfEvaluationPeriods: 1, minFailingPeriodsToAlert: 1}}]},
        autoMitigate: true, actions: {actionGroups: [$group]}}}')"
  az rest --method put --url "$(rule_url "$rule")" --body "$body" -o none
  ok "$rule"
done
