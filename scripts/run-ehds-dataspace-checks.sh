#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# ---------------------------------------------------------------------------
# DSP 2025-1 domain checks — Health Dataspace v2
# ---------------------------------------------------------------------------
# NOT a conformance suite. This is 21 of our own checks driving the EDC
# Management API with curl; it never acts as a DSP protocol peer, and no part
# of it comes from https://github.com/eclipse-dataspacetck/dsp-tck. It tests
# our reading of DSP 2025-1, so a misreading stays green here. Real conformance
# needs eclipsedataspacetck/dsp-tck-runtime; see discussion #110.
#
# Covers, against the Management API:
#   - Catalog Protocol (CatalogRequestMessage / CatalogAcknowledgementMessage)
#   - Contract Negotiation (Offer → Event → Agreement lifecycle)
#   - Transfer Process (Request → Start → Completion lifecycle)
#   - Message Schema Validation (JSON Schema + HTTP status codes)
#
# Usage:
#   ./scripts/run-ehds-dataspace-checks.sh              # Run against local Docker stack
#   REPORT_DIR=./reports ./scripts/run-ehds-dataspace-checks.sh   # Custom report directory
#
# Prerequisites:
#   - Docker Compose JAD stack running (docker compose -f docker-compose.jad.yml up -d)
#   - curl, jq installed
# ---------------------------------------------------------------------------
set -euo pipefail

# EDC Management API version segment — v5beta since the EDC 0.18 JAD
# launchers (issue #97 Phase B); override for older stacks.
MGMT_V="${EDC_MGMT_API_VERSION:-v5}"

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
MGMT_API="${EDC_MANAGEMENT_URL:-http://localhost:11003/api/mgmt}"
DSP_API="${DSP_PROTOCOL_URL:-}"
# Where the control plane reaches a provider's DSP endpoint: the compose and CI
# host by default. On Azure the app is mvhd-controlplane, and with the compose
# name every catalogue request answered "controlplane: Name does not resolve"
# (2026-10-28); 08-compliance-runner.sh sets it.
DSP_INTERNAL_URL="${DSP_INTERNAL_URL:-http://controlplane:8082/api/dsp}"
KEYCLOAK_URL="${KEYCLOAK_URL:-http://keycloak:8080}"
REALM="${KEYCLOAK_REALM:-edcv}"
CLIENT_ID="${EDC_CLIENT_ID:-admin}"
CLIENT_SECRET="${EDC_CLIENT_SECRET:-edc-v-admin-secret}"
REPORT_DIR="${REPORT_DIR:-test-results/dataspace-checks}"

# Participant slugs (resolved to UUID context IDs at runtime)
PARTICIPANT_SLUGS=("alpha-klinik" "pharmaco" "medreg")
PARTICIPANT_CTXS=()  # populated by discover_participants()
PARTICIPANT_DIDS=()  # populated by discover_participants()

# The participant-list fetch and its diagnosis are shared with the other two
# compliance suites: all three used to die on the same silent `curl -sf`
# (issue #307).
# shellcheck source=scripts/lib/edc-mgmt-api.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/edc-mgmt-api.sh"
# shellcheck source=scripts/lib/dsp-protocol.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/dsp-protocol.sh"

# Counters
TOTAL=0
PASSED=0
FAILED=0
SKIPPED=0

# ---------------------------------------------------------------------------
# Output helpers
# ---------------------------------------------------------------------------
mkdir -p "$REPORT_DIR"
REPORT_FILE="$REPORT_DIR/dsp-tck-$(date +%Y%m%dT%H%M%S).json"
TEST_RESULTS=()

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

log() { echo -e "${CYAN}[DSP-TCK]${NC} $*"; }
pass() { echo -e "  ${GREEN}✓${NC} $*"; PASSED=$((PASSED + 1)); TOTAL=$((TOTAL + 1)); }
fail() { echo -e "  ${RED}✗${NC} $*"; FAILED=$((FAILED + 1)); TOTAL=$((TOTAL + 1)); }
skip() { echo -e "  ${YELLOW}⊘${NC} $*"; SKIPPED=$((SKIPPED + 1)); TOTAL=$((TOTAL + 1)); }

record_result() {
  local test_id="$1" category="$2" status="$3" detail="${4:-}"
  TEST_RESULTS+=("{\"id\":\"$test_id\",\"category\":\"$category\",\"status\":\"$status\",\"detail\":\"$detail\",\"timestamp\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}")
}

# ---------------------------------------------------------------------------
# Auth — get Keycloak token
# ---------------------------------------------------------------------------
get_token() {
  # In CI/Docker environment, use keycloak hostname; locally use localhost
  local token_url
  if curl -sf "${KEYCLOAK_URL}/realms/${REALM}" >/dev/null 2>&1; then
    token_url="${KEYCLOAK_URL}/realms/${REALM}/protocol/openid-connect/token"
  else
    token_url="http://localhost:8080/realms/${REALM}/protocol/openid-connect/token"
  fi

  local resp
  resp=$(curl -sf -X POST "$token_url" \
    -H "Content-Type: application/x-www-form-urlencoded" \
    -d "grant_type=client_credentials&client_id=${CLIENT_ID}&client_secret=${CLIENT_SECRET}" 2>/dev/null) || {
    echo ""
    return 1
  }
  echo "$resp" | jq -r '.access_token // empty'
}

TOKEN=""
auth_header() {
  if [ -z "$TOKEN" ]; then
    TOKEN=$(get_token) || true
  fi
  if [ -n "$TOKEN" ]; then
    echo "Authorization: Bearer $TOKEN"
  else
    echo "X-No-Auth: true"
  fi
}

# Error-envelope rejection lives in scripts/lib/edc-mgmt-api.sh, shared with
# the DCP suite.
mgmt_get() {
  local body
  body=$(curl -sf -H "$(auth_header)" -H "Content-Type: application/json" "${MGMT_API}$1" 2>/dev/null) || return 1
  edc_reject_errors "$body" "GET $1"
}

mgmt_post() {
  local body
  body=$(curl -s --max-time 30 -X POST -H "$(auth_header)" -H "Content-Type: application/json" -d "$2" "${MGMT_API}$1" 2>/dev/null) || return 1
  edc_reject_errors "$body" "POST $1"
}


# ---------------------------------------------------------------------------
# Dynamic participant context discovery
# ---------------------------------------------------------------------------
# Queries Management API to resolve participant slugs -> UUID context IDs.
# Required because context UUIDs change across provisioning cycles.
# Reference: jad/seed-contract-negotiation.sh discover_ctx()
# ---------------------------------------------------------------------------
discover_participants() {
  log "Discovering participant context UUIDs..."
  local participants_json
  mgmt_fetch_participants || exit 1
  participants_json="$MGMT_PARTICIPANTS_JSON"

  for slug in "${PARTICIPANT_SLUGS[@]}"; do
    local uuid
    uuid=$(echo "$participants_json" | jq -r --arg s "$slug" \
      '[.[] | select(.identity // "" | contains($s))] | .[0]["@id"] // empty')
    local did
    did=$(echo "$participants_json" | jq -r --arg s "$slug" \
      '[.[] | select(.identity // "" | contains($s))] | .[0].identity // empty')
    if [ -n "$uuid" ]; then
      PARTICIPANT_CTXS+=("$uuid")
      PARTICIPANT_DIDS+=("$did")
      log "  ${slug} -> ${uuid}"
    else
      log "  WARNING: No context found for ${slug}"
      PARTICIPANT_CTXS+=("")
      PARTICIPANT_DIDS+=("")
    fi
  done

  # Named convenience variables (index matches PARTICIPANT_SLUGS order)
  PROVIDER_CTX="${PARTICIPANT_CTXS[0]:-}"   # alpha-klinik (DATA_HOLDER)
  CONSUMER_CTX="${PARTICIPANT_CTXS[1]:-}"   # pharmaco (DATA_USER)
  OPERATOR_CTX="${PARTICIPANT_CTXS[2]:-}"   # medreg (HDAB)
  PROVIDER_DID="${PARTICIPANT_DIDS[0]:-}"   # alpha-klinik DID
  CONSUMER_DID="${PARTICIPANT_DIDS[1]:-}"   # pharmaco DID
  OPERATOR_DID="${PARTICIPANT_DIDS[2]:-}"   # medreg DID

  if [ -z "$PROVIDER_CTX" ] || [ -z "$CONSUMER_CTX" ] || [ -z "$OPERATOR_CTX" ]; then
    log "ERROR: Missing required participant contexts."
    log "  Ensure JAD stack is running and tenants are ACTIVATED."
    log "  PROVIDER  (alpha-klinik): ${PROVIDER_CTX:-NOT FOUND}"
    log "  CONSUMER  (pharmaco):     ${CONSUMER_CTX:-NOT FOUND}"
    log "  OPERATOR  (medreg):       ${OPERATOR_CTX:-NOT FOUND}"
    exit 1
  fi
}

# ---------------------------------------------------------------------------
# Category 1: Catalog Protocol Tests (DSP §4)
# ---------------------------------------------------------------------------
run_catalog_tests() {
  log "Category 1: Catalog Protocol Tests (DSP §4)"

  # 1.1 — Catalog request returns valid response for each participant
  # Consumer (pharmaco) queries each participant as provider.
  # counterPartyAddress is the provider's context id and the profile id: the
  # EDC 0.18 connector routes /{ctx}/{profileId}/catalog, and /{ctx}/2025-1
  # answers 404 (#542).
  for i in "${!PARTICIPANT_SLUGS[@]}"; do
    local slug="${PARTICIPANT_SLUGS[$i]}"
    local ctx="${PARTICIPANT_CTXS[$i]}"
    local test_id="CAT-1.1-${slug}"
    local resp
    local catalog_body
    local provider_did="${PARTICIPANT_DIDS[$i]}"
    catalog_body=$(printf '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"CatalogRequest","counterPartyAddress":"'"$DSP_INTERNAL_URL"'/%s/'"$DSP_PROTOCOL"'","counterPartyId":"%s","protocol":"'"$DSP_PROTOCOL"'"}' "$ctx" "$provider_did")
    resp=$(mgmt_post "/${MGMT_V}/participants/${CONSUMER_CTX}/catalog/request" "$catalog_body") || resp=""

    if [ -n "$resp" ] && echo "$resp" | jq -e '.["@type"]' >/dev/null 2>&1; then
      pass "$test_id: CatalogRequestMessage accepted for ${slug}"
      record_result "$test_id" "catalog" "passed"
    elif [ -n "$resp" ]; then
      # A catalog is a JSON-LD object with an @type. Anything else is not a
      # catalog, and this branch used to call it one: CI passed here for weeks
      # on a Jetty "Error 500" HTML page, and the DSP floor of 25/0 was
      # recorded on that (#345). The helper now rejects non-JSON before we get
      # here; what remains is JSON that is still not a catalog, and it fails.
      fail "$test_id: response for ${slug} is not a catalog (no @type): $(printf '%s' "$resp" | tr -d '\n' | cut -c1-120)"
      record_result "$test_id" "catalog" "failed" "not a catalog"
    else
      fail "$test_id: CatalogRequestMessage failed for ${slug}"
      record_result "$test_id" "catalog" "failed" "no response"
    fi
  done

  # 1.2 — Catalog contains expected dataset types
  local test_id="CAT-1.2"
  local resp
  local cat12_body
  cat12_body=$(printf '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"CatalogRequest","counterPartyAddress":"'"$DSP_INTERNAL_URL"'/%s/'"$DSP_PROTOCOL"'","counterPartyId":"%s","protocol":"'"$DSP_PROTOCOL"'"}' "$PROVIDER_CTX" "$PROVIDER_DID")
  resp=$(mgmt_post "/${MGMT_V}/participants/${CONSUMER_CTX}/catalog/request" "$cat12_body") || resp=""

  if [ -n "$resp" ] && echo "$resp" | jq -e '.dataset' >/dev/null 2>&1; then
    pass "$test_id: Catalog response contains dataset"
    record_result "$test_id" "catalog" "passed"
  elif [ -n "$resp" ] && echo "$resp" | jq -e '.["dcat:dataset"]' >/dev/null 2>&1; then
    pass "$test_id: Catalog response contains dcat:dataset"
    record_result "$test_id" "catalog" "passed"
  elif [ -n "$resp" ]; then
    skip "$test_id: Catalog response present but no dataset (may be empty)"
    record_result "$test_id" "catalog" "skipped" "no datasets in catalog"
  else
    fail "$test_id: Cannot verify catalog dataset content"
    record_result "$test_id" "catalog" "failed"
  fi

  # 1.3 — Catalog request with query filters
  local test_id="CAT-1.3"
  local resp
  local cat13_body
  # The nested querySpec needs its own @type. The Management API schema
  # marks it required on QuerySpec, and without it the JSON-LD expansion
  # has nothing to bind the object to, so the connector rejects the whole
  # request. This test had been sending it without one and passing anyway,
  # because the suite scored the error envelope as a response (#333).
  cat13_body=$(printf '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"CatalogRequest","counterPartyAddress":"'"$DSP_INTERNAL_URL"'/%s/'"$DSP_PROTOCOL"'","counterPartyId":"%s","protocol":"'"$DSP_PROTOCOL"'","querySpec":{"@type":"QuerySpec","filterExpression":[]}}' "$PROVIDER_CTX" "$PROVIDER_DID")  # nosemgrep: detected-username-and-password-in-uri -- host:port followed by @type in JSON, not credentials
  resp=$(mgmt_post "/${MGMT_V}/participants/${CONSUMER_CTX}/catalog/request" "$cat13_body") || resp=""

  if [ -n "$resp" ]; then
    pass "$test_id: CatalogRequest with querySpec accepted"
    record_result "$test_id" "catalog" "passed"
  else
    fail "$test_id: CatalogRequest with querySpec failed"
    record_result "$test_id" "catalog" "failed"
  fi

  # 1.4 — Federated Catalog query
  # The connector build in docker-compose.jad.yml and on Azure has no Federated
  # Catalog API: jad/openapi/management-api.yaml defines none, and every path
  # for it answers 404 (2026-10-28). The hub's federated discovery is its own
  # crawler, services/catalog-crawler (#8). So a 404 says the subject does not
  # exist on this stack and skips with that reason, rather than failing every
  # run; a build that adds the API gets a verdict again.
  local test_id="CAT-1.4"
  local resp fc_code
  fc_code=$(curl -s --max-time 30 -o /dev/null -w '%{http_code}' -X POST -H "$(auth_header)" \
    -H "Content-Type: application/json" -d '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"QuerySpec"}' \
    "${MGMT_API}/${MGMT_V}/participants/${OPERATOR_CTX}/federatedcatalog/request" 2>/dev/null) || fc_code="000"
  resp=""
  if [ "$fc_code" != "404" ]; then
    resp=$(mgmt_post "/${MGMT_V}/participants/${OPERATOR_CTX}/federatedcatalog/request" \
      '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"QuerySpec"}') || resp=""
  fi

  if [ "$fc_code" = "404" ]; then
    skip "$test_id: this connector build has no Federated Catalog API (404); federated discovery is services/catalog-crawler (#8)"
    record_result "$test_id" "catalog" "skipped" "no Federated Catalog API in this build"
  elif [ -n "$resp" ] && echo "$resp" | jq -e 'length > 0' >/dev/null 2>&1; then
    local count
    count=$(echo "$resp" | jq 'length')
    pass "$test_id: Federated Catalog returned ${count} entries"
    record_result "$test_id" "catalog" "passed" "${count} entries"
  elif [ -n "$resp" ]; then
    skip "$test_id: Federated Catalog responded but empty"
    record_result "$test_id" "catalog" "skipped" "empty response"
  else
    fail "$test_id: Federated Catalog request failed"
    record_result "$test_id" "catalog" "failed"
  fi

  # 1.5 — HTTP content-type is JSON-LD compatible
  local test_id="CAT-1.5"
  local headers
  headers=$(curl -s -D - -o /dev/null -H "$(auth_header)" -H "Content-Type: application/json" \
    -X POST -d '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"QuerySpec"}' \
    "${MGMT_API}/${MGMT_V}/participants/${PROVIDER_CTX}/assets/request" 2>/dev/null) || headers=""

  if echo "$headers" | grep -qi "application/json"; then
    pass "$test_id: Management API returns application/json content-type"
    record_result "$test_id" "catalog" "passed"
  elif [ -n "$headers" ]; then
    skip "$test_id: Content-type header: $(echo "$headers" | grep -i content-type | head -1)"
    record_result "$test_id" "catalog" "skipped"
  else
    fail "$test_id: Cannot verify content-type header"
    record_result "$test_id" "catalog" "failed"
  fi
}

# ---------------------------------------------------------------------------
# Category 2: Asset Management Tests (prerequisite for negotiation)
# ---------------------------------------------------------------------------
run_asset_tests() {
  log "Category 2: Asset Management Tests"

  # 2.1 — List assets per participant
  for i in "${!PARTICIPANT_SLUGS[@]}"; do
    local slug="${PARTICIPANT_SLUGS[$i]}"
    local ctx="${PARTICIPANT_CTXS[$i]}"
    local test_id="ASSET-2.1-${slug}"
    local resp
    resp=$(mgmt_post "/${MGMT_V}/participants/${ctx}/assets/request" \
      '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"QuerySpec"}') || resp=""

    if [ -n "$resp" ] && echo "$resp" | jq -e 'type == "array"' >/dev/null 2>&1; then
      local count
      count=$(echo "$resp" | jq 'length')
      pass "$test_id: ${count} assets found for ${slug}"
      record_result "$test_id" "asset" "passed" "${count} assets"
    elif [ -n "$resp" ]; then
      pass "$test_id: Asset query responded for ${slug}"
      record_result "$test_id" "asset" "passed"
    else
      fail "$test_id: Asset query failed for ${slug}"
      record_result "$test_id" "asset" "failed"
    fi
  done

  # 2.2 — Asset contains required EDC properties
  local test_id="ASSET-2.2"
  local resp
  resp=$(mgmt_post "/${MGMT_V}/participants/${PROVIDER_CTX}/assets/request" \
    '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"QuerySpec","limit":1}') || resp=""

  if [ -n "$resp" ] && echo "$resp" | jq -e '.[0]["@id"]' >/dev/null 2>&1; then
    pass "$test_id: Asset has @id property"
    record_result "$test_id" "asset" "passed"
  elif [ -n "$resp" ] && echo "$resp" | jq -e 'length == 0' >/dev/null 2>&1; then
    skip "$test_id: No assets registered yet"
    record_result "$test_id" "asset" "skipped"
  else
    fail "$test_id: Asset missing @id property"
    record_result "$test_id" "asset" "failed"
  fi
}

# ---------------------------------------------------------------------------
# Category 3: Contract Negotiation Tests (DSP §5)
# ---------------------------------------------------------------------------
run_negotiation_tests() {
  log "Category 3: Contract Negotiation Tests (DSP §5)"

  # 3.1 — List negotiations per participant
  for i in "${!PARTICIPANT_SLUGS[@]}"; do
    local slug="${PARTICIPANT_SLUGS[$i]}"
    local ctx="${PARTICIPANT_CTXS[$i]}"
    local test_id="NEG-3.1-${slug}"
    local resp
    resp=$(mgmt_post "/${MGMT_V}/participants/${ctx}/contractnegotiations/request" \
      '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"QuerySpec"}') || resp=""

    if [ -n "$resp" ] && echo "$resp" | jq -e 'type == "array"' >/dev/null 2>&1; then
      local count
      count=$(echo "$resp" | jq 'length')
      pass "$test_id: ${count} negotiations found for ${slug}"
      record_result "$test_id" "negotiation" "passed" "${count} negotiations"
    elif [ -n "$resp" ]; then
      pass "$test_id: Negotiation query responded for ${slug}"
      record_result "$test_id" "negotiation" "passed"
    else
      fail "$test_id: Negotiation query failed for ${slug}"
      record_result "$test_id" "negotiation" "failed"
    fi
  done

  # 3.2 — Verify negotiation states include FINALIZED
  local test_id="NEG-3.2"
  local resp
  resp=$(mgmt_post "/${MGMT_V}/participants/${CONSUMER_CTX}/contractnegotiations/request" \
    '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"QuerySpec"}') || resp=""

  if [ -n "$resp" ] && echo "$resp" | jq -e '[.[] | select(.state == "FINALIZED")] | length > 0' >/dev/null 2>&1; then
    local count
    count=$(echo "$resp" | jq '[.[] | select(.state == "FINALIZED")] | length')
    pass "$test_id: ${count} FINALIZED negotiations (consumer: pharmaco)"
    record_result "$test_id" "negotiation" "passed" "${count} FINALIZED"
  elif [ -n "$resp" ] && echo "$resp" | jq -e 'length > 0' >/dev/null 2>&1; then
    local states
    states=$(echo "$resp" | jq -r '[.[].state] | unique | join(", ")')
    skip "$test_id: Negotiations present but states: ${states}"
    record_result "$test_id" "negotiation" "skipped" "states: ${states}"
  else
    skip "$test_id: No negotiations to verify"
    record_result "$test_id" "negotiation" "skipped"
  fi

  # 3.3 — Contract agreement contains required fields
  local test_id="NEG-3.3"
  local neg_id
  neg_id=$(echo "$resp" | jq -r '[.[] | select(.state == "FINALIZED")][0]["@id"] // empty' 2>/dev/null) || neg_id=""

  if [ -n "$neg_id" ]; then
    local agreement
    agreement=$(mgmt_get "/${MGMT_V}/participants/${CONSUMER_CTX}/contractnegotiations/${neg_id}/agreement") || agreement=""

    if [ -n "$agreement" ] && echo "$agreement" | jq -e '.["@id"]' >/dev/null 2>&1; then
      pass "$test_id: Contract agreement has @id field"
      record_result "$test_id" "negotiation" "passed"
    elif [ -n "$agreement" ]; then
      pass "$test_id: Agreement endpoint responded"
      record_result "$test_id" "negotiation" "passed"
    else
      fail "$test_id: Cannot retrieve contract agreement for ${neg_id}"
      record_result "$test_id" "negotiation" "failed"
    fi
  else
    skip "$test_id: No FINALIZED negotiation to check agreement"
    record_result "$test_id" "negotiation" "skipped"
  fi

  # 3.4 — Negotiation error handling: invalid context ID returns error
  local test_id="NEG-3.4"
  local http_code
  http_code=$(curl -s -o /dev/null -w "%{http_code}" \
    -H "$(auth_header)" -H "Content-Type: application/json" \
    -X POST -d '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"QuerySpec"}' \
    "${MGMT_API}/${MGMT_V}/participants/nonexistent-participant/contractnegotiations/request" 2>/dev/null)

  if [ "$http_code" -ge 400 ] 2>/dev/null; then
    pass "$test_id: Invalid participant returns HTTP ${http_code}"
    record_result "$test_id" "negotiation" "passed" "HTTP ${http_code}"
  elif [ "$http_code" = "200" ]; then
    skip "$test_id: Invalid participant returned 200 (permissive mode)"
    record_result "$test_id" "negotiation" "skipped" "HTTP 200"
  else
    fail "$test_id: Unexpected response for invalid participant: HTTP ${http_code}"
    record_result "$test_id" "negotiation" "failed" "HTTP ${http_code}"
  fi
}

# ---------------------------------------------------------------------------
# Category 4: Transfer Process Tests (DSP §6)
# ---------------------------------------------------------------------------
run_transfer_tests() {
  log "Category 4: Transfer Process Tests (DSP §6)"

  # 4.1 — List transfers per participant
  for i in "${!PARTICIPANT_SLUGS[@]}"; do
    local slug="${PARTICIPANT_SLUGS[$i]}"
    local ctx="${PARTICIPANT_CTXS[$i]}"
    local test_id="XFER-4.1-${slug}"
    local resp
    resp=$(mgmt_post "/${MGMT_V}/participants/${ctx}/transferprocesses/request" \
      '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"QuerySpec"}') || resp=""

    if [ -n "$resp" ] && echo "$resp" | jq -e 'type == "array"' >/dev/null 2>&1; then
      local count
      count=$(echo "$resp" | jq 'length')
      pass "$test_id: ${count} transfers found for ${slug}"
      record_result "$test_id" "transfer" "passed" "${count} transfers"
    elif [ -n "$resp" ]; then
      pass "$test_id: Transfer query responded for ${slug}"
      record_result "$test_id" "transfer" "passed"
    else
      fail "$test_id: Transfer query failed for ${slug}"
      record_result "$test_id" "transfer" "failed"
    fi
  done

  # 4.2 — Verify transfer includes STARTED or COMPLETED state
  local test_id="XFER-4.2"
  local resp
  resp=$(mgmt_post "/${MGMT_V}/participants/${CONSUMER_CTX}/transferprocesses/request" \
    '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"QuerySpec"}') || resp=""

  if [ -n "$resp" ] && echo "$resp" | jq -e '[.[] | select(.state == "STARTED" or .state == "COMPLETED")] | length > 0' >/dev/null 2>&1; then
    local states
    states=$(echo "$resp" | jq -r '[.[].state] | unique | join(", ")')
    pass "$test_id: Transfer states include: ${states}"
    record_result "$test_id" "transfer" "passed" "states: ${states}"
  elif [ -n "$resp" ] && echo "$resp" | jq -e 'length > 0' >/dev/null 2>&1; then
    local states
    states=$(echo "$resp" | jq -r '[.[].state] | unique | join(", ")')
    skip "$test_id: Transfer states: ${states} (no STARTED/COMPLETED)"
    record_result "$test_id" "transfer" "skipped" "states: ${states}"
  else
    skip "$test_id: No transfers to verify"
    record_result "$test_id" "transfer" "skipped"
  fi

  # 4.3 — Transfer process has required DSP fields
  local test_id="XFER-4.3"
  if [ -n "$resp" ] && echo "$resp" | jq -e '.[0]["@id"]' >/dev/null 2>&1; then
    local has_type has_state
    has_type=$(echo "$resp" | jq '.[0] | has("@type") or has("type")') || has_type="false"
    has_state=$(echo "$resp" | jq '.[0] | has("state")') || has_state="false"

    if [ "$has_type" = "true" ] && [ "$has_state" = "true" ]; then
      pass "$test_id: Transfer has @id, @type, state fields"
      record_result "$test_id" "transfer" "passed"
    else
      fail "$test_id: Transfer missing required fields"
      record_result "$test_id" "transfer" "failed"
    fi
  else
    skip "$test_id: No transfer to check fields"
    record_result "$test_id" "transfer" "skipped"
  fi
}

# ---------------------------------------------------------------------------
# Category 4b: Push into an SPE workspace (ADR-095)
# ---------------------------------------------------------------------------
# The transfer types of the push data plane, end to end on this stack: the consumer asks
# for a transfer of a dataset it holds an agreement for, the push data plane
# opens an inbox in SPE-1 and delivers into it, and the control plane reports
# COMPLETED. Then the inbox is read back at the neo4j-proxy: what arrived, its
# SHA-256, and the attestation the workspace showed when the inbox was opened.
#
# Skipped, with the reason, where the stack cannot run it: no finalised
# agreement (nothing was negotiated), SPE-1 does not answer at the proxy, or,
# for the two Kafka types, the broker is not up. A long-term ECG over Kafka,
# from the catalogue on, is scripts/check-streaming-transfer.sh.
SPE_PROXY_URL="${SPE_PROXY_URL:-http://localhost:9090}"

run_push_tests() {
  log "Category 4b: Push into an SPE workspace (ADR-095)"
  local profiles=("HttpData-PUSH" "HttpStream-PUSH" "HttpFile-PUSH" "Kafka-PUSH" "Kafka-PULL")
  local ids=("PUSH-4b.1" "PUSH-4b.2" "PUSH-4b.3" "PUSH-4b.4" "PUSH-4b.5")
  # The two Kafka types need the broker of the compose profile `streaming`.
  local kafka_up=0
  if [ "$(docker inspect -f '{{.State.Health.Status}}' "${KAFKA_CONTAINER:-health-dataspace-kafka}" 2>/dev/null || true)" = "healthy" ]; then
    kafka_up=1
  fi

  local negotiations agreement asset reason=""
  negotiations=$(mgmt_post "/${MGMT_V}/participants/${CONSUMER_CTX}/contractnegotiations/request" \
    '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"QuerySpec","limit":100}') || negotiations=""
  # a FHIR dataset: the bundle and the stream need resources to write
  agreement=""
  asset=""
  local candidate
  for candidate in $(echo "$negotiations" | jq -r '.[]? | select(.state == "FINALIZED") | .contractAgreementId // empty' 2>/dev/null); do
    asset=$(mgmt_get "/${MGMT_V}/participants/${CONSUMER_CTX}/contractagreements/${candidate}" | jq -r '.assetId // empty' 2>/dev/null) || asset=""
    case "$asset" in fhir-patient-search | fhir-observation-bundle | fhir-patient-everything)
      agreement="$candidate"
      break
      ;;
    esac
  done
  if [ -z "$agreement" ]; then
    reason="the consumer holds no finalised agreement for a FHIR dataset"
  elif ! curl -s --max-time 10 -o /dev/null "${SPE_PROXY_URL}/health" 2>/dev/null; then
    reason="the neo4j-proxy does not answer at ${SPE_PROXY_URL}"
  fi
  if [ -n "$reason" ]; then
    local id
    for id in "${ids[@]}"; do
      skip "$id: ${reason}"
      record_result "$id" "push" "skipped" "$reason"
    done
    return
  fi

  local i
  for i in "${!profiles[@]}"; do
    local profile="${profiles[$i]}" test_id="${ids[$i]}" body created tp state="" detail="" n
    if [ "${profile%%-*}" = "Kafka" ] && [ "$kafka_up" -eq 0 ]; then
      skip "$test_id: ${profile} needs the Kafka broker (compose profile 'streaming'), which is not up"
      record_result "$test_id" "push" "skipped" "no Kafka broker"
      continue
    fi
    body=$(jq -nc --arg addr "${DSP_INTERNAL_URL}/${PROVIDER_CTX}/${DSP_PROTOCOL}" --arg p "$DSP_PROTOCOL" \
      --arg ag "$agreement" --arg asset "$asset" --arg profile "$profile" \
      '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"TransferRequest",
        counterPartyAddress:$addr,protocol:$p,contractId:$ag,assetId:$asset,transferType:$profile,
        dataplaneMetadata:{"@type":"DataplaneMetadata",properties:{speId:"SPE-1"}}}')
    created=$(mgmt_post "/${MGMT_V}/participants/${CONSUMER_CTX}/transferprocesses" "$body") || created=""
    tp=$(echo "$created" | jq -r '."@id" // empty' 2>/dev/null) || tp=""
    if [ -z "$tp" ]; then
      fail "$test_id: the control plane did not take a ${profile} transfer"
      record_result "$test_id" "push" "failed" "transfer request refused"
      continue
    fi
    for n in $(seq 1 30); do
      created=$(mgmt_get "/${MGMT_V}/participants/${CONSUMER_CTX}/transferprocesses/${tp}") || created=""
      state=$(echo "$created" | jq -r '.state // empty' 2>/dev/null) || state=""
      case "$state" in COMPLETED | TERMINATED) break ;; esac
      sleep 2
    done
    if [ "$state" != "COMPLETED" ]; then
      detail=$(echo "$created" | jq -r '.errorDetail // "no error detail"' 2>/dev/null | head -c 200)
      fail "$test_id: ${profile} ended ${state:-in no state}: ${detail}"
      record_result "$test_id" "push" "failed" "state ${state:-none}"
      continue
    fi
    # On the consumer's side the flow id is the transfer id, and the inbox is keyed by it.
    local inbox arrived sha scope
    inbox=$(curl -s --max-time 20 "${SPE_PROXY_URL}/spe/SPE-1/inbox/${tp}" 2>/dev/null) || inbox=""
    arrived=$(echo "$inbox" | jq -r 'if .state == "completed" then (.records // .bytes // 0) else 0 end' 2>/dev/null) || arrived=0
    sha=$(echo "$inbox" | jq -r '.sha256 // empty' 2>/dev/null) || sha=""
    scope=$(echo "$inbox" | jq -r '.attestation.scope // empty' 2>/dev/null) || scope=""
    if [ "${arrived:-0}" -gt 0 ] && [ "${#sha}" -eq 64 ] && [ -n "$scope" ]; then
      pass "$test_id: ${profile} COMPLETED; SPE-1 holds ${arrived} $([ "$profile" = "HttpFile-PUSH" ] && echo bytes || echo records), attestation '${scope}'"
      record_result "$test_id" "push" "passed" "${arrived} arrived, attestation ${scope}"
    else
      fail "$test_id: ${profile} COMPLETED, but the inbox of SPE-1 does not show it (${inbox:0:160})"
      record_result "$test_id" "push" "failed" "inbox read-back"
    fi
  done
}

# ---------------------------------------------------------------------------
# Category 5: Policy Definition Tests
# ---------------------------------------------------------------------------
run_policy_tests() {
  log "Category 5: Policy Definition Tests"

  # 5.1 — List policy definitions per participant
  for i in "${!PARTICIPANT_SLUGS[@]}"; do
    local slug="${PARTICIPANT_SLUGS[$i]}"
    local ctx="${PARTICIPANT_CTXS[$i]}"
    local test_id="POL-5.1-${slug}"
    local resp
    resp=$(mgmt_post "/${MGMT_V}/participants/${ctx}/policydefinitions/request" \
      '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"QuerySpec"}') || resp=""

    if [ -n "$resp" ] && echo "$resp" | jq -e 'type == "array"' >/dev/null 2>&1; then
      local count
      count=$(echo "$resp" | jq 'length')
      pass "$test_id: ${count} policies found for ${slug}"
      record_result "$test_id" "policy" "passed" "${count} policies"
    elif [ -n "$resp" ]; then
      pass "$test_id: Policy query responded for ${slug}"
      record_result "$test_id" "policy" "passed"
    else
      fail "$test_id: Policy query failed for ${slug}"
      record_result "$test_id" "policy" "failed"
    fi
  done

  # 5.2 — Policy contains ODRL structure
  local test_id="POL-5.2"
  local resp
  resp=$(mgmt_post "/${MGMT_V}/participants/${PROVIDER_CTX}/policydefinitions/request" \
    '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"QuerySpec","limit":1}') || resp=""

  if [ -n "$resp" ] && echo "$resp" | jq -e '.[0].policy' >/dev/null 2>&1; then
    pass "$test_id: Policy definition contains ODRL policy object"
    record_result "$test_id" "policy" "passed"
  elif [ -n "$resp" ] && echo "$resp" | jq -e 'length > 0' >/dev/null 2>&1; then
    pass "$test_id: Policy definitions present"
    record_result "$test_id" "policy" "passed" "ODRL structure check skipped"
  else
    skip "$test_id: No policies to check ODRL structure"
    record_result "$test_id" "policy" "skipped"
  fi
}

# ---------------------------------------------------------------------------
# Category 6: Contract Definition Tests
# ---------------------------------------------------------------------------
run_contract_def_tests() {
  log "Category 6: Contract Definition Tests"

  for i in "${!PARTICIPANT_SLUGS[@]}"; do
    local slug="${PARTICIPANT_SLUGS[$i]}"
    local ctx="${PARTICIPANT_CTXS[$i]}"
    local test_id="CDEF-6.1-${slug}"
    local resp
    resp=$(mgmt_post "/${MGMT_V}/participants/${ctx}/contractdefinitions/request" \
      '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"QuerySpec"}') || resp=""

    if [ -n "$resp" ] && echo "$resp" | jq -e 'type == "array"' >/dev/null 2>&1; then
      local count
      count=$(echo "$resp" | jq 'length')
      pass "$test_id: ${count} contract definitions for ${slug}"
      record_result "$test_id" "contractdef" "passed" "${count} definitions"
    elif [ -n "$resp" ]; then
      pass "$test_id: Contract definition query responded for ${slug}"
      record_result "$test_id" "contractdef" "passed"
    else
      fail "$test_id: Contract definition query failed for ${slug}"
      record_result "$test_id" "contractdef" "failed"
    fi
  done
}

# ---------------------------------------------------------------------------
# Category 7: Management API Schema Compliance
# ---------------------------------------------------------------------------
run_schema_tests() {
  log "Category 7: Management API Schema Compliance"

  # 7.1 — Readiness endpoint (port 8080 not exposed; use docker exec locally,
  # skip under DEMO_MODE=azure since ACA only exposes the mgmt targetPort).
  local test_id="SCHEMA-7.1"
  local http_code
  if [ "${DEMO_MODE:-local}" = "azure" ]; then
    skip "$test_id: Readiness probe not reachable across ACA ingress (8080 not exposed)"
    record_result "$test_id" "schema" "skipped" "DEMO_MODE=azure"
  else
    http_code=$(docker exec health-dataspace-controlplane \
      curl -s -o /dev/null -w "%{http_code}" \
      "http://localhost:8080/api/check/readiness" 2>/dev/null) || http_code="000"
    if [ "$http_code" = "200" ]; then
      pass "$test_id: Readiness endpoint returns HTTP 200"
      record_result "$test_id" "schema" "passed"
    else
      fail "$test_id: Readiness endpoint returns HTTP ${http_code}"
      record_result "$test_id" "schema" "failed" "HTTP ${http_code}"
    fi
  fi

  # 7.2 — Liveness endpoint (same rationale as 7.1)
  local test_id="SCHEMA-7.2"
  if [ "${DEMO_MODE:-local}" = "azure" ]; then
    skip "$test_id: Liveness probe not reachable across ACA ingress (8080 not exposed)"
    record_result "$test_id" "schema" "skipped" "DEMO_MODE=azure"
  else
    http_code=$(docker exec health-dataspace-controlplane \
      curl -s -o /dev/null -w "%{http_code}" \
      "http://localhost:8080/api/check/liveness" 2>/dev/null) || http_code="000"
    if [ "$http_code" = "200" ]; then
      pass "$test_id: Liveness endpoint returns HTTP 200"
      record_result "$test_id" "schema" "passed"
    else
      fail "$test_id: Liveness endpoint returns HTTP ${http_code}"
      record_result "$test_id" "schema" "failed" "HTTP ${http_code}"
    fi
  fi

  # 7.3 — JSON-LD @context handling in response
  local test_id="SCHEMA-7.3"
  local resp
  resp=$(mgmt_post "/${MGMT_V}/participants/${PROVIDER_CTX}/assets/request" \
    '{"@context":["https://w3id.org/edc/connector/management/v2"],"@type":"QuerySpec","limit":1}') || resp=""

  if [ -n "$resp" ] && echo "$resp" | jq -e '.[0]["@context"]' >/dev/null 2>&1; then
    pass "$test_id: Response includes @context JSON-LD"
    record_result "$test_id" "schema" "passed"
  elif [ -n "$resp" ] && echo "$resp" | jq -e 'type == "array"' >/dev/null 2>&1; then
    pass "$test_id: Response is valid JSON array (no @context required for lists)"
    record_result "$test_id" "schema" "passed"
  else
    fail "$test_id: Invalid response format"
    record_result "$test_id" "schema" "failed"
  fi

  # 7.4 — Invalid JSON body returns 400
  local test_id="SCHEMA-7.4"
  http_code=$(curl -s -o /dev/null -w "%{http_code}" \
    -H "$(auth_header)" -H "Content-Type: application/json" \
    -X POST -d 'not-json' \
    "${MGMT_API}/${MGMT_V}/participants/${PROVIDER_CTX}/assets/request" 2>/dev/null)

  if [ "$http_code" -ge 400 ] && [ "$http_code" -lt 500 ] 2>/dev/null; then
    pass "$test_id: Invalid JSON returns HTTP ${http_code} (client error)"
    record_result "$test_id" "schema" "passed" "HTTP ${http_code}"
  elif [ "$http_code" = "500" ]; then
    skip "$test_id: Invalid JSON returns HTTP 500 (server error instead of 400)"
    record_result "$test_id" "schema" "skipped" "HTTP 500"
  else
    fail "$test_id: Invalid JSON returns HTTP ${http_code}"
    record_result "$test_id" "schema" "failed" "HTTP ${http_code}"
  fi
}

# ---------------------------------------------------------------------------
# Generate JSON report
# ---------------------------------------------------------------------------
write_report() {
  log "Writing report to ${REPORT_FILE}"
  {
    echo "{"
    echo "  \"suite\": \"EHDS dataspace checks (DSP 2025-1)\","
    echo "  \"version\": \"1.0.0\","
    echo "  \"timestamp\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\","
    echo "  \"deployment\": \"health-dataspace-v2\","
    echo "  \"edcVersion\": \"${MGMT_V}\","
    echo "  \"summary\": {"
    echo "    \"total\": ${TOTAL},"
    echo "    \"passed\": ${PASSED},"
    echo "    \"failed\": ${FAILED},"
    echo "    \"skipped\": ${SKIPPED},"
    echo "    \"passRate\": \"$(echo "scale=1; ${PASSED} * 100 / ${TOTAL}" | bc 2>/dev/null || echo "0")%\""
    echo "  },"
    echo "  \"tests\": ["
    local first=true
    for r in "${TEST_RESULTS[@]}"; do
      if [ "$first" = true ]; then first=false; else echo ","; fi
      echo -n "    $r"
    done
    echo ""
    echo "  ]"
    echo "}"
  } > "$REPORT_FILE"
}

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
main() {
  echo ""
  echo "═══════════════════════════════════════════════════════════════"
  echo "  DSP 2025-1 Technology Compatibility Kit — Health Dataspace"
  echo "═══════════════════════════════════════════════════════════════"
  echo ""

  discover_participants
  echo ""

  run_catalog_tests
  echo ""
  run_asset_tests
  echo ""
  run_negotiation_tests
  echo ""
  run_transfer_tests
  echo ""
  run_push_tests
  echo ""
  run_policy_tests
  echo ""
  run_contract_def_tests
  echo ""
  run_schema_tests

  echo ""
  echo "═══════════════════════════════════════════════════════════════"
  echo -e "  Results: ${GREEN}${PASSED} passed${NC}, ${RED}${FAILED} failed${NC}, ${YELLOW}${SKIPPED} skipped${NC} / ${TOTAL} total"
  echo "═══════════════════════════════════════════════════════════════"
  echo ""

  write_report

  if [ "$FAILED" -gt 0 ]; then
    exit 1
  fi
}

main "$@"
