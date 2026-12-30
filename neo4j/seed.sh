#!/bin/bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# Neo4j seed runner. Uses cypher-shell over Bolt (port 7687), which is the
# primary transport for the mvhd-neo4j ACA ingress. No HTTP API dependency.
set -uo pipefail

# The short app name, not the internal FQDN. ACA routes environment-local TCP
# by short name only; the *.internal.<domain> name is the HTTP ingress and
# times out on Bolt, which is what 06-post-deploy.sh sets NEO4J_HOST to avoid.
# It used to default to that FQDN, with a domain (blackforest-0a04f26e) the
# environment no longer even has — see issue #205 and docs/gotchas.md.
NEO4J_HOST="${NEO4J_HOST:-mvhd-neo4j}"
NEO4J_PORT="${NEO4J_PORT:-7687}"
NEO4J_USER="${NEO4J_USER:-neo4j}"
NEO4J_PASSWORD="${NEO4J_PASSWORD:-healthdataspace}"
NEO4J_URI="bolt://${NEO4J_HOST}:${NEO4J_PORT}"

# Where the cypher files are: /seed in the seed image, neo4j/ when CI or a
# developer loads a local Neo4j with the same graph (SEED_DIR=neo4j).
SEED_DIR="${SEED_DIR:-/seed}"

# A run that loads nothing, or loads a file only in part, must fail (ADR-031).
# Until 2026-10-28 it exited 0 either way: two runs on 2026-10-27 found Neo4j
# stopped for the night, every file failed, and the job reported Succeeded.
ready=no
echo "Waiting for Neo4j at ${NEO4J_URI}..."
for i in $(seq 1 60); do
  if cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
       --non-interactive "RETURN 1;" > /dev/null 2>&1; then
    echo "Neo4j is ready (after ${i} attempts)"
    ready=yes
    break
  fi
  echo "  attempt ${i}: not ready"
  sleep 3
done
if [ "$ready" != "yes" ]; then
  echo "ERROR: Neo4j did not answer at ${NEO4J_URI} after 60 attempts; nothing was loaded."
  echo "SEED_FAILED"
  exit 2
fi

# The labels of the files that failed. The run goes on with the others, since
# every file is idempotent, and exits 1 at the end.
failed=()

# SEED_ONE_SESSION=1 queues the files and loads them, in the same order, in one
# cypher-shell session (load_queued). Every start of the client costs a JVM, and
# most files take longer to start than to load (#1578). For CI and
# run-e2e-local.sh; the seed job on Azure loads file by file, as before.
queued_files=()
queued_labels=()

run_file() {
  local file="$1"
  local label="$2"

  if [ ! -f "$file" ]; then
    echo ""
    echo "  FAIL ${label}: file not found (${file})"
    failed+=("$label")
  elif [ "${SEED_ONE_SESSION:-0}" = "1" ]; then
    queued_files+=("$file")
    queued_labels+=("$label")
  else
    load_file "$file" "$label"
  fi
}

# Loads what run_file queued; every phase calls it before it verifies. A
# session tells only that something failed, not which file, so after an error
# each file is loaded again on its own, which names the ones that fail (every
# file is idempotent). An error the second pass does not repeat still fails the
# run (ADR-031).
load_queued() {
  local count="${#queued_files[@]}"
  [ "$count" -gt 0 ] || return 0
  local start_ts log status started i
  start_ts=$(date +%s)
  log=$(mktemp)
  echo ""
  echo "=== Loading ${count} files in one session ==="
  for ((i = 0; i < count; i++)); do
    printf 'RETURN "loading %s" AS file;\n:source %s\n' "${queued_files[i]}" "${queued_files[i]}"
  done | cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain --fail-at-end 2>&1 | tee "$log" | grep --line-buffered '^"loading '
  status="${PIPESTATUS[1]}"
  started=$(grep -c '^"loading ' "$log")
  if [ "$status" -eq 0 ] && [ "$started" -eq "$count" ]; then
    echo "  OK ${count} files complete in $(($(date +%s) - start_ts))s"
  else
    echo "  FAIL the session exited ${status} after starting ${started} of ${count} files; its last lines:"
    tail -20 "$log"
    local failed_before="${#failed[@]}"
    for ((i = 0; i < count; i++)); do
      load_file "${queued_files[i]}" "${queued_labels[i]}"
    done
    if [ "${#failed[@]}" -eq "$failed_before" ]; then
      failed+=("one session for all files (each file loaded on its own afterwards)")
    fi
  fi
  rm -f "$log"
  queued_files=()
  queued_labels=()
}

load_file() {
  local file="$1"
  local label="$2"
  echo ""
  echo "=== Loading ${label} (${file}) ==="

  local start_ts
  start_ts=$(date +%s)
  if cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
       --non-interactive --format plain --fail-at-end < "$file" 2>&1 | tail -20; then
    local end_ts
    end_ts=$(date +%s)
    echo "  OK ${label} complete in $((end_ts - start_ts))s"
  else
    echo "  FAIL ${label} had errors (see the output above; the run goes on and exits 1)"
    failed+=("$label")
  fi
}

# Issue #1215: every SnomedConcept, LoincCode and RxNormConcept carries the
# key init-schema.cypher makes unique. migrate-terminology-keys.cypher merges
# a node keyed by `code` only into its twin and keys the rest; a node left
# without its key fails the run, so a seed that merges on `code` again is
# caught here and not by a duplicate on a page.
check_terminology_keys() {
  local unkeyed
  unkeyed=$(cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "RETURN COUNT { MATCH (n:LoincCode) WHERE n.loincNumber IS NULL } + COUNT { MATCH (n:SnomedConcept) WHERE n.conceptId IS NULL } + COUNT { MATCH (n:RxNormConcept) WHERE n.rxcui IS NULL } AS unkeyed;" \
    2>/dev/null | tail -1)
  echo "terminology nodes without their key: ${unkeyed:-unknown}"
  [ "$unkeyed" = "0" ] || failed+=("terminology nodes without their key: ${unkeyed:-unknown} (#1215)")
  # Issue #1231: the key is a string. A constraint treats 415749005 and
  # "415749005" as two values, so a seed that writes an integer again makes a
  # second node; migrate-terminology-key-types.cypher merges and converts.
  local untyped
  untyped=$(cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "RETURN COUNT { MATCH (n:SnomedConcept) WHERE n.conceptId IS NOT NULL AND NOT n.conceptId IS :: STRING } + COUNT { MATCH (n:RxNormConcept) WHERE n.rxcui IS NOT NULL AND NOT n.rxcui IS :: STRING } + COUNT { MATCH (n:LoincCode) WHERE n.loincNumber IS NOT NULL AND NOT n.loincNumber IS :: STRING } + COUNT { MATCH (n:ICD10Code) WHERE n.code IS NOT NULL AND NOT n.code IS :: STRING } AS untyped;" \
    2>/dev/null | tail -1)
  echo "terminology keys that are not strings: ${untyped:-unknown}"
  [ "$untyped" = "0" ] || failed+=("terminology keys that are not strings: ${untyped:-unknown} (#1231)")
}

# Issue #1222: every Patient, Encounter, Condition, Observation,
# MedicationRequest and Procedure carries resourceId, the key init-schema.cypher
# makes unique, and every OdrlPolicy its policyId. migrate-clinical-keys.cypher
# keys the nodes older loaders wrote under `id` only; one left without its key
# fails the run.
check_clinical_keys() {
  local unkeyed
  unkeyed=$(cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "RETURN COUNT { MATCH (n) WHERE (n:Patient OR n:Encounter OR n:Condition OR n:Observation OR n:MedicationRequest OR n:Procedure) AND n.resourceId IS NULL AND n.id IS NOT NULL } + COUNT { MATCH (p:OdrlPolicy) WHERE p.policyId IS NULL } AS unkeyed;" \
    2>/dev/null | tail -1)
  echo "clinical nodes and policies without their key: ${unkeyed:-unknown}"
  [ "$unkeyed" = "0" ] || failed+=("clinical nodes and policies without their key: ${unkeyed:-unknown} (#1222)")
  # Issue #1218: an Observation's value is a number, never the string the
  # loader once stored (migrate-observation-values.cypher converts it).
  local textual
  textual=$(cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "RETURN COUNT { MATCH (o:Observation) WHERE o.value IS :: STRING NOT NULL } AS textual;" \
    2>/dev/null | tail -1)
  echo "Observation values stored as text: ${textual:-unknown}"
  [ "$textual" = "0" ] || failed+=("Observation values stored as text: ${textual:-unknown} (#1218)")
}

check_dataset_publishers() {
  local unpublished
  unpublished=$(cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "RETURN COUNT { MATCH (d:HealthDataset) WHERE NOT EXISTS { MATCH (d)-[:PUBLISHED_BY]->(:Participant) } } AS unpublished;" \
    2>/dev/null | tail -1)
  echo "datasets without a publisher: ${unpublished:-unknown}"
  [ "$unpublished" = "0" ] || failed+=("datasets without a PUBLISHED_BY Participant: ${unpublished:-unknown} (#514)")
}

# ADR-130: the permit gate refuses a dataspace offer no dataset lists, so a
# dataset id that drifts (the seed MATCHes it) would stop every transfer of its
# offers while the file still loads. Looks up one offer of each dataset, and
# that PharmaCo's permit for the FHIR cohort is linked, whatever its status: the
# access body may have revoked it.
check_dataspace_assets() {
  local linked
  linked=$(cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "MATCH (d:HealthDataset)-[:HAS_DISTRIBUTION]->(x:Distribution) WHERE (d.datasetId = 'dataset:synthea-fhir-r4-mvd' AND 'fhir-patient-search' IN x.assetIds AND EXISTS { MATCH (d)<-[:GRANTS_ACCESS_TO]-(:HDABApproval {approvalId: 'hdab-medreg-pharmaco-2026-002'})-[:APPROVES]->(:AccessApplication)<-[:SUBMITTED]-(:Participant {participantId: 'did:web:pharmaco.de:research'}) }) OR (d.datasetId = 'dataset:omop-cdm-v54-analytics' AND 'omop-cohort-statistics' IN x.assetIds) RETURN count(DISTINCT d) AS linked;" \
    2>/dev/null | tail -1)
  echo "datasets linked to their dataspace offers: ${linked:-unknown}"
  [ "$linked" = "2" ] || failed+=("datasets linked to their dataspace offers: ${linked:-unknown}, not 2 (ADR-130)")
}

# Issue #1167: seed-nedrex.cypher links SnomedConcept nodes by conceptId with
# MATCH, so a key that drifts (an integer again, #1231) links nothing and the
# file still loads. Hypertension must reach its MONDO disorder: it is one of
# the four mapped conditions every graph has, since
# insert-synthetic-schema-data.cypher seeds them. Rheumatoid arthritis comes
# only with the Synthea load, which CI does not run.
check_nedrex_links() {
  local linked
  linked=$(cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "RETURN COUNT { MATCH (:SnomedConcept {conceptId: '38341003'})-[:MAPS_TO_DISORDER]->(:NeDRexDisorder {nedrexId: 'mondo.0005044'}) } AS linked;" \
    2>/dev/null | tail -1)
  echo "hypertension linked to its NeDRex disorder: ${linked:-unknown}"
  [ "$linked" = "1" ] || failed+=("SnomedConcept 38341003 not linked to NeDRex mondo.0005044: ${linked:-unknown} (#1167)")
}

# ADR-124: a Klarbefund app account is a real person's and has no place in the
# research layer. fhir-to-omop-transform.cypher removes what an older run wrote.
check_app_accounts_not_in_omop() {
  local mapped
  mapped=$(cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "RETURN COUNT { MATCH (p:Patient)-[:MAPPED_TO]->(:OMOPPerson) WHERE p.sandbox = true OR p.appAccount IS NOT NULL } + COUNT { MATCH (r:Observation {contributedBy: 'klarbefund-app'})-[:MAPPED_TO]->(:OMOPMeasurement) } AS mapped;" \
    2>/dev/null | tail -1)
  echo "app accounts and app records in OMOP: ${mapped:-unknown}"
  [ "$mapped" = "0" ] || failed+=("app accounts or app records in OMOP: ${mapped:-unknown} (ADR-124)")
}

# ADR-133: every research read excludes the OwnUseOnly label, so an account or
# an app record without it would be in a researcher's answer.
check_app_accounts_marked() {
  local open
  open=$(cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "RETURN COUNT { MATCH (p:Patient) WHERE (p.sandbox = true OR p.appAccount IS NOT NULL) AND (NOT p:OwnUseOnly OR EXISTS { (p)-[:FROM_DATASET]->() }) } + COUNT { MATCH (r:Observation {contributedBy: 'klarbefund-app'}) WHERE NOT r:OwnUseOnly } AS open;" \
    2>/dev/null | tail -1)
  echo "app accounts and app records open to research: ${open:-unknown}"
  [ "$open" = "0" ] || failed+=("app accounts or app records open to research: ${open:-unknown} (ADR-133)")
}

# #1386 A9, ADR-127: the records AlphaKlinik Berlin keeps in openEHR, on a hub
# that runs no openEHR stack. Generated by scripts/openehr/hub_seed.py from the
# committed round trip. After every seed that writes or recodes a clinical
# record, so an existing one is confirmed and not written twice; before the
# Release 9 file, which completes the dataset. MERGE only.
run_openehr_seed() {
  run_file "$SEED_DIR"/register-openehr-templates.cypher "openEHR templates and their bindings (#1386)"
  run_file "$SEED_DIR"/seed-openehr-records.cypher "records from AlphaKlinik Berlin's openEHR CDR (ADR-127)"
  run_file "$SEED_DIR"/register-openehr-dataset-hdcatap.cypher "HealthDCAT-AP entry of the openEHR records (ADR-127)"
}

# ADR-127: the demo patient's diagnoses name their openEHR source, and the
# dataset has people. P1 is on every graph (seed-persona-overview.cypher).
check_openehr_records() {
  local sourced
  sourced=$(cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "MATCH (:Provenance {activity: 'openehr-import'})-[:TARGET]->(n)<--(:Patient {resourceId: 'P1'})-[:FROM_DATASET]->(:HealthDataset {datasetId: 'dataset:alphaklinik-openehr-cdr'}) RETURN count(DISTINCT n) AS sourced;" \
    2>/dev/null | tail -1)
  echo "P1's records with an openEHR source: ${sourced:-unknown}"
  [ "${sourced:-0}" -ge 1 ] 2>/dev/null || failed+=("P1 has no record from openEHR: ${sourced:-unknown} (ADR-127)")
}

# ADR-138: the demo patient has a finished hospital stay, with its diagnosis and
# its procedure, so the hub has a discharge report to show. The seed MATCHes the
# diagnosis: an id that drifts would leave the report without it.
check_hospital_stay() {
  local stays
  stays=$(cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "MATCH (p:Patient {resourceId: 'P1'})-[:HAS_ENCOUNTER]->(e:Encounter {resourceId: 'enc-p1-stay-2021-03-08'}) WHERE e.endDate IS NOT NULL AND EXISTS { (p)-[:HAS_CONDITION]->(:Condition)-[:RECORDED_DURING]->(e) } AND EXISTS { (p)-[:HAS_PROCEDURE]->(:Procedure)-[:PERFORMED_DURING]->(e) } RETURN count(e) AS stays;" \
    2>/dev/null | tail -1)
  echo "P1's finished hospital stay with diagnosis and procedure: ${stays:-unknown}"
  [ "$stays" = "1" ] || failed+=("P1 has no complete hospital stay: ${stays:-unknown} (ADR-138)")
}

finish() {
  [ "${#queued_files[@]}" -eq 0 ] || failed+=("${#queued_files[@]} queued file(s) never loaded: a phase lacks load_queued")
  echo ""
  if [ "${#failed[@]}" -gt 0 ]; then
    echo "SEED_FAILED: ${#failed[@]} file(s) had errors:"
    printf '  - %s\n' "${failed[@]}"
    exit 1
  fi
  echo "SEED_COMPLETE"
  exit 0
}

# After a Demo Smoke run: remove the procedures the API collection's journeys
# added to the live graph (neo4j/remove-api-collection-runs.cypher). Demo
# Smoke starts this through .github/workflows/neo4j-seed.yml.
if [ "${SEED_PHASE:-}" = "api-cleanup" ]; then
  echo ""
  echo "=== SEED_PHASE=api-cleanup — removing what the API collection's journeys added ==="
  run_file "$SEED_DIR"/remove-api-collection-runs.cypher "API collection runs (Demo Smoke)"
  load_queued
  echo ""
  echo "=== Verifying ==="
  left=$(cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "RETURN COUNT { MATCH (a:AccessApplication) WHERE a.name STARTS WITH 'Bruno:' } + COUNT { MATCH (r:HealthDataRequest) WHERE r.question STARTS WITH 'Bruno:' OR r.question = 'How many patients with type 2 diabetes had an HbA1c above 9 percent in 2024?' } + COUNT { MATCH (c:ProgrammeConsent {source: 'api-collection'}) } AS left;" \
    2>/dev/null | tail -1)
  echo "left from API collection runs: ${left:-unknown}"
  [ "$left" = "0" ] || failed+=("API collection runs left: ${left:-unknown}")
  finish
fi

# OMOP fast-path: the FHIR to OMOP transform and the concept ids of the rows it
# writes, on the graph as it is. For a change of the transform's rules, which
# demo-only leaves out and full buries among every other seed (ADR-124).
if [ "${SEED_PHASE:-}" = "omop-only" ]; then
  echo ""
  echo "=== SEED_PHASE=omop-only — running the FHIR to OMOP transform ==="
  run_file "$SEED_DIR"/fhir-to-omop-transform.cypher "FHIR→OMOP transform"
  run_file "$SEED_DIR"/seed-omop-concept-ids.cypher "OMOP standard concept ids for conditions and drugs (#1167)"
  load_queued
  echo ""
  echo "=== Verifying ==="
  check_app_accounts_not_in_omop
  finish
fi

# Phase 26 fast-path: when re-seeding just the federated discovery bits
# on Azure, the full pipeline takes too long (FastRP on 100k+ nodes blew
# past the 60 min replica-timeout last time). SEED_PHASE=phase26-only
# lets operators run just the two small MERGE-idempotent files.
if [ "${SEED_PHASE:-}" = "phase26-only" ]; then
  echo ""
  echo "=== SEED_PHASE=phase26-only — running just the Phase 26 files ==="
  # Schema constraints must exist before MERGE-by-property-key creates new
  # ParticipantProfile/VPA nodes; init-schema is idempotent (IF NOT EXISTS).
  run_file "$SEED_DIR"/init-schema.cypher "schema (idempotent)"
  run_file "$SEED_DIR"/participant-source-init.cypher "participant source labels (Phase 26a)"
  run_file "$SEED_DIR"/nlq-glossary.cypher "NLQ glossary (Phase 26d)"
  run_file "$SEED_DIR"/seed-tenant-profiles.cypher "CFM tenant profiles + VPAs (Phase 26e)"
  load_queued
  echo ""
  echo "=== Verifying ==="
  cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "MATCH (p:Participant) WHERE p.dspCatalogUrl IS NOT NULL RETURN count(p) AS crawlerTargets;"
  cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "MATCH (g:NlqGlossary) RETURN count(g) AS glossaryRows;"
  cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "MATCH (pp:ParticipantProfile) OPTIONAL MATCH (v:VPA)-[:OF_PROFILE]->(pp) RETURN count(DISTINCT pp) AS profiles, count(v) AS vpas;"
  finish
fi

# Demo fast-path: the governance and audit seeds only (applications, permits,
# statistical requests, access events, trust centre). MERGE-idempotent and
# done in under a minute, for when the full pipeline's FHIR to OMOP transform
# is not worth waiting for. SEED_PHASE=demo-only. Issue #206.
if [ "${SEED_PHASE:-}" = "demo-only" ]; then
  echo ""
  echo "=== SEED_PHASE=demo-only — running the governance and audit seeds ==="
  run_file "$SEED_DIR"/init-schema.cypher "schema (idempotent)"
  run_file "$SEED_DIR"/mark-own-use-records.cypher "app accounts are for the person's own use (ADR-133)"
  # Generated from the validator's report (#1144); a few hundred statements,
  # so a change to /eehrxf reaches Azure without the full pipeline.
  run_file "$SEED_DIR"/register-eehrxf-profiles.cypher "EEHRxF categories, profiles and validation results (#1144)"
  run_file "$SEED_DIR"/register-national-profiles.cypher "German profiles (MII Kerndatensatz) and validation results"
  run_file "$SEED_DIR"/seed-audit-provenance.cypher "audit provenance"
  run_file "$SEED_DIR"/seed-transfer-events.cypher "transfer events"
  run_file "$SEED_DIR"/seed-trust-center.cypher "trust center"
  run_file "$SEED_DIR"/seed-es-hdab.cypher "MedReg ES, second HDAB (#27)"
  run_file "$SEED_DIR"/seed-compliance-matrix.cypher "compliance matrix"
  run_file "$SEED_DIR"/seed-persona-overview.cypher "persona overview (discussion #265)"
  run_file "$SEED_DIR"/seed-study-results.cypher "study results: ECG, imaging, vaccinations, medication plan, hospital stay (ADR-059, ADR-138)"
  run_file "$SEED_DIR"/seed-care-providers.cypher "Practitioner, PractitionerRole, CareOrganization and Device nodes (#1217)"
  run_file "$SEED_DIR"/seed-national-sources.cypher "national sources: descriptions and a published aggregate (ADR-094)"
  run_file "$SEED_DIR"/migrate-ehds-article-labels.cypher "EHDS article labels to adopted numbers (#694)"
  run_file "$SEED_DIR"/migrate-fictional-organisations.cypher "real organisations from the graph generator to fictional ones"
  run_file "$SEED_DIR"/migrate-snomed-condition-codes.cypher "SNOMED CT codes that named another disease (#1167)"
  run_file "$SEED_DIR"/migrate-rxnorm-codes.cypher "RxNorm codes that named another drug (#1167)"
  run_file "$SEED_DIR"/seed-omop-concept-ids.cypher "OMOP standard concept ids for conditions and drugs (#1167)"
  run_file "$SEED_DIR"/migrate-terminology-keys.cypher "terminology nodes keyed by their constrained key (#1215)"
  run_file "$SEED_DIR"/migrate-terminology-key-types.cypher "terminology keys as strings, integer twins merged (#1231)"
  run_file "$SEED_DIR"/seed-nedrex.cypher "NeDRex 2.2.13 disorders and indications for the hub's conditions (#1167)"
  run_file "$SEED_DIR"/seed-code-mappings.cypher "ATC, EDQM and Orphacode mappings, SNOMED CT GPS, ICD-10 edition (#1219)"
  run_file "$SEED_DIR"/register-omop-ig-catalogue.cypher "OMOP CDM extracts of the FHIR to OMOP IG (#1432)"
  run_openehr_seed
  run_file "$SEED_DIR"/register-healthdcat-ap-r9.cypher "HealthDCAT-AP Release 9 dataset descriptions (#700)"
  # The migration links a dataset through its Organization's participantDid,
  # which this file sets. A graph seeded before it had the SPE-2 Organization
  # with no participantDid and no OWNS_DATASET, so the migration found nothing
  # and check_dataset_publishers failed the run (Azure, 2026-11-28). MERGE only.
  run_file "$SEED_DIR"/register-fhir-dataset-hdcatap-spe2.cypher "FHIR DCAT-AP SPE2: its Organization names its Participant (#514)"
  run_file "$SEED_DIR"/migrate-dataset-publishers.cypher "every dataset names its publisher Participant (#514)"
  run_file "$SEED_DIR"/migrate-clinical-keys.cypher "clinical nodes keyed by resourceId, lab values with a unit (#1222)"
  run_file "$SEED_DIR"/migrate-observation-values.cypher "Observation values as numbers (#1218)"
  run_file "$SEED_DIR"/seed-spe-permit.cypher "the SPE workspaces' permit covers the Synthea cohort (ADR-121)"
  run_file "$SEED_DIR"/register-dataspace-assets.cypher "the dataset behind each dataspace offer, and PharmaCo's permit for the FHIR cohort (ADR-130)"
  run_file "$SEED_DIR"/seed-catalog-translations.cypher "dataset descriptions in German, French and Dutch (#782)"
  run_file "$SEED_DIR"/seed-jurisdictions.cypher "national EHDS implementation profiles (#782)"
  load_queued
  echo ""
  echo "=== Verifying ==="
  check_app_accounts_marked
  cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "MATCH (te:TransferEvent) WHERE te.demo = true RETURN count(te) AS demoAccessEvents;"
  cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "MATCH (te:TransferEvent) WHERE te.participant STARTS WITH 'did:web:unknown:' RETURN count(te) AS unknownCallersLeft;"
  cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "MATCH (a:AccessApplication) OPTIONAL MATCH (r:HealthDataRequest) RETURN count(DISTINCT a) AS applications, count(DISTINCT r) AS requests;"
  cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
    --non-interactive --format plain \
    "MATCH (p:Patient {resourceId: 'P1'})-[:HAS_OBSERVATION]->(o:Observation) WITH count(o) AS observations MATCH (te:TransferEvent {monthly: true}) RETURN observations, count(te) AS monthlyAccessEvents;"
  check_terminology_keys
  check_nedrex_links
  check_openehr_records
  check_hospital_stay
  check_dataset_publishers
  check_dataspace_assets
  check_clinical_keys
  finish
fi

# openEHR fast-path: only the openEHR records, their provenance and their
# catalogue entry, on the graph as it is (ADR-127). EEHRxF profiles first,
# since the templates link to them. A record that is new to the graph reaches
# OMOP with the next full or omop-only run.
if [ "${SEED_PHASE:-}" = "openehr-only" ]; then
  echo ""
  echo "=== SEED_PHASE=openehr-only: running the openEHR seeds ==="
  run_file "$SEED_DIR"/init-schema.cypher "schema (idempotent)"
  run_file "$SEED_DIR"/register-eehrxf-profiles.cypher "EEHRxF categories, profiles and validation results (#1144)"
  run_openehr_seed
  run_file "$SEED_DIR"/register-healthdcat-ap-r9.cypher "HealthDCAT-AP Release 9 dataset descriptions (#700)"
  load_queued
  echo ""
  echo "=== Verifying ==="
  check_openehr_records
  check_dataset_publishers
  check_clinical_keys
  finish
fi

run_file "$SEED_DIR"/init-schema.cypher "schema"
run_file "$SEED_DIR"/insert-synthetic-schema-data.cypher "synthetic data"
# Issue #1167: the 200 patients of scripts/generate-graph-seed.py (seed 42,
# the same every run), the population the local stack and the NeDRex demo
# use: its rheumatoid arthritis cohort of 21 is among them. The seed image
# carries the generated file (neo4j-seed.yml writes it at build time); a run
# from neo4j/ (CI's e2e, run-e2e-local.sh) has none and keeps its smaller
# graph. Loaded before the migrations below, which correct what the generator
# writes (organisation names, SNOMED CT and RxNorm codes, keys), as they do
# locally. MERGE only.
if [ -f "$SEED_DIR"/generated-graph-seed.cypher ]; then
  run_file "$SEED_DIR"/generated-graph-seed.cypher "generator population: 200 patients (scripts/generate-graph-seed.py, #1167)"
else
  echo ""
  echo "=== generator population: no generated-graph-seed.cypher in ${SEED_DIR}; skipped (only the seed image carries it, #1167) ==="
fi
run_file "$SEED_DIR"/register-dsp-marketplace.cypher "DSP marketplace"
run_file "$SEED_DIR"/mark-own-use-records.cypher "app accounts are for the person's own use (ADR-133)"
run_file "$SEED_DIR"/register-fhir-dataset-hdcatap.cypher "FHIR DCAT-AP"
run_file "$SEED_DIR"/register-fhir-dataset-hdcatap-spe2.cypher "FHIR DCAT-AP SPE2"
run_file "$SEED_DIR"/register-eehrxf-profiles.cypher "EEHRxF profiles"
run_file "$SEED_DIR"/register-national-profiles.cypher "German profiles (MII Kerndatensatz)"
run_file "$SEED_DIR"/register-ehds-credentials.cypher "EHDS credentials"
run_file "$SEED_DIR"/fhir-to-omop-transform.cypher "FHIR→OMOP transform"
run_file "$SEED_DIR"/seed-transfer-events.cypher "transfer events"
run_file "$SEED_DIR"/seed-trust-center.cypher "trust center"
run_file "$SEED_DIR"/seed-es-hdab.cypher "MedReg ES, second HDAB (#27)"
run_file "$SEED_DIR"/seed-audit-provenance.cypher "audit provenance"
run_file "$SEED_DIR"/seed-compliance-matrix.cypher "compliance matrix"

# Discussion #265: the data the four persona overviews need and the relations
# between the personas: the demo patient's LOINC-coded measurements at
# AlphaKlinik, her consents to studies, twelve months of access events per
# consumer and dataset, quality label assessments per quarter. Generated by
# scripts/generate-persona-overview-seed.py. Idempotent MERGE.
run_file "$SEED_DIR"/seed-persona-overview.cypher "persona overview (discussion #265)"
run_file "$SEED_DIR"/seed-study-results.cypher "study results: ECG, imaging, vaccinations, medication plan, hospital stay (ADR-059, ADR-138)"
# Issue #1217 (ADR-104): who and what produced a record, as nodes the
# records link to. After the study results and the persona overview,
# whose records it links; MERGE only, every MATCH an index seek.
run_file "$SEED_DIR"/seed-care-providers.cypher "Practitioner, PractitionerRole, CareOrganization and Device nodes (#1217)"

# Issue #1123, ADR-094: two fictional national sources published by MedReg DE,
# described here and kept at the source, and one aggregate a source released
# for publication. Before register-healthdcat-ap-r9.cypher, which adds the
# variables. Idempotent MERGE.
run_file "$SEED_DIR"/seed-national-sources.cypher "national sources: descriptions and a published aggregate (ADR-094)"

# Issue #694: the seeds above now write ehdsArticle as "Art. NN" with the
# adopted numbers of Regulation (EU) 2025/327. Some of them only SET it ON
# CREATE, so a graph seeded before keeps the proposal-era labels; this
# migration corrects them. Idempotent: it matches only the old values.
run_file "$SEED_DIR"/migrate-ehds-article-labels.cypher "EHDS article labels to adopted numbers (#694)"
# scripts/generate-graph-seed.py once wrote real organisations; a graph it
# loaded still holds them. Renames them in place, before the two files below
# match datasets by id. Idempotent, and a no-op on a graph it never loaded.
run_file "$SEED_DIR"/migrate-fictional-organisations.cypher "real organisations from the graph generator to fictional ones"
# Issue #1432: OMOP CDM extracts made by the HL7 FHIR to OMOP IG's maps, as a
# researcher reads them. Generated by scripts/fhir-omop/catalog.py; before
# register-healthdcat-ap-r9.cypher, which completes every dataset. MERGE only.
run_file "$SEED_DIR"/register-omop-ig-catalogue.cypher "OMOP CDM extracts of the FHIR to OMOP IG (#1432)"
run_openehr_seed
run_file "$SEED_DIR"/register-healthdcat-ap-r9.cypher "HealthDCAT-AP Release 9 dataset descriptions (#700)"
run_file "$SEED_DIR"/migrate-dataset-publishers.cypher "every dataset names its publisher Participant (#514)"
run_file "$SEED_DIR"/migrate-clinical-keys.cypher "clinical nodes keyed by resourceId, lab values with a unit (#1222)"
run_file "$SEED_DIR"/migrate-observation-values.cypher "Observation values as numbers (#1218)"
run_file "$SEED_DIR"/seed-spe-permit.cypher "the SPE workspaces' permit covers the Synthea cohort (ADR-121)"
run_file "$SEED_DIR"/register-dataspace-assets.cypher "the dataset behind each dataspace offer, and PharmaCo's permit for the FHIR cohort (ADR-130)"
run_file "$SEED_DIR"/seed-catalog-translations.cypher "dataset descriptions in German, French and Dutch (#782)"

# Phase 26a: bootstrap :Participant source labels + dspCatalogUrl so the
# catalog-crawler has targets and the enricher can link federated datasets
# back to their publishers. Idempotent MERGE, safe to re-run.
run_file "$SEED_DIR"/participant-source-init.cypher "participant source labels (Phase 26a)"

# Phase 26e: CFM tenant profiles + VPAs. Drives /admin/tenants on Azure (where
# there is no live CFM TenantManager) so the dashboard shows non-zero
# Participant Profiles + Disposed VPAs counts. Idempotent MERGE.
run_file "$SEED_DIR"/seed-tenant-profiles.cypher "CFM tenant profiles + VPAs (Phase 26e)"

# Issue #782: the national implementation of the EHDS in DE, AT, BE, FR, NL
# and ES, and which participant is under which. After Phase 26a, which gives
# every participant its country. Idempotent MERGE.
run_file "$SEED_DIR"/seed-jurisdictions.cypher "national EHDS implementation profiles (#782)"

# Phase 26d: NLQ glossary — NL->code mappings for federated templates.
# Stored in Neo4j (not hardcoded) so operators can extend without a
# redeploy. ~30 curated terms across kind=country|concept|credential.
run_file "$SEED_DIR"/nlq-glossary.cypher "NLQ glossary (Phase 26d)"

# Issue #19: backfill :CODED_BY edges from Condition/MedicationRequest/
# Observation to their ontology nodes, using the code strings that are
# already present on the clinical nodes. Fills in the relationships the
# Synthea bulk-import leaves empty so NLQ queries can join to the
# ontology layer cleanly. Idempotent.
run_file "$SEED_DIR"/backfill-coded-by.cypher "CODED_BY edge backfill (issue #19)"

# Issue #19: pharmacovigilance demo cohort (ciprofloxacin + UTI + tendon
# rupture) so the canonical NLQ teaching question returns a real cohort
# against the Synthea-based synthetic dataset (which does not include
# fluoroquinolones out of the box). 6 fictional patients. Idempotent.
run_file "$SEED_DIR"/issue-19-demo-seed.cypher "pharmacovigilance demo cohort (issue #19)"

# Issue #1167: the seeds above once paired SNOMED CT codes with the label of
# another disease (breast cancer with the code of colon cancer, and so on).
# Recodes what an earlier run left, after the persona and issue #19 seeds.
# Idempotent: it matches the old codes only.
run_file "$SEED_DIR"/migrate-snomed-condition-codes.cypher "SNOMED CT codes that named another disease (#1167)"
run_file "$SEED_DIR"/migrate-rxnorm-codes.cypher "RxNorm codes that named another drug (#1167)"
run_file "$SEED_DIR"/seed-omop-concept-ids.cypher "OMOP standard concept ids for conditions and drugs (#1167)"

# Issue #1215: the loader, seed-study-results.cypher and the graph generator
# once merged LOINC, SNOMED CT and RxNorm nodes on `code`, beside the keyed
# nodes the other seeds write, so a concept existed twice. Merges each such
# node into its keyed twin (relationships moved, the copy removed) and keys
# the rest. After every seed that writes terminology nodes. Idempotent.
run_file "$SEED_DIR"/migrate-terminology-keys.cypher "terminology nodes keyed by their constrained key (#1215)"
# Issue #1231: one type per key, a string; integer twins merged into it.
run_file "$SEED_DIR"/migrate-terminology-key-types.cypher "terminology keys as strings, integer twins merged (#1231)"

# Issue #1167: the NeDRex (REPO4EU) disorders the hub's SNOMED CT codes map to,
# their MONDO ancestors and the drugs indicated for them, with the source of
# each indication. Generated by scripts/nedrex/import_nedrex.py from the open
# dump (doi:10.5281/zenodo.23940639, CC BY 4.0). After the terminology seeds,
# since it links the keyed SnomedConcept nodes. Idempotent MERGE.
run_file "$SEED_DIR"/seed-nedrex.cypher "NeDRex 2.2.13 disorders and indications for the hub's conditions (#1167)"
# Issue #1219 (ADR-103): versioned code mappings in L5, the original code and
# the mapped one side by side (RxNorm to ATC and EDQM, SNOMED CT to Orphacode),
# GPS membership of the SNOMED CT codes and the ICD-10 edition. Generated by
# scripts/terminology/build_code_mappings.py. After the terminology seeds,
# since it matches the keyed concepts. Idempotent MERGE and SET.
run_file "$SEED_DIR"/seed-code-mappings.cypher "ATC, EDQM and Orphacode mappings, SNOMED CT GPS, ICD-10 edition (#1219)"

# Phase 25b (Issue #13): Structural embeddings (FastRP) — always on, no API.
# Requires the graph-data-science plugin; silently no-ops on installs without
# it (the CALL gds.version() check below logs a warning so the operator sees
# the miss, but the rest of the seed still succeeds).
if cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
     --non-interactive --format plain \
     "CALL gds.version() YIELD gdsVersion RETURN gdsVersion;" > /dev/null 2>&1; then
  run_file "$SEED_DIR"/register-embeddings-fastrp.cypher "FastRP structural embeddings"
else
  echo ""
  echo "=== SKIPPED: FastRP embeddings (graph-data-science plugin not loaded) ==="
  echo "  Install GDS to enable GraphRAG — see docker-compose.yml NEO4J_PLUGINS."
fi

# Phase 25d (Issue #13): Semantic embeddings via Azure OpenAI — optional.
# Only runs when AZURE_OPENAI_API_KEY is present in the seed environment; a
# fresh local install with no API key simply skips this step.
if [ -n "${AZURE_OPENAI_API_KEY:-}" ] && [ -n "${AZURE_OPENAI_EMBEDDINGS_URL:-}" ]; then
  run_file "$SEED_DIR"/register-embeddings-aoai.cypher "Azure OpenAI semantic embeddings"
fi

load_queued
echo ""
echo "=== Verifying ==="
cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
  --non-interactive --format plain \
  "MATCH (n) RETURN count(n) AS nodeCount;"
cypher-shell -a "$NEO4J_URI" -u "$NEO4J_USER" -p "$NEO4J_PASSWORD" \
  --non-interactive --format plain \
  "MATCH ()-[r]->() RETURN count(r) AS relCount;"
check_terminology_keys
check_nedrex_links
check_openehr_records
check_hospital_stay
check_dataset_publishers
check_dataspace_assets
check_clinical_keys
check_app_accounts_marked
check_app_accounts_not_in_omop

finish
