#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# The sign-in lockout on the live Keycloak realm (#586).
# =============================================================================
#   wire-keycloak-lockout.sh           set the realm's lockout from jad/keycloak-realm.json
#   wire-keycloak-lockout.sh --check   report, change nothing; exit 1 when it differs from the file
#   wire-keycloak-lockout.sh --unlock  open every account that is locked now, and keep the lockout on
#   wire-keycloak-lockout.sh --off     switch the lockout off
#
# The realm file is imported only when the realm is created (runbook
# keycloak-realm-drift.md), so a running realm gets the setting from here.
# Keycloak does not restart and nobody is signed out.
#
# After 10 wrong passwords an account waits a minute, after further 10 two,
# five minutes at most; a right password or 15 quiet minutes set the count
# back. Short on purpose, and never permanent: whoever knows a username can
# lock it, and the demo logins are published. The quick-login check is off
# for the same reason, as it locks after two wrong passwords in a row.
#
# The master realm is left alone. Its one account has a generated password
# that nobody guesses, and a lock there would keep the deploy scripts out.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
# shellcheck source=env.sh
source "${SCRIPT_DIR}/env.sh"

MODE="${1:-apply}"
case "$MODE" in apply | --check | --unlock | --off) ;; *) sed -n '13,16p' "$0"; exit 64 ;; esac

KEYCLOAK_URL="${KEYCLOAK_BASE_URL:?no Keycloak address (env.sh)}"
REALM="${KEYCLOAK_URL}/admin/realms/edcv"
REALM_FILE="${REPO_ROOT}/jad/keycloak-realm.json"
FIELDS='{bruteForceProtected, permanentLockout, failureFactor, waitIncrementSeconds, maxFailureWaitSeconds, maxDeltaTimeSeconds, quickLoginCheckMilliSeconds, minimumQuickLoginWaitSeconds}'

admin_token() {
  local pw
  pw="$(kc_admin_password)"
  curl -sf -X POST "${KEYCLOAK_URL}/realms/master/protocol/openid-connect/token" \
    -d client_id=admin-cli -d username=admin --data-urlencode "password=${pw}" \
    -d grant_type=password | jq -r '.access_token // empty'
}

# `|| true`: with pipefail a refused login would end the script before the message.
TOKEN="$(admin_token || true)"
[[ -n "$TOKEN" ]] || { err "Keycloak admin login failed"; exit 1; }

live() { curl -sf -H "Authorization: Bearer $TOKEN" "$REALM" | jq -cS "$FIELDS"; }

put() {
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' -X PUT -H "Authorization: Bearer $TOKEN" \
    -H "Content-Type: application/json" "$REALM" -d "$1")"
  [[ "$code" == 204 ]] || { err "realm update failed: HTTP $code"; exit 1; }
}

WANT="$(jq -cS "$FIELDS" "$REALM_FILE")"
[[ "$(jq -r .bruteForceProtected <<<"$WANT")" == true ]] || { err "$REALM_FILE does not enable the lockout"; exit 1; }

case "$MODE" in
  --unlock)
    curl -sf -X DELETE -H "Authorization: Bearer $TOKEN" "${REALM}/attack-detection/brute-force/users" ||
      { err "could not clear the failed sign-ins"; exit 1; }
    ok "every account is open again"
    exit 0
    ;;
  --off)
    put '{"bruteForceProtected": false}'
    ok "lockout off; switch it on again with $(basename "$0")"
    exit 0
    ;;
  apply)
    log "Setting the realm's lockout from $(basename "$REALM_FILE")"
    put "$WANT"
    ;;
esac

HAVE="$(live)" || { err "could not read the realm"; exit 1; }
if [[ "$HAVE" != "$WANT" ]]; then
  err "the live realm differs from $(basename "$REALM_FILE")"
  diff <(jq . <<<"$WANT") <(jq . <<<"$HAVE") || true
  exit 1
fi
ok "lockout on: $(jq -r '"\(.failureFactor) wrong passwords, then \(.waitIncrementSeconds) s, at most \(.maxFailureWaitSeconds) s"' <<<"$HAVE")"
