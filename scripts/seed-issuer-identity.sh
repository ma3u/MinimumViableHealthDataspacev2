#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# ---------------------------------------------------------------------------
# Give the IssuerService the identity it has locally and never had in CI. #345
# ---------------------------------------------------------------------------
# CI's IssuerService answered every admin write with 401 for the `issuer`
# client and 404 "IdentityHubParticipantContext with ID=issuer was not found"
# for `admin`. Same fresh stack, one token accepted and one rejected, so not a
# key race: the `issuer` token's participant_context_id pointed at a context
# that did not exist. ISS-4.1 "readiness passed" had been a liveness pass on a
# service with no identity for as long as the workflow has existed.
#
# Locally scripts/bootstrap-jad.sh provides that identity in three pieces:
#
#   1. the signing key      jad/bootstrap-vault.sh, via the vault-bootstrap
#                           sidecar, at participants/issuer/<url-encoded alias>
#   2. the participant      this script, POST to the issuer's own identity API
#      context              on 10015 from inside the network
#   3. activation           on 0.18, jad/seed-issuer-identity.sql, then a restart,
#                           because the API create "does not always complete the
#                           full activation lifecycle" (the SQL's own words); on
#                           1.0 the API create is enough (see step 3 below)
#
# This began as a copy of Step 2 and Phase 8 of jad/seed-jad.sh, which needed
# the 2026-03 CFM and went with #927; the manifest below is now the only one.
#
# Read-back (ADR-031): the issuer's DID document must resolve from inside the
# network with a verification method. Token acceptance is checked by the step
# that follows in compliance.yml, scripts/lib/wait-for-issuer-auth.sh.
#
# SKIP_RESTART=1 skips piece 3's restart, for validating against a live local
# stack without interrupting it.
# ---------------------------------------------------------------------------
set -euo pipefail

KEYCLOAK_URL="${KEYCLOAK_URL:-http://localhost:8080}"
REALM="${KEYCLOAK_REALM:-edcv}"
NET="${COMPOSE_NETWORK:-health-dataspace-edcv}"
PG_CONTAINER="${PG_CONTAINER:-health-dataspace-postgres}"
ISSUER_CONTAINER="${ISSUER_CONTAINER:-health-dataspace-issuerservice}"
VAULT_BOOTSTRAP_CONTAINER="${VAULT_BOOTSTRAP_CONTAINER:-health-dataspace-vault-bootstrap}"
# Readiness is taken from the container's own healthcheck, which
# docker-compose.jad.yml already points at the right place:
# http://127.0.0.1:10010/api/check/health, INSIDE the container. Port 10010 is
# not published, so the old host-side probe at localhost:10013 answered 404
# forever and this wait could never succeed on any machine. It went unnoticed
# because the step carried continue-on-error; making it hard-fail is what
# exposed it (#349). ISSUER_HEALTH_URL is the fallback for a container that
# has no healthcheck defined.
ISSUER_HEALTH_URL="${ISSUER_HEALTH_URL:-http://127.0.0.1:10010/api/check/readiness}"
# Seconds to wait for the IssuerService after the restart that loads its
# identity. Raise it on a slow or loaded host; CI needs more than a laptop.
ISSUER_RESTART_TIMEOUT="${ISSUER_RESTART_TIMEOUT:-300}"
ISSUER_CLIENT_ID="${ISSUER_CLIENT_ID:-issuer}"
ISSUER_CLIENT_SECRET="${ISSUER_CLIENT_SECRET:-issuer-secret}"
CURL_IMAGE="${CURL_IMAGE:-curlimages/curl:latest}"
SKIP_RESTART="${SKIP_RESTART:-0}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

CYAN='\033[0;36m'; GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[0;33m'; NC='\033[0m'
log()  { echo -e "${CYAN}[issuer-identity]${NC} $*"; }
die()  { echo -e "${RED}FAIL${NC}: $*" >&2; exit 1; }
incurl() { docker run --rm -i --network "$NET" "$CURL_IMAGE" "$@"; }

# --- 1. The signing key: wait for the sidecar that writes it -----------------
log "waiting for ${VAULT_BOOTSTRAP_CONTAINER} to report success"
# Not `docker logs | grep -q`: under pipefail, grep -q closing the pipe early
# gives docker logs a SIGPIPE and the pipeline a non-zero status, so the very
# line we are looking for makes the check fail. Capture, then match.
deadline=$(( $(date +%s) + 120 )); ok=0
while [ "$(date +%s)" -lt "$deadline" ]; do
  logs=$(docker logs "$VAULT_BOOTSTRAP_CONTAINER" 2>&1 || true)
  case "$logs" in *"Vault bootstrap completed successfully"*) ok=1; break ;; esac
  sleep 5
done
if [ "$ok" -ne 1 ]; then
  docker logs "$VAULT_BOOTSTRAP_CONTAINER" --tail 15 2>&1 | sed 's/^/    /' >&2 || true
  die "the Vault bootstrap sidecar never reported success, so the issuer has no signing key"
fi
log "issuer signing key provisioned by ${VAULT_BOOTSTRAP_CONTAINER}"

# --- 2. The participant context, from inside the network ---------------------
TOKEN=$(curl -sS --max-time 20 -X POST "${KEYCLOAK_URL}/realms/${REALM}/protocol/openid-connect/token" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "grant_type=client_credentials&client_id=provisioner&client_secret=provisioner-secret" \
  2>/dev/null | python3 -c "import json,sys; print(json.load(sys.stdin).get('access_token',''))" 2>/dev/null || true)
[ -n "$TOKEN" ] || die "no provisioner token from ${KEYCLOAK_URL}/realms/${REALM}"

# The participant manifest. The public key x matches the private JWK
# bootstrap-vault.sh stores under the same alias.
MANIFEST=$(cat <<JSON
{
  "roles": ["admin"],
  "serviceEndpoints": [{
    "type": "IssuerService",
    "serviceEndpoint": "http://issuerservice:10012/api/issuance/v1/participants/issuer",
    "id": "did:web:issuerservice%3A10016:issuer#issuer-service"
  }],
  "active": true,
  "participantContextId": "issuer",
  "did": "did:web:issuerservice%3A10016:issuer",
  "key": {
    "keyId": "did:web:issuerservice%3A10016:issuer#key-1",
    "privateKeyAlias": "did:web:issuerservice%3A10016:issuer#key-1",
    "publicKeyJwk": {
      "kty": "OKP", "crv": "Ed25519",
      "kid": "did:web:issuerservice%3A10016:issuer#key-1",
      "x": "I8dt08pwP4nQPv4MacRU5u5KsroVa3ESkWmyQEDn36A"
    },
    "type": "JsonWebKey2020",
    "usage": ["sign_credentials", "sign_token", "sign_presentation"]
  },
  "additionalProperties": {
    "edc.vault.hashicorp.config": {
      "credentials": {
        "clientId": "${ISSUER_CLIENT_ID}",
        "clientSecret": "${ISSUER_CLIENT_SECRET}",
        "tokenUrl": "http://keycloak:8080/realms/edcv/protocol/openid-connect/token"
      },
      "config": {
        "secretPath": "v1/participants",
        "folderPath": "${ISSUER_CLIENT_ID}",
        "vaultUrl": "http://vault:8200"
      }
    }
  }
}
JSON
)
out=$(printf '%s' "$MANIFEST" | incurl -sS --max-time 30 -o /dev/stderr -w '%{http_code}' \
  -X POST "http://issuerservice:10015/api/identity/v1/participants" \
  -H "Authorization: Bearer ${TOKEN}" -H "Content-Type: application/json" -d @- 2>/tmp/issuer-identity.body) || out="000"
body=$(head -c 300 /tmp/issuer-identity.body 2>/dev/null || true); rm -f /tmp/issuer-identity.body
case "$out" in
  2??) log "issuer participant context created" ;;
  409) log "issuer participant context already present" ;;
  *)   die "creating the issuer participant context: HTTP ${out} ${body}" ;;
esac

# --- 3. Activation records, then a restart to load them ----------------------
# EDC 1.0 (the default, EDC_LINE=v1) activates the context and publishes the DID
# through the identity API alone: context state 200, DID 300 on the local stack
# (2026-11-06). The 0.18 SQL would set the context to 300, which 1.0 reads as
# another state, and in CI it hits an empty 0.18 database and fails. It stays
# for EDC_LINE=v018. The restart stays too: it is what the 1.0 suites passed with.
if [ "${EDC_LINE:-v1}" = "v018" ]; then
  log "applying jad/seed-issuer-identity.sql"
  docker exec -i "$PG_CONTAINER" psql -v ON_ERROR_STOP=1 -q -U issuer -d issuerservice \
    < "${REPO_DIR}/jad/seed-issuer-identity.sql" \
    || die "seed-issuer-identity.sql did not apply cleanly"
else
  log "EDC 1.0: the identity API activated the issuer; no activation SQL"
fi
if [ "$SKIP_RESTART" = "1" ]; then
  echo -e "  ${YELLOW}~${NC} SKIP_RESTART=1: not restarting ${ISSUER_CONTAINER}"
else
  # Ask the container, not the host: see the note on ISSUER_HEALTH_URL above.
  issuer_ready() {
    local state
    state=$(docker inspect "$ISSUER_CONTAINER" \
      --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' 2>/dev/null || echo none)
    case "$state" in
      healthy) return 0 ;;
      none) docker exec "$ISSUER_CONTAINER" wget -q --spider "$ISSUER_HEALTH_URL" >/dev/null 2>&1 && return 0 ;;
    esac
    return 1
  }

  log "restarting ${ISSUER_CONTAINER} to load the identity"
  restarted_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  docker restart "$ISSUER_CONTAINER" >/dev/null
  deadline=$(( $(date +%s) + ISSUER_RESTART_TIMEOUT )); ok=0
  while [ "$(date +%s)" -lt "$deadline" ]; do
    issuer_ready && { ok=1; break; }
    sleep 5
  done
  if [ "$ok" -ne 1 ]; then
    # Say why, not just that. On 2026-09-27 this failed on main with nothing but
    # four `wget: server returned error: HTTP/1.1 404` lines, which is the health
    # probe's own output and says only that the endpoint was not up yet. The
    # container had been healthy BEFORE the restart, so the interesting evidence
    # is in the service's own log and its restart count, neither of which was
    # printed. Uninformative failure output turns a ten-minute diagnosis into an
    # afternoon; print the three things that separate the likely causes.
    echo "  ${ISSUER_CONTAINER}: $(docker inspect "$ISSUER_CONTAINER" --format '{{.State.Status}}, health {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}, restarts {{.RestartCount}}, exit {{.State.ExitCode}}, started {{.State.StartedAt}}' 2>/dev/null || echo unknown)" >&2
    echo "  its last health probe said:" >&2
    docker inspect "$ISSUER_CONTAINER" \
      --format '{{if .State.Health}}{{range .State.Health.Log}}{{.Output}}{{end}}{{end}}' 2>/dev/null \
      | tail -5 | sed 's/^/    /' >&2
    # Without the OpenTelemetry agent's export errors: with no collector in CI
    # it logs a stack trace every few seconds, and on 2026-10-28 those were all
    # 40 of the lines this printed.
    echo "  what it logged since the restart, without the OpenTelemetry exporter's errors (last 40 lines):" >&2
    { docker logs --since "$restarted_at" "$ISSUER_CONTAINER" 2>&1 || true; } \
      | grep -v -E 'otel\.javaagent|opentelemetry|OkHttp|localhost/[^ ]*:431[78]|^[[:space:]]+at |^[[:space:]]*((Suppressed|Caused by): )?java\.net\.ConnectException|^[[:space:]]+\.\.\. [0-9]+ more' \
      | tail -40 | sed 's/^/    /' >&2 || true
    echo "  the ports it is listening on:" >&2
    docker exec "$ISSUER_CONTAINER" sh -c \
      '(netstat -ltn 2>/dev/null || ss -ltn 2>/dev/null) | tail -12' 2>&1 | sed 's/^/    /' >&2 || true
    die "${ISSUER_CONTAINER} did not become healthy within ${ISSUER_RESTART_TIMEOUT}s of the restart"
  fi
fi

# --- Read-back: the DID document must resolve, with a key in it --------------
vm=$(incurl -sS --max-time 15 "http://issuerservice:10016/issuer/did.json" 2>/dev/null \
  | python3 -c "import json,sys
try: d=json.load(sys.stdin); print(len(d.get('verificationMethod',[])) if d.get('id')=='did:web:issuerservice%3A10016:issuer' else 0)
except Exception: print(0)" 2>/dev/null || echo 0)
[ "${vm:-0}" -ge 1 ] || die "did:web:issuerservice%3A10016:issuer does not resolve with a verification method (got ${vm})"
echo -e "${GREEN}OK${NC}: the issuer has an identity; its DID document resolves with ${vm} verification method(s)"
