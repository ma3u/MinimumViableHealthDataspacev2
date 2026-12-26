#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# Phase 1b (cont.): Register Data Assets on EDC-V
# =============================================================================
# Registers Neo4j-backed data assets on each participant's EDC-V instance
# via the ControlPlane Management API.
#
# Assets created (all fictional participants — see .github/copilot-instructions.md):
#   AlphaKlinik Berlin          (provider): FHIR Patient Search, FHIR Observation Bundle
#   Limburg Medical Centre      (provider): FHIR Patient, FHIR Cohort Bundle, OMOP Stats, HealthDCAT-AP Catalog
#   PharmaCo Research AG        (consumer): Research Data Request, OMOP Analytics Query
#   MedReg DE                   (operator): HealthDCAT-AP Catalog (federated)
#   Institut de Recherche Santé (operator): Research Catalog (federated)
#
# Prerequisites:
#   - All JAD services running
#   - scripts/seed-identity-layer.sh executed (participant contexts)
# =============================================================================
set -euo pipefail

# --- Configuration ---
CP_HOST="${CP_HOST:-http://localhost:11003}"
CP_MGMT="${CP_HOST}/api/mgmt"
KC_HOST="${KC_HOST:-http://localhost:8080}"
KC_REALM="edcv"
# Compose's admin client secret; on Azure the seed job passes the live one
# (.github/workflows/edc-seed-data-assets.yml, #542).
KC_CLIENT_SECRET="${KC_CLIENT_SECRET:-edc-v-admin-secret}"

# Neo4j Proxy as the data plane reaches it: compose's service name, or
# http://mvhd-neo4j-proxy inside the Azure environment.
NEO4J_PROXY_URL="${NEO4J_PROXY_URL:-http://neo4j-proxy:9090}"

# JSON-LD context required by EDC Management API v5alpha
EDC_CTX="https://w3id.org/edc/connector/management/v2"

# --- Colors ---
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

ok()   { echo -e "${GREEN}✓${NC} $*"; }
warn() { echo -e "${YELLOW}⚠${NC} $*"; }
fail() { echo -e "${RED}✗${NC} $*"; exit 1; }

# --- Obtain Keycloak token ---
get_token() {
  local token
  token=$(curl -sf -X POST "$KC_HOST/realms/$KC_REALM/protocol/openid-connect/token" \
    --data-urlencode grant_type=client_credentials --data-urlencode client_id=admin \
    --data-urlencode "client_secret=${KC_CLIENT_SECRET}" \
    | python3 -c "import json,sys; print(json.load(sys.stdin)['access_token'])")
  [ -n "$token" ] || fail "Failed to obtain Keycloak token"
  echo "$token"
}

# The Management API version is a path segment and differs per environment:
# this control plane serves v5beta, the one these seeds were written against
# served v5alpha, and a wrong segment is a 404 that became an empty body and a
# json.load crash (#345, the same class as #314). Probe once, in the order the
# shared library uses, and use whatever answers.
MGMT_V="${MGMT_V:-${EDC_MGMT_API_VERSION:-}}"
if [ -z "$MGMT_V" ]; then
  for _v in v5; do
    if [ "$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $(get_token)" "$CP_MGMT/${_v}/participants")" = "200" ]; then MGMT_V="$_v"; break; fi
  done
  [ -n "$MGMT_V" ] || { echo "ERROR: no Management API version answered at $CP_MGMT (tried v5)" >&2; exit 1; }
fi
echo "Management API version: $MGMT_V"

# --- Generic Management API call ---
# Usage: mgmt_call <method> <path> [json_body]
mgmt_call() {
  local method="$1"
  local path="$2"
  local body="${3:-}"
  local token
  token=$(get_token)

  local args=(-s -X "$method" "$CP_MGMT/$path" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer $token")

  if [ -n "$body" ]; then
    args+=(-d "$body")
  fi

  curl "${args[@]}"
}

# --- Create Asset ---
# Usage: create_asset <participant_ctx_id> <asset_id> <name> <description> <content_type> <data_address_json>
create_asset() {
  local ctx_id="$1"
  local asset_id="$2"
  local name="$3"
  local description="$4"
  local content_type="$5"
  local data_address="$6"

  local payload
  payload=$(python3 -c "
import json
asset = {
    '@context': ['$EDC_CTX'],
    '@type': 'Asset',
    '@id': '$asset_id',
    'properties': {
        'name': $(python3 -c "import json; print(json.dumps('$name'))"),
        'description': $(python3 -c "import json; print(json.dumps('$description'))"),
        'contenttype': '$content_type',
        'version': '1.0.0'
    },
    'dataAddress': $data_address
}
print(json.dumps(asset))
")

  local response
  response=$(mgmt_call POST "${MGMT_V}/participants/$ctx_id/assets" "$payload")

  if echo "$response" | python3 -c "import json,sys; d=json.load(sys.stdin); assert '@id' in d" 2>/dev/null; then
    local created_id
    created_id=$(echo "$response" | python3 -c "import json,sys; print(json.load(sys.stdin)['@id'])")
    ok "Asset '$name' created: $created_id"
  else
    echo "  Response: $response"
    warn "Asset '$name' may have failed"
  fi
}

# --- Create Policy Definition ---
# Usage: create_policy <participant_ctx_id> <policy_id> <policy_json>
create_policy() {
  local ctx_id="$1"
  local policy_id="$2"
  local policy_json="$3"

  local payload
  payload=$(python3 -c "
import json
policy_def = {
    '@context': ['$EDC_CTX'],
    '@type': 'PolicyDefinition',
    '@id': '$policy_id',
    'policy': $policy_json
}
print(json.dumps(policy_def))
")

  local response
  response=$(mgmt_call POST "${MGMT_V}/participants/$ctx_id/policydefinitions" "$payload")

  if echo "$response" | python3 -c "import json,sys; d=json.load(sys.stdin); assert '@id' in d" 2>/dev/null; then
    ok "Policy '$policy_id' created"
  elif mgmt_call PUT "${MGMT_V}/participants/$ctx_id/policydefinitions/$policy_id" "$payload" \
      | python3 -c "import sys; t=sys.stdin.read().strip(); assert not t or 'error' not in t.lower()" 2>/dev/null; then
    # It existed: a re-seed now replaces it, so a changed policy reaches the
    # connector (the standard policies, ADR-077). It used to be skipped.
    ok "Policy '$policy_id' updated"
  else
    echo "  Response: $response"
    warn "Policy '$policy_id' may have failed"
  fi
}

# --- The standard policies (ADR-077) ---
# jad/policies/<id>.json, the same files the hub's checker tests
# (ui/__tests__/unit/lib/standard-policies.test.ts). The Azure job ships the
# folder next to this script.
POLICY_DIR="${POLICY_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/policies}"
standard_policy() {
  python3 -c "import json,sys; print(json.dumps(json.load(open(sys.argv[1]))))" \
    "$POLICY_DIR/$1.json"
}

# --- Create Contract Definition ---
# Usage: create_contract_def <participant_ctx_id> <contract_def_id> <access_policy_id> <contract_policy_id> <asset_selector_json>
create_contract_def() {
  local ctx_id="$1"
  local contract_def_id="$2"
  local access_policy_id="$3"
  local contract_policy_id="$4"
  local selector="$5"

  local payload
  payload=$(python3 -c "
import json
cd = {
    '@context': ['$EDC_CTX'],
    '@type': 'ContractDefinition',
    '@id': '$contract_def_id',
    'accessPolicyId': '$access_policy_id',
    'contractPolicyId': '$contract_policy_id',
    'assetsSelector': $selector
}
print(json.dumps(cd))
")

  local response
  response=$(mgmt_call POST "${MGMT_V}/participants/$ctx_id/contractdefinitions" "$payload")

  if echo "$response" | python3 -c "import json,sys; d=json.load(sys.stdin); assert '@id' in d" 2>/dev/null; then
    ok "Contract definition '$contract_def_id' created"
  elif mgmt_call PUT "${MGMT_V}/participants/$ctx_id/contractdefinitions" "$payload" \
      | python3 -c "import sys; t=sys.stdin.read().strip(); assert not t or 'error' not in t.lower()" 2>/dev/null; then
    ok "Contract definition '$contract_def_id' updated"
  else
    echo "  Response: $response"
    warn "Contract definition '$contract_def_id' may have failed"
  fi
}

# =============================================================================
# Discover participant context IDs
# =============================================================================
echo "================================================"
echo "Phase 1b (cont.): Register Data Assets on EDC-V"
echo "================================================"
echo ""

# Discover context ID directly from EDC-V management API by DID slug.
# TenantManager is NOT used here: old tenants can carry stale context IDs from
# previous provisioning runs, causing assets to be registered against wrong contexts.
discover_ctx_edcv() {
  local slug="$1"
  curl -sf -H "Authorization: Bearer $(get_token)" "$CP_MGMT/${MGMT_V}/participants" \
    | python3 -c "
import json, sys
slug = '$slug'
participants = json.load(sys.stdin)
if isinstance(participants, dict):
    participants = [participants]
for p in participants:
    identity = p.get('identity', '')
    pid = p.get('participantId', identity)
    ctx = p.get('@id', '')
    if slug in identity or slug in pid:
        print(ctx)
        sys.exit(0)
print('')
"
}

echo "Discovering participant context IDs from EDC-V management API..."
ALPHA_KLINIK_CTX=$(discover_ctx_edcv "alpha-klinik")
LMC_CTX=$(discover_ctx_edcv "lmc")
PHARMACO_CTX=$(discover_ctx_edcv "pharmaco")
MEDREG_CTX=$(discover_ctx_edcv "medreg")
IRS_CTX=$(discover_ctx_edcv "irs")

[ -n "$ALPHA_KLINIK_CTX" ] || { warn "AlphaKlinik context not found in EDC-V"; }
[ -n "$LMC_CTX" ]          || { warn "LMC context not found in EDC-V"; }
[ -n "$PHARMACO_CTX" ]     || { warn "PharmaCo context not found in EDC-V"; }
[ -n "$MEDREG_CTX" ]       || { warn "MedReg context not found in EDC-V"; }
[ -n "$IRS_CTX" ]          || { warn "IRS context not found in EDC-V"; }


echo ""
echo "Participant Context IDs:"
echo "  AlphaKlinik Berlin:          $ALPHA_KLINIK_CTX"
echo "  Limburg Medical Centre:      $LMC_CTX"
echo "  PharmaCo Research AG:        $PHARMACO_CTX"
echo "  MedReg DE:                   $MEDREG_CTX"
echo "  Institut de Recherche Santé: $IRS_CTX"
echo ""

# =============================================================================
# Step 0: Create Data Assets on AlphaKlinik Berlin (Provider)
# =============================================================================
echo "────────────────────────────────────────────────"
echo "Step 0: Register Data Assets on AlphaKlinik Berlin"
echo "────────────────────────────────────────────────"

create_asset "$ALPHA_KLINIK_CTX" "fhir-patient-search" \
  "FHIR Patient Search" \
  "Search FHIR R4 patients by demographics and conditions. Maps to Neo4j Patient nodes." \
  "application/fhir+json" \
  "{\"@type\":\"DataAddress\",\"type\":\"HttpData\",\"baseUrl\":\"$NEO4J_PROXY_URL/fhir/Patient\",\"proxyPath\":\"true\",\"proxyQueryParams\":\"true\"}"

create_asset "$ALPHA_KLINIK_CTX" "fhir-observation-bundle" \
  "FHIR Observation Bundle" \
  "FHIR R4 Observation resources including vitals and lab results. Supports LOINC coded queries." \
  "application/fhir+json" \
  "{\"@type\":\"DataAddress\",\"type\":\"HttpData\",\"baseUrl\":\"$NEO4J_PROXY_URL/fhir/Observation\",\"proxyPath\":\"true\",\"proxyQueryParams\":\"true\"}"

# A long-term ECG (Holter) of one fictional patient, synthetic, for the
# streaming transfer types (ADR-095). The proxy makes it window by window, so
# the data plane streams it without holding the day in memory. The hour is the
# one the checks stream; the day is the recording a Holter gives.
create_asset "$ALPHA_KLINIK_CTX" "ecg-holter-hour" \
  "Long-term ECG, one hour (synthetic)" \
  "One hour of a synthetic two-lead Holter ECG at 250 Hz as FHIR R4 Observations with sampled data, 30 s per Observation. For streaming transfers." \
  "application/fhir+json" \
  "{\"@type\":\"DataAddress\",\"type\":\"HttpData\",\"baseUrl\":\"$NEO4J_PROXY_URL/synthetic/ecg-holter?durationSeconds=3600\",\"proxyPath\":\"true\",\"proxyQueryParams\":\"true\"}"

create_asset "$ALPHA_KLINIK_CTX" "ecg-holter-stream" \
  "Long-term ECG, 24 hours (synthetic)" \
  "24 hours of a synthetic two-lead Holter ECG at 250 Hz as FHIR R4 Observations with sampled data, 30 s per Observation: 2,880 Observations. For streaming transfers." \
  "application/fhir+json" \
  "{\"@type\":\"DataAddress\",\"type\":\"HttpData\",\"baseUrl\":\"$NEO4J_PROXY_URL/synthetic/ecg-holter\",\"proxyPath\":\"true\",\"proxyQueryParams\":\"true\"}"

# The records AlphaKlinik keeps in openEHR (#1386 A7, ADR-128). Optional: the
# records come with neo4j/seed.sh, and nothing else needs this offer. The asset
# has the dataset's own id, the one a data permit names; the proxy serves it
# only while the consumer holds that permit (routes/dataset-records.ts).
OPENEHR_DATASET="dataset:alphaklinik-openehr-cdr"
create_asset "$ALPHA_KLINIK_CTX" "$OPENEHR_DATASET" \
  "AlphaKlinik Berlin openEHR records (synthetic)" \
  "Diagnoses, laboratory results and procedures from an openEHR clinical data repository as FHIR R4, pseudonymised. Needs a data permit for this dataset (EHDS Art. 68)." \
  "application/fhir+json" \
  "{\"@type\":\"DataAddress\",\"type\":\"HttpData\",\"baseUrl\":\"$NEO4J_PROXY_URL/openehr/records\"}"

AK_POLICY='{
  "@type": "Set",
  "permission": [{
    "action": "use",
    "constraint": []
  }]
}'
create_policy "$ALPHA_KLINIK_CTX" "open-fhir-access-policy" "$AK_POLICY"
# Who may see the offer stays open; what a contract binds is the standard
# policy for record-level data under a permit (ADR-077).
create_policy "$ALPHA_KLINIK_CTX" "mvhd-ehds-permit-spe" "$(standard_policy mvhd-ehds-permit-spe)"

EDC_ID="https://w3id.org/edc/v0.0.1/ns/id"
TC_SELECTOR="[{\"@type\":\"Criterion\",\"operandLeft\":\"$EDC_ID\",\"operator\":\"=\",\"operandRight\":\"fhir-patient-search\"}]"
create_contract_def "$ALPHA_KLINIK_CTX" "cd-fhir-patient" "open-fhir-access-policy" "mvhd-ehds-permit-spe" "$TC_SELECTOR"

TC_OBS_SELECTOR="[{\"@type\":\"Criterion\",\"operandLeft\":\"$EDC_ID\",\"operator\":\"=\",\"operandRight\":\"fhir-observation-bundle\"}]"
create_contract_def "$ALPHA_KLINIK_CTX" "cd-fhir-observation" "open-fhir-access-policy" "mvhd-ehds-permit-spe" "$TC_OBS_SELECTOR"

OPENEHR_SELECTOR="[{\"@type\":\"Criterion\",\"operandLeft\":\"$EDC_ID\",\"operator\":\"=\",\"operandRight\":\"$OPENEHR_DATASET\"}]"
create_contract_def "$ALPHA_KLINIK_CTX" "cd-openehr-records" "open-fhir-access-policy" "mvhd-ehds-permit-spe" "$OPENEHR_SELECTOR"

for ecg in ecg-holter-hour ecg-holter-stream; do
  ECG_SELECTOR="[{\"@type\":\"Criterion\",\"operandLeft\":\"$EDC_ID\",\"operator\":\"=\",\"operandRight\":\"$ecg\"}]"
  create_contract_def "$ALPHA_KLINIK_CTX" "cd-$ecg" "open-fhir-access-policy" "mvhd-ehds-permit-spe" "$ECG_SELECTOR"
done

echo ""

# =============================================================================
# Step 1: Create Data Assets on Limburg Medical Centre (Provider)
# =============================================================================
echo "────────────────────────────────────────────────"
echo "Step 1: Register Data Assets on Limburg Medical Centre"
echo "────────────────────────────────────────────────"

# Asset 1: FHIR Patient $everything
create_asset "$LMC_CTX" "fhir-patient-everything" \
  "FHIR Patient Everything" \
  "Complete FHIR R4 patient record including encounters, conditions, observations, procedures, and medications. Retrieved via \$everything operation from the Neo4j health knowledge graph." \
  "application/fhir+json" \
  "{\"@type\":\"DataAddress\",\"type\":\"HttpData\",\"baseUrl\":\"$NEO4J_PROXY_URL/fhir/Patient\",\"proxyPath\":\"true\",\"proxyQueryParams\":\"true\"}"

# Asset 2: FHIR Cohort Bundle
create_asset "$LMC_CTX" "fhir-cohort-bundle" \
  "FHIR Cohort Search Bundle" \
  "FHIR R4 Bundle of patients matching cohort criteria (gender, age, condition). Supports secondary use research queries per EHDS Article 33." \
  "application/fhir+json" \
  "{\"@type\":\"DataAddress\",\"type\":\"HttpData\",\"baseUrl\":\"$NEO4J_PROXY_URL/fhir/Bundle\",\"proxyBody\":\"true\",\"method\":\"POST\"}"

# Asset 3: OMOP Cohort Statistics
create_asset "$LMC_CTX" "omop-cohort-statistics" \
  "OMOP CDM Cohort Statistics" \
  "Aggregate cohort statistics from OMOP Common Data Model. Supports grouping by gender, age decade, or condition concept." \
  "application/json" \
  "{\"@type\":\"DataAddress\",\"type\":\"HttpData\",\"baseUrl\":\"$NEO4J_PROXY_URL/omop/cohort\",\"proxyBody\":\"true\",\"method\":\"POST\"}"

# Asset 4: HealthDCAT-AP Catalog
create_asset "$LMC_CTX" "healthdcatap-catalog" \
  "HealthDCAT-AP Dataset Catalog" \
  "HealthDCAT-AP compliant dataset catalog entries as JSON-LD. Supports EHDS metadata requirements for health data discoverability." \
  "application/ld+json" \
  "{\"@type\":\"DataAddress\",\"type\":\"HttpData\",\"baseUrl\":\"$NEO4J_PROXY_URL/catalog/datasets\"}"

echo ""

# =============================================================================
# Step 2: Create Access & Contract Policies
# =============================================================================
echo "────────────────────────────────────────────────"
echo "Step 2: Create Policies"
echo "────────────────────────────────────────────────"

# Open access policy (for catalog metadata — discoverable by all)
OPEN_POLICY='{
  "@type": "Set",
  "permission": [{
    "action": "use",
    "constraint": []
  }]
}'

# Membership-based policy — currently open, will be tightened in Phase 2
# TODO Phase 2: Add MembershipCredential constraint once VC framework is configured
#   "constraint": [{"leftOperand": "MembershipCredential", "operator": "eq", "rightOperand": "active"}]
MEMBERSHIP_POLICY='{
  "@type": "Set",
  "permission": [{
    "action": "use",
    "constraint": []
  }]
}'

create_policy "$LMC_CTX" "open-access-policy" "$OPEN_POLICY"
create_policy "$LMC_CTX" "membership-access-policy" "$MEMBERSHIP_POLICY"
create_policy "$LMC_CTX" "mvhd-ehds-permit-spe" "$(standard_policy mvhd-ehds-permit-spe)"
create_policy "$LMC_CTX" "mvhd-ehds-anonymised-request" "$(standard_policy mvhd-ehds-anonymised-request)"

echo ""

# =============================================================================
# Step 3: Create Contract Definitions
# =============================================================================
echo "────────────────────────────────────────────────"
echo "Step 3: Create Contract Definitions"
echo "────────────────────────────────────────────────"

# NOTE: operandLeft MUST use the full EDC namespace URI, not the @id shorthand.
# The internal store expands @id → https://w3id.org/edc/v0.0.1/ns/id and the
# catalog builder needs an exact match to surface datasets in DSP responses.
EDC_ID="https://w3id.org/edc/v0.0.1/ns/id"

# Contract for FHIR patient data — requires membership
FHIR_SELECTOR="[{\"@type\":\"Criterion\",\"operandLeft\":\"$EDC_ID\",\"operator\":\"in\",\"operandRight\":[\"fhir-patient-everything\",\"fhir-cohort-bundle\"]}]"
create_contract_def "$LMC_CTX" "fhir-data-contract" "membership-access-policy" "mvhd-ehds-permit-spe" "$FHIR_SELECTOR"

# Contract for OMOP statistics — requires membership
OMOP_SELECTOR="[{\"@type\":\"Criterion\",\"operandLeft\":\"$EDC_ID\",\"operator\":\"=\",\"operandRight\":\"omop-cohort-statistics\"}]"
create_contract_def "$LMC_CTX" "omop-data-contract" "membership-access-policy" "mvhd-ehds-anonymised-request" "$OMOP_SELECTOR"

# Contract for catalog metadata — open access
CATALOG_SELECTOR="[{\"@type\":\"Criterion\",\"operandLeft\":\"$EDC_ID\",\"operator\":\"=\",\"operandRight\":\"healthdcatap-catalog\"}]"
create_contract_def "$LMC_CTX" "catalog-metadata-contract" "open-access-policy" "open-access-policy" "$CATALOG_SELECTOR"

echo ""

# =============================================================================
# Step 3b: Create Data Assets on PharmaCo Research AG (Consumer)
# =============================================================================
echo "────────────────────────────────────────────────"
echo "Step 3b: Register Data Assets on PharmaCo Research AG"
echo "────────────────────────────────────────────────"

create_asset "$PHARMACO_CTX" "research-data-request" \
  "Research Data Request" \
  "Submit clinical research data requests for EHDS-approved studies." \
  "application/json" \
  "{\"@type\":\"DataAddress\",\"type\":\"HttpData\",\"baseUrl\":\"$NEO4J_PROXY_URL/api/research/request\",\"proxyPath\":\"true\",\"proxyQueryParams\":\"true\"}"

create_asset "$PHARMACO_CTX" "omop-analytics-query" \
  "OMOP Analytics Query" \
  "Execute OMOP CDM analytics queries over federated clinical datasets." \
  "application/json" \
  "{\"@type\":\"DataAddress\",\"type\":\"HttpData\",\"baseUrl\":\"$NEO4J_PROXY_URL/api/omop/query\",\"proxyPath\":\"true\",\"proxyQueryParams\":\"true\"}"

PHARMACO_POLICY='{
  "@type": "Set",
  "permission": [{
    "action": "use",
    "constraint": []
  }]
}'
create_policy "$PHARMACO_CTX" "research-access-policy" "$PHARMACO_POLICY"

PHARMACO_RESEARCH_SELECTOR="[{\"@type\":\"Criterion\",\"operandLeft\":\"$EDC_ID\",\"operator\":\"=\",\"operandRight\":\"research-data-request\"}]"
create_contract_def "$PHARMACO_CTX" "cd-research-data" "research-access-policy" "research-access-policy" "$PHARMACO_RESEARCH_SELECTOR"

PHARMACO_OMOP_SELECTOR="[{\"@type\":\"Criterion\",\"operandLeft\":\"$EDC_ID\",\"operator\":\"=\",\"operandRight\":\"omop-analytics-query\"}]"
create_contract_def "$PHARMACO_CTX" "cd-omop-analytics" "research-access-policy" "research-access-policy" "$PHARMACO_OMOP_SELECTOR"

echo ""

# =============================================================================
# Step 4: Register Catalog Asset on MedReg DE (Operator)
# =============================================================================
echo "────────────────────────────────────────────────"
echo "Step 4: Register Catalog on MedReg DE"
echo "────────────────────────────────────────────────"

create_asset "$MEDREG_CTX" "federated-healthdcatap-catalog" \
  "Federated HealthDCAT-AP Catalog" \
  "Aggregated HealthDCAT-AP catalog from all health dataspace participants. Serves as the central metadata registry for MedReg DE." \
  "application/ld+json" \
  "{\"@type\":\"DataAddress\",\"type\":\"HttpData\",\"baseUrl\":\"$NEO4J_PROXY_URL/catalog/datasets\"}"

MEDREG_CATALOG_POLICY='{
  "@type": "Set",
  "permission": [{
    "action": "use",
    "constraint": []
  }]
}'
create_policy "$MEDREG_CTX" "catalog-open-policy" "$MEDREG_CATALOG_POLICY"

MEDREG_CATALOG_SELECTOR="[{\"@type\":\"Criterion\",\"operandLeft\":\"$EDC_ID\",\"operator\":\"=\",\"operandRight\":\"federated-healthdcatap-catalog\"}]"
create_contract_def "$MEDREG_CTX" "federated-catalog-contract" "catalog-open-policy" "catalog-open-policy" "$MEDREG_CATALOG_SELECTOR"

echo ""

# =============================================================================
# Step 5: Activate Participant Contexts
# =============================================================================
# CFM provisioning creates participant contexts in CREATED state.
# DID documents are only served when contexts are ACTIVATED.
# The management API activation endpoint returns 403, so we use PostgreSQL directly.
# IH uses state 300=ACTIVATED, CP uses state 200=ACTIVATED.
echo "────────────────────────────────────────────────"
echo "Step 5: Activate Participant Contexts"
echo "────────────────────────────────────────────────"

# Compose only: Azure has no health-dataspace-postgres container, and there
# CFM activates the contexts (#328). Without this guard the `|| echo` below
# turned "no docker" into "already activated".
# EDC 1.0 (the default, EDC_LINE=v1) needs none of this: the contexts stay
# CREATED, which the hub accepts (#878, #891), and 300 in IdentityHub is not
# ACTIVATED on 1.0 (200 is). The SQL below is 0.18's and stays for EDC_LINE=v018.
if [ "${EDC_LINE:-v1}" != "v018" ]; then
  ok "EDC 1.0: no context activation by SQL"
elif ! command -v docker >/dev/null 2>&1 || ! docker inspect health-dataspace-postgres >/dev/null 2>&1; then
  warn "No compose Postgres here; context activation skipped (CFM activates them on Azure, #328)"
else

# IdentityHub: state 200 → 300 (ACTIVATED)
ACTIVATED=$(docker exec health-dataspace-postgres psql -U ih -d identityhub -tAc \
  "UPDATE participant_context SET state = 300 WHERE state = 200 RETURNING participant_context_id;" 2>/dev/null || echo "")

if [ -n "$ACTIVATED" ]; then
  ACTIVATED_COUNT=$(echo "$ACTIVATED" | grep -c . || echo 0)
  ok "Activated $ACTIVATED_COUNT participant context(s) in IdentityHub"
  echo "$ACTIVATED" | while read -r pid; do
    echo "    - $pid"
  done
else
  # Check if already activated
  ACTIVE_COUNT=$(docker exec health-dataspace-postgres psql -U ih -d identityhub -tAc \
    "SELECT COUNT(*) FROM participant_context WHERE state = 300;" 2>/dev/null || echo "0")
  ok "All $ACTIVE_COUNT participant context(s) already activated in IdentityHub"
fi

# ControlPlane: state 100 → 200 (ACTIVATED)
CP_ACTIVATED=$(docker exec health-dataspace-postgres psql -U cp -d controlplane -tAc \
  "UPDATE participant_context SET state = 200 WHERE state = 100 RETURNING participant_context_id;" 2>/dev/null || echo "")

if [ -n "$CP_ACTIVATED" ]; then
  CP_COUNT=$(echo "$CP_ACTIVATED" | grep -c . || echo 0)
  ok "Activated $CP_COUNT participant context(s) in ControlPlane"
else
  CP_ACTIVE=$(docker exec health-dataspace-postgres psql -U cp -d controlplane -tAc \
    "SELECT COUNT(*) FROM participant_context WHERE state = 200;" 2>/dev/null || echo "0")
  ok "All $CP_ACTIVE participant context(s) already activated in ControlPlane"
fi
fi

echo ""

# =============================================================================
# Step 6: Register Data Planes
# =============================================================================
# Data planes tell the control plane how to reach the data-plane runtime.
# Hostname must match docker-compose service name (dataplane-fhir, not dataplane).
echo "────────────────────────────────────────────────"
echo "Step 6: Register Data Planes"
echo "────────────────────────────────────────────────"

# The control plane signals the siglet, per participant context, as upstream
# jad's DataTransferEndToEndTest registers it. The data plane's own
# /api/control/v1/dataflows answers 404 on the 0.18 launcher (#542).
SIGLET_SIGNALING_URL="${SIGLET_SIGNALING_URL:-http://siglet:8081/api/v1}"   # Azure: http://mvhd-siglet:8081/api/v1

# The push data plane's registration, beside siglet's (ADR-095). The library
# is in the checkout, or beside this file where a job unpacked both flat (the
# Azure seed job: edc-seed-data-assets.yml, run-seed-job.sh). Until
# 2026-11-24 only the first was looked for, and the Azure job stopped here,
# before any data plane was registered.
# SKIP_PUSH_DATAPLANE=1 registers siglet alone: an environment without the
# push data plane (Azure before scripts/azure/23-dataplane.sh) must not get a
# registration that points at compose's address.
SEED_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "${SEED_DIR}/push-dataplane.sh" ]; then
  # shellcheck source=../scripts/lib/push-dataplane.sh
  source "${SEED_DIR}/push-dataplane.sh"
else
  # shellcheck source=../scripts/lib/push-dataplane.sh
  source "${SEED_DIR}/../scripts/lib/push-dataplane.sh"
fi

register_dataplane() {
  local ctx_id="$1" label="$2"
  # A plain registration, not JSON-LD. RC6 renamed transferTypes to profiles
  # (Connector #6196); both are sent, EDC ignores the one it does not know.
  # v5beta had no "url" field and answered
  # this body with 500 (#542). The id is global, so it carries the context id;
  # one shared id left the data plane with the last participant registered.
  local payload="{
    \"dataplaneId\": \"dataplane-fhir-$ctx_id\",
    \"endpoint\": \"$SIGLET_SIGNALING_URL/$ctx_id/dataflows\",
    \"profiles\": [\"HttpData-PULL\"],
    \"transferTypes\": [\"HttpData-PULL\"]
  }"
  local token
  token=$(get_token)
  local http_code
  # v5beta moved data plane registration under the participant and made it a
  # PUT; POST /dataplanes/<ctx> is a 404 there. The vendored management-api.yaml
  # (v5alpha) documents no dataplane path at all (#345).
  http_code=$(curl -s -o /dev/null -w '%{http_code}' -X PUT \
    "$CP_MGMT/${MGMT_V}/participants/$ctx_id/dataplanes" \
    -H "Authorization: Bearer $token" \
    -H "Content-Type: application/json" \
    -d "$payload")
  if [ "$http_code" = "204" ] || [ "$http_code" = "200" ]; then
    ok "Data plane registered for $label"
  else
    warn "Data plane registration for $label returned HTTP $http_code"
  fi
  # A participant with siglet alone can pull and cannot push into an SPE.
  if [ "${SKIP_PUSH_DATAPLANE:-}" = "1" ]; then
    warn "Push data plane not registered for $label (SKIP_PUSH_DATAPLANE=1)"
  elif register_push_dataplane "$CP_MGMT/${MGMT_V}" "$token" "$ctx_id"; then
    ok "Push data plane registered for $label"
  else
    warn "Push data plane registration for $label failed"
  fi
}

register_dataplane "$ALPHA_KLINIK_CTX" "AlphaKlinik Berlin"
register_dataplane "$LMC_CTX" "Limburg Medical Centre"
register_dataplane "$PHARMACO_CTX"    "PharmaCo Research AG"
register_dataplane "$MEDREG_CTX"   "MedReg DE"

echo ""

# =============================================================================
# Summary
# =============================================================================
echo "════════════════════════════════════════════════"
echo "Data Asset Registration Summary"
echo "════════════════════════════════════════════════"
echo ""
echo "AlphaKlinik Berlin ($ALPHA_KLINIK_CTX):"
echo "  Assets:    fhir-patient-search, fhir-observation-bundle, ecg-holter-hour, ecg-holter-stream, $OPENEHR_DATASET"
echo "  Policies:  open-fhir-access-policy"
echo "  Contracts: cd-fhir-patient, cd-fhir-observation, cd-ecg-holter-hour, cd-ecg-holter-stream, cd-openehr-records"
echo ""
echo "Limburg MC ($LMC_CTX):"
echo "  Assets:    fhir-patient-everything, fhir-cohort-bundle, omop-cohort-statistics, healthdcatap-catalog"
echo "  Policies:  open-access-policy, membership-access-policy"
echo "  Contracts: fhir-data-contract, omop-data-contract, catalog-metadata-contract"
echo ""
echo "PharmaCo ($PHARMACO_CTX):"
echo "  Assets:    research-data-request, omop-analytics-query"
echo "  Policies:  research-access-policy"
echo "  Contracts: cd-research-data, cd-omop-analytics"
echo ""
echo "MedReg DE ($MEDREG_CTX):"
echo "  Assets:    federated-healthdcatap-catalog"
echo "  Policies:  catalog-open-policy"
echo "  Contracts: federated-catalog-contract"
echo ""

# Verify
echo "Verifying assets..."
AK_ASSETS=$(mgmt_call POST "${MGMT_V}/participants/$ALPHA_KLINIK_CTX/assets/request" "{\"@context\":[\"$EDC_CTX\"],\"@type\":\"QuerySpec\",\"filterExpression\":[]}" | python3 -c "import json,sys; print(len(json.load(sys.stdin)))")
LMC_ASSETS=$(mgmt_call POST "${MGMT_V}/participants/$LMC_CTX/assets/request" "{\"@context\":[\"$EDC_CTX\"],\"@type\":\"QuerySpec\",\"filterExpression\":[]}" | python3 -c "import json,sys; print(len(json.load(sys.stdin)))")
PHARMACO_ASSETS=$(mgmt_call POST "${MGMT_V}/participants/$PHARMACO_CTX/assets/request" "{\"@context\":[\"$EDC_CTX\"],\"@type\":\"QuerySpec\",\"filterExpression\":[]}" | python3 -c "import json,sys; print(len(json.load(sys.stdin)))")
MEDREG_ASSETS=$(mgmt_call POST "${MGMT_V}/participants/$MEDREG_CTX/assets/request" "{\"@context\":[\"$EDC_CTX\"],\"@type\":\"QuerySpec\",\"filterExpression\":[]}" | python3 -c "import json,sys; print(len(json.load(sys.stdin)))")

echo "  AlphaKlinik Berlin assets: $AK_ASSETS"
echo "  Limburg MC assets:         $LMC_ASSETS"
echo "  PharmaCo assets:           $PHARMACO_ASSETS"
echo "  MedReg DE assets:          $MEDREG_ASSETS"

if [ "$AK_ASSETS" -ge 2 ] && [ "$LMC_ASSETS" -ge 4 ] && [ "$PHARMACO_ASSETS" -ge 2 ] && [ "$MEDREG_ASSETS" -ge 1 ]; then
  ok "All data assets registered successfully!"
else
  warn "Expected 2 AlphaKlinik, 4 Limburg MC, 2 PharmaCo, and 1 MedReg assets"
fi
