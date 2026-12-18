#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# Seed participant contexts onto the EDC control plane
# =============================================================================
# Issue #316. `05-edc-seed.sh` seeds the IdentityHub; nothing seeded the control
# plane, so `GET /api/mgmt/<v>/participants` returned `[]` and every
# participant-scoped check in the DSP 2025-1 and DCP v1.0 suites ended at
#
#   ERROR: Missing required participant contexts.
#     PROVIDER  (alpha-klinik): NOT FOUND
#
# Neither suite has ever produced a verdict on Azure for that reason. Nothing in
# this repository created a control-plane participant context: locally they are
# a side effect of the CFM agents provisioning a `cfm.connector` activity, and
# those agents are not on Azure at all (#318). The Management API does expose a
# direct create, `POST <v>/participants` taking a ParticipantContext, so this
# does not have to wait for them.
#
# Idempotent: a context whose identity already matches a slug is left alone, so
# a re-run is a no-op and a partial previous run is completed, not duplicated.
#
# The Management API is on the control plane's 8081, which ACA exposes only as
# an additionalPortMapping, so this has to run from inside the environment as a
# one-shot ACA Job. `https://mvhd-controlplane.internal.<domain>` is targetPort
# 8080 and does not serve /api/mgmt at all (#307).
#
# Usage (needs curl + python3):
#
#   CP=http://mvhd-controlplane:8081/api/mgmt \
#   TOKEN=<keycloak bearer> \
#   bash scripts/azure/05-cp-participants.sh
#
# In CI: .github/workflows/edc-seed-cp-participants.yml inlines this file, which
# stays the canonical source. Keep the two in sync.
#
# A context made here has no config, and without one the control plane answers
# 500 to every DSP call it would send for the participant. CFM writes the config
# where it provisions; elsewhere run scripts/seed-cp-participant-config.sh after
# the IdentityHub seed (#710).
# =============================================================================
set -euo pipefail

CP="${CP:-http://mvhd-controlplane:8081/api/mgmt}"
TOKEN="${TOKEN:?TOKEN must be set to a Keycloak bearer token for client 'admin'}"

# JSON-LD context. The management context IRI the 0.18 launchers expand against;
# the same one jad/seed-data-assets.sh uses for every other management call.
EDC_CTX="${EDC_CTX:-https://w3id.org/edc/connector/management/v2}"

# The DID host is the IdentityHub's DID endpoint as other containers reach it,
# because that is the only place these DIDs resolve. On the compose stack, and
# therefore in CI, that is identityhub:7083 (percent-encoded in did:web). The
# first version of this file used the did:web:alpha-klinik.de:participant form
# from .claude/rules/api-conventions.md; those are graph-layer identifiers and
# no host serves a did.json for them, so the IssuerService could never resolve
# a holder and no credential could ever be issued in CI (#345). Locally, CFM
# creates the contexts with the identityhub form, so this now matches it.
# Azure has to pass DID_HOST consistently with whatever seeds its IdentityHub.
DID_HOST="${DID_HOST:-identityhub%3A7083}"

# The three the compliance suites require are alpha-klinik (provider),
# pharmaco (consumer) and medreg (operator); lmc and irs are seeded too so the
# control plane and the identity hub agree on who exists. Idempotency matches on
# the slug inside the identity, so a context created under the old .de DID is
# left alone rather than duplicated. PARTICIPANT_SLUGS replaces the list, e.g.
# "alphakasse" for the second data space (scripts/seed-second-data-space.sh).
read -r -a SLUGS <<<"${PARTICIPANT_SLUGS:-alpha-klinik pharmaco medreg lmc irs}"
PARTICIPANTS=()
for _slug in "${SLUGS[@]}"; do
  PARTICIPANTS+=("${_slug}|did:web:${DID_HOST}:${_slug}")
done

log()  { printf '[cp-seed] %s\n' "$*"; }
fail() { printf '[cp-seed] ERROR: %s\n' "$*" >&2; exit 1; }

# The version segment is a path segment and it differs per environment: the
# image deployed on Azure serves v4alpha, the 0.18 launchers in
# docker-compose.jad.yml serve v5beta, and the checked-in OpenAPI spec documents
# v5alpha (#307). Ask rather than assume.
# Sets MGMT_V rather than echoing it. log() writes to stdout, so a
# `MGMT_V=$(detect_version)` would capture the probe lines into the variable
# along with the answer — the same trap that made the compliance suites
# swallow their own diagnosis (#307).
MGMT_V=""
detect_version() {
  local v code
  # Deliberate word splitting: the candidate list is space separated.
  # shellcheck disable=SC2086
  for v in ${MGMT_V_CANDIDATES:-v5}; do
    code=$(curl -sS --max-time 20 -o /dev/null -w '%{http_code}' \
      -H "Authorization: Bearer $TOKEN" "$CP/$v/participants" || echo 000)
    if [ "$code" = "200" ]; then
      MGMT_V="$v"
      return 0
    fi
    log "  $CP/$v/participants -> HTTP $code"
  done
  return 1
}

# Which role the token carries, for the 403 diagnosis below. The control
# plane refuses participant-context creation with "Required user role not
# satisfied" and does not say which role it wanted, so say which one we have.
TOKEN_ROLE=$(printf '%s' "$TOKEN" | python3 -c "
import sys, json, base64
try:
    payload = sys.stdin.read().split('.')[1]
    payload += '=' * (-len(payload) % 4)
    print(json.loads(base64.urlsafe_b64decode(payload)).get('role') or '')
except Exception:
    print('')
" 2>/dev/null || true)
log "Token role claim: ${TOKEN_ROLE:-(none)}"

log "Detecting the Management API version at $CP ..."
detect_version || fail "no candidate version answered 200; the control plane is unreachable or the token is not accepted"
log "Management API is $MGMT_V"

EXISTING=$(curl -sS --max-time 30 -H "Authorization: Bearer $TOKEN" \
  "$CP/$MGMT_V/participants") || fail "could not read the existing participant list"
log "Existing contexts: $(printf '%s' "$EXISTING" | python3 -c 'import json,sys
try: d=json.load(sys.stdin)
except Exception: print("(unparseable)"); raise SystemExit
print(len(d) if isinstance(d,list) else "?")' 2>/dev/null || echo '?')"

CREATED=0
SKIPPED=0
FAILED=0

for entry in "${PARTICIPANTS[@]}"; do
  SLUG="${entry%%|*}"
  DID="${entry##*|}"

  if printf '%s' "$EXISTING" | python3 -c "
import json,sys
slug = sys.argv[1]
try: d = json.load(sys.stdin)
except Exception: sys.exit(1)
if not isinstance(d, list): sys.exit(1)
sys.exit(0 if any(slug in (p.get('identity') or '') for p in d) else 1)
" "$SLUG" 2>/dev/null; then
    log "skip   $SLUG (a context with that identity already exists)"
    SKIPPED=$((SKIPPED + 1))
    continue
  fi

  # state ACTIVATED because the UI filters the list on exactly that
  # (ui/src/app/api/participants/route.ts) and a CREATED context would be
  # seeded and then hidden, which is the most confusing of the outcomes.
  BODY=$(python3 -c "
import json, sys
print(json.dumps({
  '@context': [sys.argv[1]],
  '@type': 'ParticipantContext',
  'identity': sys.argv[2],
  'state': 'ACTIVATED',
  'properties': {},
}))" "$EDC_CTX" "$DID")

  RESP=$(mktemp)
  CODE=$(curl -sS --max-time 30 -o "$RESP" -w '%{http_code}' \
    -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
    -d "$BODY" "$CP/$MGMT_V/participants" || echo 000)

  case "$CODE" in
    2??)
      log "create $SLUG -> HTTP $CODE  ($DID)"
      CREATED=$((CREATED + 1))
      ;;
    409)
      # Someone else got there first, or the identity matched on a field this
      # script does not read back. Not a failure.
      log "skip   $SLUG -> HTTP 409, already present"
      SKIPPED=$((SKIPPED + 1))
      ;;
    403)
      log "FAILED $SLUG -> HTTP 403"
      log "       $(head -c 300 "$RESP" | tr '\n' ' ')"
      log "       the token's role claim is '${TOKEN_ROLE:-none}'. Creating a"
      log "       participant context needs the 'provisioner' role, not 'admin':"
      log "       the two Keycloak clients differ only in that claim. Set"
      log "       KC_CLIENT_ID=provisioner."
      FAILED=$((FAILED + 1))
      ;;
    *)
      log "FAILED $SLUG -> HTTP $CODE"
      log "       $(head -c 300 "$RESP" | tr '\n' ' ')"
      FAILED=$((FAILED + 1))
      ;;
  esac
  rm -f "$RESP"
done

# The control plane ignores the state on create: every context comes back
# CREATED whatever the payload asked for. EDC 1.0 also ignores it on update:
# `PUT <v>/participants/{id}` stores the new fields but keeps the stored state
# (ParticipantContextServiceImpl.updateParticipantContext, v1.0.0-RC8), so the
# PUT this script used to send answered 204 and changed nothing, which is why
# every context on Azure stayed CREATED (#891). From RC7 on, the transition has
# its own endpoint, `POST <v>/participants/{id}/activate` (scope
# management-api:admin), applied at once. Older control planes answer it 404 or
# 405; for those the PUT stays as the fallback.
#
# The state is cosmetic for the connector: EDC 1.0 refuses only DEACTIVATED
# contexts (DSP dispatch, metadata, catalog crawler, service-principal filter)
# and treats CREATED like ACTIVATED. The hub prefers ACTIVATED contexts in
# ui/src/app/api/participants/route.ts, so activation keeps that list honest.
log "Activating any context that is not ACTIVATED ..."
AFTER=$(curl -sS --max-time 30 -H "Authorization: Bearer $TOKEN" \
  "$CP/$MGMT_V/participants" || echo '[]')

ACTIVATED=0
ACTIVATE_FAILED=0
while IFS='|' read -r CTX_ID CTX_IDENTITY CTX_STATE; do
  [ -n "$CTX_ID" ] || continue
  [ "$CTX_STATE" = "ACTIVATED" ] && continue

  RESP=$(mktemp)
  CODE=$(curl -sS --max-time 30 -o "$RESP" -w '%{http_code}' \
    -X POST -H "Authorization: Bearer $TOKEN" \
    "$CP/$MGMT_V/participants/$CTX_ID/activate" || echo 000)
  if [ "$CODE" = "404" ] || [ "$CODE" = "405" ]; then
    # A control plane before 1.0.0-RC7 has no activate endpoint.
    PUT_BODY=$(python3 -c "
import json, sys
print(json.dumps({
  '@context': [sys.argv[1]],
  '@type': 'ParticipantContext',
  '@id': sys.argv[2],
  'identity': sys.argv[3],
  'state': 'ACTIVATED',
}))" "$EDC_CTX" "$CTX_ID" "$CTX_IDENTITY")
    CODE=$(curl -sS --max-time 30 -o "$RESP" -w '%{http_code}' \
      -X PUT -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
      -d "$PUT_BODY" "$CP/$MGMT_V/participants/$CTX_ID" || echo 000)
  fi
  case "$CODE" in
    2??|204)
      log "activate $CTX_IDENTITY -> HTTP $CODE"
      ACTIVATED=$((ACTIVATED + 1))
      ;;
    *)
      log "activate $CTX_IDENTITY -> HTTP $CODE (was $CTX_STATE)"
      log "         $(head -c 200 "$RESP" | tr '\n' ' ')"
      ACTIVATE_FAILED=$((ACTIVATE_FAILED + 1))
      ;;
  esac
  rm -f "$RESP"
done <<EOF
$(printf '%s' "$AFTER" | python3 -c "
import json, sys
try: d = json.load(sys.stdin)
except Exception: raise SystemExit
for p in d if isinstance(d, list) else []:
    print('%s|%s|%s' % (p.get('@id') or '', p.get('identity') or '', p.get('state') or ''))
" 2>/dev/null)
EOF
log "activate requests accepted: $ACTIVATED, refused: $ACTIVATE_FAILED"

# Poll for the state rather than re-reading once. On EDC 1.0 the activate
# endpoint applies it at once and the first read shows it; the poll is for the
# PUT fallback on older control planes, measured below.
#
# This script used to take a single immediate re-read as proof that the PUT had
# been ignored. It had not been. Measured on the local compose stack on
# 2026-09-26: eight contexts were PUT to ACTIVATED at 19:10, returned 204, still
# read CREATED at 19:20, and all eight read ACTIVATED by ~19:40, with nothing
# else touching them. A 204 still is not evidence that the field was applied,
# which is why this polls and reports what it actually read back. But running
# out of patience is a different finding from the field being dropped, and
# reporting the second sent #328 hunting a bug that was never there.
ACTIVATE_WAIT_SECS="${ACTIVATE_WAIT_SECS:-180}"
ACTIVATE_POLL_SECS="${ACTIVATE_POLL_SECS:-10}"

# -1 means the list could not be read or parsed, which is not the same as zero.
count_unactivated() {
  curl -sS --max-time 30 -H "Authorization: Bearer $TOKEN" \
    "$CP/$MGMT_V/participants" 2>/dev/null | python3 -c "
import json, sys
try: d = json.load(sys.stdin)
except Exception: print(-1); raise SystemExit
print(sum(1 for p in (d if isinstance(d, list) else []) if p.get('state') != 'ACTIVATED'))
" 2>/dev/null || echo -1
}

WAITED=0
STILL_CREATED=$(count_unactivated)
if [ "${STILL_CREATED:-0}" -gt 0 ] 2>/dev/null; then
  log "Waiting up to ${ACTIVATE_WAIT_SECS}s for the transition to be applied ..."
  while [ "$WAITED" -lt "$ACTIVATE_WAIT_SECS" ]; do
    sleep "$ACTIVATE_POLL_SECS"
    WAITED=$((WAITED + ACTIVATE_POLL_SECS))
    STILL_CREATED=$(count_unactivated)
    if [ "${STILL_CREATED:-0}" -le 0 ] 2>/dev/null; then
      break
    fi
  done
fi

if [ "${STILL_CREATED:-0}" -lt 0 ] 2>/dev/null; then
  log "WARNING: could not read the participant list back, so activation is unverified."
elif [ "${STILL_CREATED:-0}" -gt 0 ] 2>/dev/null; then
  log "NOTE: ${STILL_CREATED} context(s) had not reached ACTIVATED after ${WAITED}s."
  log "      Activation is applied asynchronously and has been measured taking"
  log "      around half an hour (#328), so this is in flight, not refused. Do"
  log "      not read it as the control plane ignoring the state."
  log "      Nothing downstream fails on it: the compliance suites match"
  log "      participants on identity, not on state. The UI list does filter on"
  log "      ACTIVATED (ui/src/app/api/participants/route.ts), so it catches up"
  log "      once the transition lands. Read the list again later to confirm."
else
  log "All contexts read ACTIVATED (after ${WAITED}s)."
fi

log "Final participant list:"
curl -sS --max-time 30 -H "Authorization: Bearer $TOKEN" "$CP/$MGMT_V/participants" \
  | python3 -c "
import json, sys
try: d = json.load(sys.stdin)
except Exception:
    print('  (unparseable response)'); raise SystemExit
for p in d if isinstance(d, list) else []:
    print('  %-40s %-10s %s' % (p.get('identity') or '?', p.get('state') or '?', p.get('@id') or ''))
print('  %d context(s)' % (len(d) if isinstance(d, list) else 0))
" || log "  (could not read the list back)"

log "created=$CREATED skipped=$SKIPPED failed=$FAILED"
[ "$FAILED" -gt 0 ] && fail "$FAILED participant context(s) could not be created"
log "done"
