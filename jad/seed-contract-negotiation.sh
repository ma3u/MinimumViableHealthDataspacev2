#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# seed-contract-negotiation.sh — Phase 4b: Contract Negotiation & Data Transfer
# =============================================================================
# Demonstrates PharmaCo Research AG requesting AlphaKlinik Berlin's health data through
# the EDC-V dataspace connector, following EHDS Article 33 secondary use flow.
#
# Flow:
#   1. Register data planes for all participants
#   2. PharmaCo discovers AlphaKlinik's catalog via DSP protocol
#   3. For each dataset: negotiate contract → wait for FINALIZED → pull data
#   4. MedReg discovers AlphaKlinik's catalog (operator oversight)
#   5. Verify all negotiations and transfers
#
# Key learnings (root causes discovered during Phase 4b):
#   - Protocol is the dataspace profile id, not the DSP version string (#180)
#   - @context MUST be array: ["https://w3id.org/edc/connector/management/v2"]
#   - Data plane hostname MUST match docker-compose service name (dataplane-fhir)
#   - Catalog uses v1alpha API; negotiation/transfer use ${MGMT_V} API
#   - operandLeft in contract defs: "https://w3id.org/edc/v0.0.1/ns/id" (not "@id")
#   - Participant contexts must be ACTIVATED (state=200) for DID serving
#
# Prerequisites:
#   - All JAD services running (docker compose up)
#   - scripts/seed-identity-layer.sh completed (participant contexts)
#   - seed-data-assets.sh completed (assets + policies + contracts)
# =============================================================================
set -uo pipefail

# EDC Management API version segment — v5beta since the EDC 0.18 JAD
# launchers (issue #97 Phase B); override for older stacks.
MGMT_V="${EDC_MGMT_API_VERSION:-v5}"
# Note: -e removed intentionally — transfer failures (data plane key issues) should
# not abort the entire script; negotiations still succeed and provide demo data.

# =============================================================================
# Configuration
# =============================================================================
MGMT_URL="${MGMT_URL:-http://localhost:11003/api/mgmt}"
KC_URL="${KC_URL:-http://localhost:8080}"
KC_REALM="edcv"

# DIDs of the participant contexts scripts/seed-identity-layer.sh creates
ALPHAKLINIK_DID="did:web:identityhub%3A7083:alpha-klinik"
LMC_DID="did:web:identityhub%3A7083:lmc"
PHARMACO_DID="did:web:identityhub%3A7083:pharmaco"
MEDREG_DID="did:web:identityhub%3A7083:medreg"
IRS_DID="did:web:identityhub%3A7083:irs"

# DSP_PROTOCOL, the dataspace profile id (#180). It was used below and never
# set, so under `set -u` the first negotiation aborted the script (#542).
# shellcheck source=../scripts/lib/dsp-protocol.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/../scripts/lib" && pwd)/dsp-protocol.sh"

# DSP endpoints (Docker-internal controlplane address: port 8082 = protocol port)
# Format: http://controlplane:8082/api/dsp/{ctxId}/{profileId}. The EDC 0.18
# connector routes /{participantContextId}/{profileId}/catalog|negotiations|
# transfers, so the segment is the profile id, not the DSP version: .../2025-1
# answers 404 (#542).
DSP_BASE="http://controlplane:8082/api/dsp"

# Data plane (Docker-internal)
# The control plane signals the siglet, per participant context, as upstream
# jad's DataTransferEndToEndTest registers it. The data plane's own
# /api/control/v1/dataflows answers 404 on the 0.18 launcher (#542).
SIGLET_SIGNALING_URL="${SIGLET_SIGNALING_URL:-http://siglet:8081/api/v1}"   # Azure: http://mvhd-siglet:8081/api/v1

# JSON-LD context
EDC_CTX="https://w3id.org/edc/connector/management/v2"

# Where the connector reports each negotiation and transfer state, so they
# reach the audit trail's dsp chain as edc-callback records (ADR-045, #418).
# The hub UI sets the same callback on its own requests (AUDIT_CALLBACK_URL in
# docker-compose.yml); without it these seeded flows left no record (#542).
# AUDIT_CALLBACK_URL="" leaves the callback out.
AUDIT_CALLBACK_URL="${AUDIT_CALLBACK_URL-http://neo4j-proxy:9090/audit/dsp}"
if [ -n "$AUDIT_CALLBACK_URL" ] && [ -n "${AUDIT_CALLBACK_TOKEN:-}" ]; then
  AUDIT_CALLBACK_URL="${AUDIT_CALLBACK_URL}?token=${AUDIT_CALLBACK_TOKEN}"
fi

# callback_addresses <event group> → the JSON for a request's callbackAddresses
callback_addresses() {
  if [ -z "$AUDIT_CALLBACK_URL" ]; then
    echo "[]"
    return
  fi
  printf '[{"@type":"CallbackAddress","uri":"%s","events":["%s"],"transactional":false}]' \
    "$AUDIT_CALLBACK_URL" "$1"
}

# Protocol identifier. Not the DSP version string: the connector registers its
# dispatcher under the dataspace profile id (#180). Defined once in
# scripts/lib/dsp-protocol.sh.
# shellcheck source=scripts/lib/dsp-protocol.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/../scripts" && pwd)/lib/dsp-protocol.sh"

# Polling
MAX_POLL=30   # max seconds to wait for negotiation/transfer
POLL_INTERVAL=2

# =============================================================================
# Helper functions
# =============================================================================
ok()   { echo "  ✅ $*"; }
warn() { echo "  ⚠️  $*"; }
fail() { echo "  ❌ $*"; exit 1; }

get_token() {
  curl -sf -X POST "$KC_URL/realms/$KC_REALM/protocol/openid-connect/token" \
    -d 'grant_type=client_credentials&client_id=admin&client_secret=edc-v-admin-secret' \
    | python3 -c "import json,sys; print(json.load(sys.stdin)['access_token'])"
}

# discover_ctx DID_SLUG → returns the UUID context ID whose participantId contains SLUG
# Example: discover_ctx "alpha-klinik"  → UUID assigned at provisioning time (dynamic)
# Queries GET /api/mgmt/${MGMT_V}/participants at runtime so it works after any re-provisioning.
discover_ctx() {
  local slug="$1"
  local token
  token=$(get_token)
  curl -sf -H "Authorization: Bearer $token" "$MGMT_URL/${MGMT_V}/participants" \
    | python3 -c "
import json, sys
slug = '$slug'
participants = json.load(sys.stdin)
if isinstance(participants, dict):
    participants = [participants]
for p in participants:
    # 'identity' field holds the DID (e.g. did:web:identityhub%3A7083:alpha-klinik)
    # 'participantId' is absent in this API version; fall back to '@id' (UUID)
    identity = p.get('identity', '')
    pid = p.get('participantId', identity)
    ctx = p.get('@id', '')
    # Match the slug anywhere in the identity DID or participantId
    if slug in identity or slug in pid:
        print(ctx)
        sys.exit(0)
print('')  # not found
"
}

mgmt_call() {
  local method="$1" path="$2" body="${3:-}"
  local token
  token=$(get_token)
  local args=(-s -X "$method" "$MGMT_URL/$path"
    -H "Authorization: Bearer $token"
    -H "Content-Type: application/json")
  if [ -n "$body" ]; then
    args+=(-d "$body")
  fi
  curl "${args[@]}"
}

# Poll a negotiation or transfer until it reaches a target state (or times out)
# Usage: poll_state <api_path> <target_state> <label>
poll_state() {
  local path="$1" target="$2" label="$3"
  local elapsed=0 state=""
  while [ "$elapsed" -lt "$MAX_POLL" ]; do
    state=$(mgmt_call GET "$path" | python3 -c "
import json,sys
d = json.load(sys.stdin)
print(d.get('state','UNKNOWN'))
" 2>/dev/null || echo "UNKNOWN")
    if [ "$state" = "$target" ]; then
      echo "$state"
      return 0
    elif [ "$state" = "TERMINATED" ] || [ "$state" = "ERROR" ]; then
      echo "$state"
      return 1
    fi
    sleep "$POLL_INTERVAL"
    elapsed=$((elapsed + POLL_INTERVAL))
  done
  echo "TIMEOUT($state)"
  return 1
}

# =============================================================================
# Main
# =============================================================================
echo "════════════════════════════════════════════════"
echo "Phase 4b: Contract Negotiation & Data Transfer"
echo "════════════════════════════════════════════════"
echo ""

echo "Obtaining access token..."
TOKEN=$(get_token)
ok "Token obtained"
echo ""

# =============================================================================
# Discover participant context IDs from EDC-V management API
# (UUIDs are assigned at provisioning time and change on each re-seed)
# =============================================================================
echo "Discovering participant context IDs..."
ALPHAKLINIK_CTX=$(discover_ctx "alpha-klinik")
LMC_CTX=$(discover_ctx "lmc")
PHARMACO_CTX=$(discover_ctx "pharmaco")
MEDREG_CTX=$(discover_ctx "medreg")
IRS_CTX=$(discover_ctx "irs")

if [ -z "$ALPHAKLINIK_CTX" ] && [ -z "$LMC_CTX" ] && [ -z "$PHARMACO_CTX" ]; then
  fail "No participant contexts found in EDC-V; run scripts/seed-identity-layer.sh first"
fi

[ -n "$ALPHAKLINIK_CTX" ] && ok "AlphaKlinik Berlin  ctx=$ALPHAKLINIK_CTX" || warn "AlphaKlinik Berlin  ctx NOT found"
[ -n "$LMC_CTX" ]         && ok "Limburg Medical Centre ctx=$LMC_CTX"      || warn "Limburg Medical Centre ctx NOT found"
[ -n "$PHARMACO_CTX" ]    && ok "PharmaCo Research AG  ctx=$PHARMACO_CTX"  || warn "PharmaCo Research AG ctx NOT found"
[ -n "$MEDREG_CTX" ]      && ok "MedReg DE             ctx=$MEDREG_CTX"    || warn "MedReg DE ctx NOT found"
[ -n "$IRS_CTX" ]         && ok "Institut de Recherche Santé ctx=$IRS_CTX" || warn "Institut de Recherche Santé ctx NOT found"
echo ""

# Build DSP endpoint for each provider participant (Docker-internal address)
# Format: {DSP_BASE}/{providerCtxId}/{profileId}
[ -n "$ALPHAKLINIK_CTX" ] && ALPHAKLINIK_DSP="$DSP_BASE/$ALPHAKLINIK_CTX/$DSP_PROTOCOL"
[ -n "$LMC_CTX" ]         && LMC_DSP="$DSP_BASE/$LMC_CTX/$DSP_PROTOCOL"   # for future cross-clinic flows

# =============================================================================
# Step 1: Register Data Planes
# =============================================================================
echo "────────────────────────────────────────────────"
echo "Step 1: Register Data Planes for all participants"
echo "────────────────────────────────────────────────"

register_dataplane() {
  local ctx_id="$1" label="$2"
  # v5 takes a plain registration (dataplaneId, endpoint, profiles; RC5 called
  # profiles transferTypes, so both are sent and EDC ignores the one it does not
  # know, Connector #6196),
  # not JSON-LD, under the participant and as a PUT. The old body's "url" is
  # not a field there, so the controller hit a null endpoint and answered 500;
  # the old path POST /dataplanes/<ctx> answers 404 (#542). The id is global:
  # one shared id moved the data plane to whichever participant registered it
  # last, and every other provider's transfer ended "No dataplane found".
  local payload="{
    \"dataplaneId\": \"dataplane-fhir-$ctx_id\",
    \"endpoint\": \"$SIGLET_SIGNALING_URL/$ctx_id/dataflows\",
    \"profiles\": [\"HttpData-PULL\"],
    \"transferTypes\": [\"HttpData-PULL\"]
  }"
  local http_code
  http_code=$(curl -s -o /dev/null -w '%{http_code}' -X PUT \
    "$MGMT_URL/${MGMT_V}/participants/$ctx_id/dataplanes" \
    -H "Authorization: Bearer $(get_token)" \
    -H "Content-Type: application/json" \
    -d "$payload")
  if [ "$http_code" = "204" ] || [ "$http_code" = "200" ]; then
    ok "$label data plane registered"
  else
    warn "$label data plane registration returned HTTP $http_code"
  fi
}

[ -n "$ALPHAKLINIK_CTX" ] && register_dataplane "$ALPHAKLINIK_CTX" "AlphaKlinik Berlin"
[ -n "$LMC_CTX" ]         && register_dataplane "$LMC_CTX"         "Limburg Medical Centre"
[ -n "$PHARMACO_CTX" ]    && register_dataplane "$PHARMACO_CTX"    "PharmaCo Research AG"
[ -n "$MEDREG_CTX" ]      && register_dataplane "$MEDREG_CTX"      "MedReg DE"
[ -n "$IRS_CTX" ]         && register_dataplane "$IRS_CTX"         "Institut de Recherche Santé"
echo ""

# =============================================================================
# Step 2: PharmaCo discovers AlphaKlinik's catalog
# =============================================================================
echo "────────────────────────────────────────────────"
echo "Step 2: PharmaCo discovers AlphaKlinik's catalog via DSP"
echo "────────────────────────────────────────────────"

# PharmaCo (consumer) queries AlphaKlinik Berlin (provider) catalog
if [ -z "$PHARMACO_CTX" ]; then
  fail "PharmaCo context not found — cannot perform catalog discovery"
fi
if [ -z "$ALPHAKLINIK_CTX" ]; then
  fail "AlphaKlinik context not found — cannot perform catalog discovery"
fi

# The v1alpha catalog-by-DID endpoint is gone in EDC 0.18 (404). The
# management API's catalog/request takes the provider's DSP address instead.
catalog_request() {
  local consumer_ctx="$1" provider_dsp="$2" provider_did="$3"
  mgmt_call POST "${MGMT_V}/participants/$consumer_ctx/catalog/request" "{
    \"@context\": [\"$EDC_CTX\"],
    \"@type\": \"CatalogRequest\",
    \"counterPartyAddress\": \"$provider_dsp\",
    \"counterPartyId\": \"$provider_did\",
    \"protocol\": \"$DSP_PROTOCOL\"
  }"
}

CATALOG=$(catalog_request "$PHARMACO_CTX" "$ALPHAKLINIK_DSP" "$ALPHAKLINIK_DID")

# Parse datasets, offers and each offer's whole policy from the catalog. Each
# policy goes to a file of its own, so neither a '|' in a constraint nor the
# command line carries it.
OFFER_DIR=$(mktemp -d)
trap 'rm -rf "$OFFER_DIR"' EXIT
OFFERS=$(echo "$CATALOG" | python3 -c "
import json, os, sys
d = json.load(sys.stdin)
datasets = d.get('dataset', d.get('dcat:dataset', []))
if isinstance(datasets, dict): datasets = [datasets]
n = 0
for ds in datasets:
    asset_id = ds.get('@id', ds.get('id', 'unknown'))
    policies = ds.get('hasPolicy', ds.get('odrl:hasPolicy', []))
    if isinstance(policies, dict): policies = [policies]
    for p in policies:
        n += 1
        path = os.path.join(sys.argv[1], f'offer-{n}.json')
        json.dump(p, open(path, 'w'))
        print(f\"{asset_id}|{p.get('@id', '')}|{path}\")
" "$OFFER_DIR")

# `grep -c` already prints a count; it just exits 1 when that count is zero.
# The old `|| echo 0` therefore appended a SECOND zero, making DATASET_COUNT the
# two-line string "0\n0" — so the guard below evaluated
# `[ "0\n0" -eq 0 ]`, which errors with "integer expression expected" and is
# false. With no `set -e`, that error was silent, the guard never fired, and the
# script sailed on to report success (issue #169). `|| true` absorbs the exit
# status without corrupting the value.
DATASET_COUNT=$(echo "$OFFERS" | grep -c '|' || true)
echo "  Catalog from Clinic: $DATASET_COUNT dataset(s) discovered"

if [ "$DATASET_COUNT" -eq 0 ]; then
  fail "No datasets in catalog — check contract definitions and participant activation"
fi

echo ""
echo "  Available datasets:"
echo "$OFFERS" | while IFS='|' read -r asset_id offer_id _policy; do
  echo "    - $asset_id"
  echo "      Offer: ${offer_id:0:60}..."
done
ok "Catalog discovery complete"
echo ""

# =============================================================================
# Step 3: CRO negotiates contracts + initiates data transfer for each dataset
# =============================================================================
echo "────────────────────────────────────────────────"
echo "Step 3: Contract Negotiation & Data Transfer"
echo "────────────────────────────────────────────────"

NEGOTIATED=0
TRANSFERRED=0
# Counts everything that went wrong so the script can exit non-zero. This was
# declared here and then never incremented or read, so the script reported
# "Phase 4b complete" on runs where every negotiation TERMINATED — which is how
# an EDC schema defect stayed invisible for months (issue #169).
FAILED=0

# Fed by process substitution, NOT `echo "$OFFERS" | while`. Under bash the
# right-hand side of a pipe runs in a subshell, so every FAILED, NEGOTIATED and
# TRANSFERRED increment below would be discarded when the loop exits — the
# parent would still see FAILED=0 and exit 0. Demonstrated:
#   bash -c 'F=0; printf "a\nb\n" | while read x; do F=$((F+1)); done; echo $F'  -> 0
#   bash -c 'F=0; while read x; do F=$((F+1)); done < <(printf "a\nb\n"); echo $F' -> 2
# (zsh does not subshell the last pipeline stage, so this reads as correct when
# tested interactively there — the shebang is bash.)
while IFS='|' read -r asset_id offer_id policy_file; do
  echo ""
  echo "  [$asset_id]"
  echo "    Initiating contract negotiation..."

  # --- 3a: Negotiate contract ---
  # The offer goes back whole, as the UI sends it (#879, #883): the provider
  # builds the agreement from the policy it offered, and the consumer refuses an
  # agreement that differs from its request ("Policy in the contract agreement
  # is not equal to the one in the contract offer", #881 finding 17). This sent
  # the permission alone, which on 0.18 passed for the bare seeded offers and
  # lost the prohibitions of the standard policies (ADR-077). Empty prohibition
  # and obligation arrays are left out, as EDC refuses them.
  OFFER_POLICY=$(python3 -c '
import json, sys
policy = json.load(open(sys.argv[1]))
policy = {k: v for k, v in policy.items() if k != "@context" and v != []}
policy.setdefault("permission", [{"action": "use"}])
policy.update({"@context": "http://www.w3.org/ns/odrl.jsonld", "@id": sys.argv[2],
               "@type": "Offer", "assigner": sys.argv[3], "target": sys.argv[4]})
print(json.dumps(policy))
' "$policy_file" "$offer_id" "$ALPHAKLINIK_DID" "$asset_id")
  NEG_RESPONSE=$(mgmt_call POST "${MGMT_V}/participants/$PHARMACO_CTX/contractnegotiations" "{
    \"@context\": [\"$EDC_CTX\"],
    \"@type\": \"ContractRequest\",
    \"counterPartyAddress\": \"$ALPHAKLINIK_DSP\",
    \"protocol\": \"$DSP_PROTOCOL\",
    \"callbackAddresses\": $(callback_addresses contract.negotiation),
    \"policy\": $OFFER_POLICY
  }")

  NEG_ID=$(echo "$NEG_RESPONSE" | python3 -c "
import json, sys
d = json.load(sys.stdin)
print(d.get('@id', ''))
" 2>/dev/null || echo "")

  if [ -z "$NEG_ID" ]; then
    echo "    ❌ Negotiation failed to start"
    ERR=$(echo "$NEG_RESPONSE" | head -c 200)
    echo "    Error: $ERR"
    FAILED=$((FAILED + 1))
    continue
  fi

  echo "    Negotiation ID: ${NEG_ID:0:40}..."

  # An offer that asks for an attested purpose (ehds:attestedPurpose, ADR-090)
  # admits only a consumer holding a DataProcessingPurposeCredential for it.
  # PharmaCo holds none: AlphaKasse DE does, for the bonus programme that
  # scripts/seed-second-data-space.sh offers (#934). The connector must refuse
  # PharmaCo, so TERMINATED is the result to expect, and FINALIZED a failure.
  if grep -q 'attestedPurpose' "$policy_file"; then
    echo -n "    Purpose not attested for PharmaCo, waiting for TERMINATED..."
    FINAL_STATE=$(poll_state \
      "${MGMT_V}/participants/$PHARMACO_CTX/contractnegotiations/$NEG_ID" \
      "TERMINATED" "$asset_id")
    echo " $FINAL_STATE"
    if [ "$FINAL_STATE" = "TERMINATED" ]; then
      ok "$asset_id: refused, PharmaCo holds no credential for the purpose (ADR-090)"
    else
      echo "    ❌ The connector admitted a consumer without the attested purpose: $FINAL_STATE"
      FAILED=$((FAILED + 1))
    fi
    continue
  fi

  # --- 3b: Poll until FINALIZED ---
  echo -n "    Waiting for FINALIZED..."
  FINAL_STATE=$(poll_state \
    "${MGMT_V}/participants/$PHARMACO_CTX/contractnegotiations/$NEG_ID" \
    "FINALIZED" "$asset_id")

  if [ "$FINAL_STATE" != "FINALIZED" ]; then
    echo " $FINAL_STATE"
    echo "    ❌ Negotiation ended in state: $FINAL_STATE"
    FAILED=$((FAILED + 1))
    continue
  fi
  echo " ✅"

  # --- 3c: Extract agreement ID ---
  AGREEMENT_ID=$(mgmt_call GET "${MGMT_V}/participants/$PHARMACO_CTX/contractnegotiations/$NEG_ID" \
    | python3 -c "
import json, sys
d = json.load(sys.stdin)
print(d.get('contractAgreementId', ''))
" 2>/dev/null || echo "")

  echo "    Agreement: ${AGREEMENT_ID:0:40}..."

  # --- 3d: Initiate HttpData-PULL transfer ---
  echo "    Initiating data transfer (HttpData-PULL)..."
  TP_RESPONSE=$(mgmt_call POST "${MGMT_V}/participants/$PHARMACO_CTX/transferprocesses" "{
    \"@context\": [\"$EDC_CTX\"],
    \"@type\": \"TransferRequest\",
    \"counterPartyAddress\": \"$ALPHAKLINIK_DSP\",
    \"protocol\": \"$DSP_PROTOCOL\",
    \"contractId\": \"$AGREEMENT_ID\",
    \"assetId\": \"$asset_id\",
    \"transferType\": \"HttpData-PULL\",
    \"callbackAddresses\": $(callback_addresses transfer.process),
    \"dataDestination\": { \"@type\": \"DataAddress\", \"type\": \"HttpProxy\" }
  }")

  TP_ID=$(echo "$TP_RESPONSE" | python3 -c "
import json, sys
d = json.load(sys.stdin)
print(d.get('@id', ''))
" 2>/dev/null || echo "")

  if [ -z "$TP_ID" ]; then
    echo "    ⚠️  Transfer request failed"
    ERR=$(echo "$TP_RESPONSE" | head -c 200)
    echo "    Error: $ERR"
    ok "$asset_id — NEGOTIATED (transfer failed)"
    continue
  fi

  echo "    Transfer ID: ${TP_ID:0:40}..."

  # --- 3e: Poll until STARTED ---
  echo -n "    Waiting for STARTED..."
  TP_STATE=$(poll_state \
    "${MGMT_V}/participants/$PHARMACO_CTX/transferprocesses/$TP_ID" \
    "STARTED" "$asset_id")

  if [ "$TP_STATE" = "STARTED" ]; then
    echo " ✅"
    ok "$asset_id — NEGOTIATED + TRANSFER STARTED"
  else
    echo " $TP_STATE"
    warn "$asset_id — NEGOTIATED but transfer state: $TP_STATE"
  fi
done < <(echo "$OFFERS")

echo ""

# --- 3f: One negotiation that ends without an agreement ---
# A data space also holds negotiations that end without an agreement, and the
# UI and J38 show them. PharmaCo asks for the first offer with a policy that
# adds a prohibition AlphaKlinik never offered. AlphaKlinik accepts the request
# and builds the agreement from the policy it offered; PharmaCo's connector
# rejects that agreement because it differs from the request ("Policy in the
# contract agreement is not equal to the one in the contract offer", the check
# 3a describes, #881 finding 17), and both sides end TERMINATED. Run on EDC 1.0
# on 2026-11-09 (#951). A run that ends anywhere else only warns: the
# agreements above are what the seed is for.
REFUSED=$(echo "$OFFERS" | head -1)
if [ -n "$REFUSED" ]; then
  IFS='|' read -r asset_id offer_id policy_file <<<"$REFUSED"
  echo "  [$asset_id] a request with a policy AlphaKlinik never offered"
  REFUSED_POLICY=$(python3 -c '
import json, sys
policy = json.load(open(sys.argv[1]))
policy = {k: v for k, v in policy.items() if k != "@context" and v != []}
policy.setdefault("permission", [{"action": "use"}])
policy["prohibition"] = policy.get("prohibition", []) + [{"action": "distribute"}]
policy.update({"@context": "http://www.w3.org/ns/odrl.jsonld", "@id": sys.argv[2],
               "@type": "Offer", "assigner": sys.argv[3], "target": sys.argv[4]})
print(json.dumps(policy))
' "$policy_file" "$offer_id" "$ALPHAKLINIK_DID" "$asset_id")
  REFUSED_ID=$(mgmt_call POST "${MGMT_V}/participants/$PHARMACO_CTX/contractnegotiations" "{
    \"@context\": [\"$EDC_CTX\"],
    \"@type\": \"ContractRequest\",
    \"counterPartyAddress\": \"$ALPHAKLINIK_DSP\",
    \"protocol\": \"$DSP_PROTOCOL\",
    \"callbackAddresses\": $(callback_addresses contract.negotiation),
    \"policy\": $REFUSED_POLICY
  }" | python3 -c "
import json, sys
print(json.load(sys.stdin).get('@id', ''))
" 2>/dev/null || echo "")
  if [ -z "$REFUSED_ID" ]; then
    warn "$asset_id: the altered request did not start"
  else
    echo -n "    Waiting for TERMINATED..."
    REFUSED_STATE=$(poll_state \
      "${MGMT_V}/participants/$PHARMACO_CTX/contractnegotiations/$REFUSED_ID" \
      "TERMINATED" "$asset_id")
    echo " $REFUSED_STATE"
    if [ "$REFUSED_STATE" = "TERMINATED" ]; then
      ok "$asset_id: agreement rejected by PharmaCo: TERMINATED"
    else
      warn "$asset_id: the altered request ended in $REFUSED_STATE, not TERMINATED"
    fi
  fi
fi

echo ""

# =============================================================================
# Step 4: MedReg discovers AlphaKlinik's catalog (operator oversight)
# =============================================================================
echo "────────────────────────────────────────────────"
echo "Step 4: MedReg discovers AlphaKlinik's catalog (operator)"
echo "────────────────────────────────────────────────"

MEDREG_CATALOG=$(catalog_request "$MEDREG_CTX" "$ALPHAKLINIK_DSP" "$ALPHAKLINIK_DID")

MEDREG_DATASETS=$(echo "$MEDREG_CATALOG" | python3 -c "
import json, sys
d = json.load(sys.stdin)
datasets = d.get('dataset', d.get('dcat:dataset', []))
if isinstance(datasets, dict): datasets = [datasets]
print(len(datasets))
" 2>/dev/null || echo "0")

echo "  MedReg sees $MEDREG_DATASETS dataset(s) from Clinic"
ok "Operator catalog discovery verified"
echo ""

# =============================================================================
# Step 5: Verify all contract negotiations
# =============================================================================
echo "────────────────────────────────────────────────"
echo "Step 5: Verify Contract Negotiations & Transfers"
echo "────────────────────────────────────────────────"

# PharmaCo negotiations
PHARMACO_NEG_COUNT=$(mgmt_call POST "${MGMT_V}/participants/$PHARMACO_CTX/contractnegotiations/request" \
  "{\"@context\":[\"$EDC_CTX\"],\"@type\":\"QuerySpec\"}" \
  | python3 -c "
import json, sys
data = json.load(sys.stdin)
items = data if isinstance(data, list) else []
finalized = [n for n in items if n.get('state') == 'FINALIZED']
print(f'{len(finalized)}/{len(items)}')
for n in items:
    nid = n.get('@id','?')[:20]
    state = n.get('state','?')
    aid = n.get('contractAgreementId','—')[:20]
    print(f'    {nid}... {state} agreement={aid}...')
" 2>/dev/null || echo "QUERY-FAILED")

echo "  PharmaCo negotiations (FINALIZED/total): $PHARMACO_NEG_COUNT"

# PharmaCo transfers
PHARMACO_TP_COUNT=$(mgmt_call POST "${MGMT_V}/participants/$PHARMACO_CTX/transferprocesses/request" \
  "{\"@context\":[\"$EDC_CTX\"],\"@type\":\"QuerySpec\"}" \
  | python3 -c "
import json, sys
data = json.load(sys.stdin)
items = data if isinstance(data, list) else []
started = [t for t in items if t.get('state') == 'STARTED']
print(f'{len(started)}/{len(items)}')
for t in items:
    tid = t.get('@id','?')[:20]
    state = t.get('state','?')
    asset = t.get('assetId','?')
    print(f'    {tid}... {state} asset={asset}')
" 2>/dev/null || echo "QUERY-FAILED")

echo "  PharmaCo transfers (STARTED/total): $PHARMACO_TP_COUNT"

# Clinic (provider side)
LMC_NEG_COUNT=$(mgmt_call POST "${MGMT_V}/participants/$LMC_CTX/contractnegotiations/request" \
  "{\"@context\":[\"$EDC_CTX\"],\"@type\":\"QuerySpec\"}" \
  | python3 -c "
import json, sys
data = json.load(sys.stdin)
items = data if isinstance(data, list) else []
print(len(items))
" 2>/dev/null || echo "0")

echo "  AlphaKlinik has $LMC_NEG_COUNT contract negotiation(s) (provider side)"

echo ""
echo "════════════════════════════════════════════════"
echo "Phase 4b Summary"
echo "════════════════════════════════════════════════"
echo ""
echo "  PharmaCo Research AG → AlphaKlinik Berlin:"
echo "    Catalog datasets:   $DATASET_COUNT"
echo "    Negotiations:       $PHARMACO_NEG_COUNT (FINALIZED/total)"
echo "    Transfers:          $PHARMACO_TP_COUNT (STARTED/total)"
echo ""
echo "  MedReg DE → AlphaKlinik Berlin:"
echo "    Catalog datasets:   $MEDREG_DATASETS"
echo ""

for pair in "negotiations:$PHARMACO_NEG_COUNT" "transfers:$PHARMACO_TP_COUNT"; do
  case "${pair#*:}" in
    QUERY-FAILED)
      echo "  ❌ Could not read PharmaCo ${pair%%:*} — the management API did not"
      echo "     return usable JSON. A 500 here usually means the EDC store schema"
      echo "     does not match the connector build (issue #169)."
      FAILED=$((FAILED + 1))
      ;;
  esac
done

if [ "$FAILED" -gt 0 ]; then
  echo ""
  echo "  ❌ Phase 4b FAILED — ${FAILED} problem(s) above."
  echo "     Not exiting 0: seed-all.sh phases are strictly ordered and later"
  echo "     phases assume this one produced FINALIZED negotiations."
  exit 1
fi

ok "Phase 4b: Contract Negotiation & Data Transfer complete"
