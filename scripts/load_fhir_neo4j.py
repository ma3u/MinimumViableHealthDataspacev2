#!/usr/bin/env python3
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""
Phase 3b: Load Synthea FHIR R4 bundles into the Neo4j Health Knowledge Graph.

Uses UNWIND bulk upserts (one Cypher call per resource type per bundle) for
fast loading of large cohorts.

Usage:
    python3 scripts/load_fhir_neo4j.py [--dir neo4j/import/fhir] \
                                        [--uri bolt://localhost:7687] \
                                        [--user neo4j] \
                                        [--password healthdataspace] \
                                        [--dataset-id urn:uuid:riverside:dataset:diab-001]
"""

import argparse
import glob
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

try:
    from neo4j import GraphDatabase
except ImportError:
    sys.exit("ERROR: neo4j package not found.  Run: pip install neo4j")

# ── Bulk UNWIND Cypher (one call per resource type per bundle) ────────────────

# Terminology nodes are merged on the key neo4j/init-schema.cypher makes
# unique (#1215): SnomedConcept.conceptId, LoincCode.loincNumber,
# RxNormConcept.rxcui. Merged on `code`, the constraint never saw them and a
# concept the seeds had already written existed twice. `code` stays as a
# property for the readers that show it. The seeds write SNOMED CT and RxNorm
# keys as integers and as strings, so an existing concept is looked up by
# either before a new one is made; neo4j/migrate-terminology-keys.cypher
# merges what an earlier run split. test_load_fhir_neo4j.py checks the keys.

UPSERT_PATIENTS = """
UNWIND $rows AS row
MERGE (p:Patient {id: row.id})
SET p.resourceId = row.id,
    p.name      = row.name,
    p.birthDate = row.birthDate,
    p.gender    = row.gender,
    p.deceased  = row.deceased,
    p.city      = row.city,
    p.state     = row.state
WITH p, row WHERE row.datasetId <> ''
MATCH (hd:HealthDataset {datasetId: row.datasetId})
MERGE (p)-[:FROM_DATASET]->(hd)
"""

UPSERT_ENCOUNTERS = """
UNWIND $rows AS row
MERGE (e:Encounter {id: row.id})
SET e.resourceId = row.id,
    e.name   = row.name,
    e.date   = row.date,
    e.class  = row.encClass,
    e.type   = row.type,
    e.status = row.status,
    e.endDate = row.endDate,
    e.reasonCode    = row.reasonCode,
    e.reasonSystem  = row.reasonSystem,
    e.reasonDisplay = row.reasonDisplay,
    e.admitSource        = row.admitSource,
    e.admitSourceSystem  = row.admitSourceSystem,
    e.admitSourceDisplay = row.admitSourceDisplay,
    e.dischargeDisposition        = row.dischargeDisposition,
    e.dischargeDispositionSystem  = row.dischargeDispositionSystem,
    e.dischargeDispositionDisplay = row.dischargeDispositionDisplay
WITH e, row WHERE row.patientId <> ''
MATCH (p:Patient {id: row.patientId})
MERGE (p)-[:HAS_ENCOUNTER]->(e)
"""

UPSERT_CONDITIONS = """
UNWIND $rows AS row
MERGE (c:Condition {id: row.id})
SET c.resourceId = row.id,
    c.name      = row.name,
    c.onsetDate = row.onsetDate,
    c.code      = row.code,
    c.display   = row.display,
    c.system    = row.system,
    c.status    = row.status,
    c.verificationStatus = row.verificationStatus
WITH c, row WHERE row.patientId <> ''
MATCH (p:Patient {id: row.patientId})
MERGE (p)-[:HAS_CONDITION]->(c)
"""

LINK_CONDITIONS_SNOMED = """
UNWIND $rows AS row
MATCH (c:Condition {id: row.id})
OPTIONAL MATCH (known:SnomedConcept)
  WHERE known.conceptId = toString(row.code)
WITH c, row, head(collect(known)) AS known
FOREACH (k IN CASE WHEN known IS NULL THEN [] ELSE [known] END |
  MERGE (c)-[:CODED_BY]->(k))
FOREACH (_ IN CASE WHEN known IS NULL THEN [1] ELSE [] END |
  MERGE (s:SnomedConcept {conceptId: toString(row.code)})
    ON CREATE SET s.code = row.code, s.name = row.display,
                  s.description = row.display
    ON MATCH SET s.code = coalesce(s.code, row.code)
  MERGE (c)-[:CODED_BY]->(s))
"""

UPSERT_OBSERVATIONS = """
UNWIND $rows AS row
MERGE (o:Observation {id: row.id})
SET o.resourceId = row.id,
    o.name     = row.name,
    o.dateTime = row.dateTime,
    o.code     = row.code,
    o.display  = row.display,
    o.system   = row.system,
    o.value    = row.value,
    o.valueQuantity = row.value,
    o.unit     = row.unit,
    o.ucumCode = row.ucumCode,
    o.valueCode       = row.valueCode,
    o.valueCodeSystem = row.valueCodeSystem,
    o.valueDisplay    = row.valueDisplay,
    o.category = row.category,
    o.status   = row.status,
    o.codingSystems  = row.codingSystems,
    o.codingCodes    = row.codingCodes,
    o.codingDisplays = row.codingDisplays,
    o.componentCodes    = row.componentCodes,
    o.componentDisplays = row.componentDisplays,
    o.componentValues   = row.componentValues,
    o.componentUnits    = row.componentUnits,
    o.componentUcumCodes = row.componentUcumCodes,
    o.componentAbsentCodes = row.componentAbsentCodes
WITH o, row WHERE row.patientId <> ''
MATCH (p:Patient {id: row.patientId})
MERGE (p)-[:HAS_OBSERVATION]->(o)
"""

# #1218: an Observation's SNOMED CT codings beside its LOINC code.
LINK_OBSERVATIONS_SNOMED = """
UNWIND $rows AS row
MATCH (o:Observation {id: row.id})
MERGE (s:SnomedConcept {conceptId: toString(row.code)})
  ON CREATE SET s.code = row.code, s.name = row.display,
                s.description = row.display
  ON MATCH SET s.code = coalesce(s.code, row.code)
MERGE (o)-[:CODED_BY]->(s)
"""

LINK_OBSERVATIONS_LOINC = """
UNWIND $rows AS row
MATCH (o:Observation {id: row.id})
MERGE (l:LoincCode {loincNumber: row.code})
  ON CREATE SET l.code = row.code, l.name = row.display,
                l.description = row.display
  ON MATCH SET l.code = coalesce(l.code, row.code)
MERGE (o)-[:CODED_BY]->(l)
"""

UPSERT_MEDICATIONS = """
UNWIND $rows AS row
MERGE (m:MedicationRequest {id: row.id})
SET m.resourceId = row.id,
    m.name    = row.name,
    m.date    = row.date,
    m.code    = row.code,
    m.display = row.display,
    m.system  = row.system,
    m.status  = row.status,
    m.intent  = row.intent,
    m.category = row.category
WITH m, row WHERE row.patientId <> ''
MATCH (p:Patient {id: row.patientId})
MERGE (p)-[:HAS_MEDICATION]->(m)
"""

LINK_MEDICATIONS_RXNORM = """
UNWIND $rows AS row
MATCH (m:MedicationRequest {id: row.id})
OPTIONAL MATCH (known:RxNormConcept)
  WHERE known.rxcui = toString(row.code)
WITH m, row, head(collect(known)) AS known
FOREACH (k IN CASE WHEN known IS NULL THEN [] ELSE [known] END |
  MERGE (m)-[:CODED_BY]->(k))
FOREACH (_ IN CASE WHEN known IS NULL THEN [1] ELSE [] END |
  MERGE (r:RxNormConcept {rxcui: toString(row.code)})
    ON CREATE SET r.code = row.code, r.name = row.display,
                  r.description = row.display
    ON MATCH SET r.code = coalesce(r.code, row.code)
  MERGE (m)-[:CODED_BY]->(r))
"""

UPSERT_PROCEDURES = """
UNWIND $rows AS row
MERGE (pr:Procedure {id: row.id})
SET pr.resourceId = row.id,
    pr.name            = row.name,
    pr.performedStart  = row.performedStart,
    pr.performedEnd    = row.performedEnd,
    pr.code            = row.code,
    pr.display         = row.display,
    pr.system          = row.system,
    pr.status          = row.status
WITH pr, row WHERE row.patientId <> ''
MATCH (p:Patient {id: row.patientId})
MERGE (p)-[:HAS_PROCEDURE]->(pr)
"""

LINK_PROCEDURES_SNOMED = """
UNWIND $rows AS row
MATCH (pr:Procedure {id: row.id})
OPTIONAL MATCH (known:SnomedConcept)
  WHERE known.conceptId = toString(row.code)
WITH pr, row, head(collect(known)) AS known
FOREACH (k IN CASE WHEN known IS NULL THEN [] ELSE [known] END |
  MERGE (pr)-[:CODED_BY]->(k))
FOREACH (_ IN CASE WHEN known IS NULL THEN [1] ELSE [] END |
  MERGE (s:SnomedConcept {conceptId: toString(row.code)})
    ON CREATE SET s.code = row.code, s.name = row.display,
                  s.description = row.display
    ON MATCH SET s.code = coalesce(s.code, row.code)
  MERGE (pr)-[:CODED_BY]->(s))
"""

# Only the openEHR import (scripts/openehr/path1.py) writes these: load_bundle
# still leaves Synthea's allergies out, which would change every demo patient's
# summary (#1386). The properties are the ones the FHIR document import writes
# (ui/src/lib/fhir-documents/store.ts), so the hub's reports read both alike.
UPSERT_ALLERGIES = """
UNWIND $rows AS row
MERGE (a:AllergyIntolerance {id: row.id})
SET a.resourceId = row.id,
    a.name               = row.name,
    a.code               = row.code,
    a.display            = row.display,
    a.codeSystem         = row.codeSystem,
    a.clinicalStatus     = row.clinicalStatus,
    a.verificationStatus = row.verificationStatus,
    a.type               = row.type,
    a.category           = row.category,
    a.criticality        = row.criticality,
    a.onsetDate          = row.onsetDate
WITH a, row WHERE row.patientId <> ''
MATCH (p:Patient {id: row.patientId})
MERGE (p)-[:HAS_ALLERGY_INTOLERANCE]->(a)
"""

LINK_ALLERGIES_SNOMED = """
UNWIND $rows AS row
MATCH (a:AllergyIntolerance {id: row.id})
OPTIONAL MATCH (known:SnomedConcept)
  WHERE known.conceptId = toString(row.code)
WITH a, row, head(collect(known)) AS known
FOREACH (k IN CASE WHEN known IS NULL THEN [] ELSE [known] END |
  MERGE (a)-[:CODED_BY]->(k))
FOREACH (_ IN CASE WHEN known IS NULL THEN [1] ELSE [] END |
  MERGE (s:SnomedConcept {conceptId: toString(row.code)})
    ON CREATE SET s.code = row.code, s.name = row.display,
                  s.description = row.display
    ON MATCH SET s.code = coalesce(s.code, row.code)
  MERGE (a)-[:CODED_BY]->(s))
"""


# ── Where a record came from and when (#1581, ADR-140) ─────────────────────────
#
# One Provenance per run; the records name it in `importRun`. A relationship
# to each of 150,000 records would make the node one no query can pass. The
# first source keeps `sourceSystem` and `importedAt`, so a record the openEHR
# import wrote stays openEHR's; `lastImportedAt` moves with every run.

RECORD_IMPORT_RUN = """
MERGE (prov:Provenance {provenanceId: $runId})
  ON CREATE SET prov.recorded = datetime(), prov.activity = 'fhir-load',
    prov.agentRole = 'loader', prov.agentId = 'scripts/load_fhir_neo4j.py',
    prov.name = 'FHIR load of ' + $datasetId, prov.datasetId = $datasetId,
    prov.bundles = $bundles
"""

RECORD_KINDS = {
    "patients": "Patient",
    "encounters": "Encounter",
    "conditions": "Condition",
    "observations": "Observation",
    "medications": "MedicationRequest",
    "procedures": "Procedure",
}


def id_index_cypher(label: str) -> str:
    """The loader finds every record by `id`; the constraints are on
    `resourceId`. Without this index each row scans its whole label, and on
    the live hub 2026-12-30 the load reached 59 of 206 bundles in 3 hours."""
    return (f"CREATE INDEX {label.lower()}_record_id IF NOT EXISTS "
            f"FOR (n:{label}) ON (n.id)")


def import_time_cypher(label: str) -> str:
    return f"""
UNWIND $ids AS id
MATCH (n:{label} {{id: id}})
SET n.sourceSystem = coalesce(n.sourceSystem, 'fhir-load'),
    n.importedAt = coalesce(n.importedAt, datetime()),
    n.lastImportedAt = datetime(),
    n.importRun = $runId
"""


# ── Who and what produced a record (#1217, ADR-104) ───────────────────────────
#
# A Synthea run writes its Practitioners, PractitionerRoles and Organizations
# in practitionerInformation*.json and hospitalInformation*.json, and the
# patient bundles refer to them conditionally
# (`Practitioner?identifier=http://hl7.org/fhir/sid/us-npi|9999…`); a Device
# sits in the patient bundle. They become nodes keyed by resourceId and are
# linked from the records, every MATCH a seek on a literal label and an
# indexed key (init-schema.cypher). main() loads the information bundles
# first, so a conditional reference finds its target.

UPSERT_PRACTITIONERS = """
UNWIND $rows AS row
MERGE (pr:Practitioner {resourceId: row.id})
SET pr.id = row.id, pr.identifier = row.identifier, pr.name = row.name,
    pr.given = row.given, pr.family = row.family, pr.prefix = row.prefix,
    pr.gender = row.gender
"""

UPSERT_CARE_ORGANIZATIONS = """
UNWIND $rows AS row
MERGE (co:CareOrganization {resourceId: row.id})
SET co.id = row.id, co.identifier = row.identifier, co.name = row.name,
    co.typeCode = row.typeCode, co.typeDisplay = row.typeDisplay,
    co.city = row.city, co.country = row.country
"""

UPSERT_PRACTITIONER_ROLES = """
UNWIND $rows AS row
MERGE (role:PractitionerRole {resourceId: row.id})
SET role.id = row.id, role.roleCode = row.roleCode,
    role.roleSystem = row.roleSystem, role.roleDisplay = row.roleDisplay,
    role.iscoCode = row.iscoCode, role.iscoDisplay = row.iscoDisplay
"""

UPSERT_DEVICES = """
UNWIND $rows AS row
MERGE (d:Device {resourceId: row.id})
SET d.id = row.id, d.deviceName = row.deviceName, d.typeCode = row.typeCode,
    d.typeSystem = row.typeSystem, d.typeText = row.typeText,
    d.emdnCode = row.emdnCode, d.emdnDisplay = row.emdnDisplay
WITH d, row WHERE row.patientId <> ''
MATCH (p:Patient {resourceId: row.patientId})
MERGE (p)-[:HAS_DEVICE]->(d)
"""


def link_cypher(source: str, rel: str, target: str, by: str) -> str:
    """A link from a record to an actor: literal labels, both ends seeked on
    an index (`resourceId`, or `identifier` for a conditional reference)."""
    return f"""
UNWIND $rows AS row
MATCH (n:{source} {{resourceId: row.id}})
MATCH (a:{target} {{{by}: row.ref}})
MERGE (n)-[:{rel}]->(a)
"""


# (record label, reference element, relationship, actor labels a reference
# may name). A reference names its resource type, so each row goes to the
# one statement of its type.
ACTOR_LINKS = [
    ("MedicationRequest", "requester", "PRESCRIBED_BY"),
    ("Encounter", "participant", "PARTICIPANT"),
    ("Encounter", "serviceProvider", "SERVICE_PROVIDER"),
    ("Observation", "performer", "PERFORMED_BY"),
    ("Observation", "device", "MEASURED_BY"),
]
ACTOR_LABEL = {
    "Practitioner": "Practitioner",
    "PractitionerRole": "PractitionerRole",
    "Organization": "CareOrganization",
    "Device": "Device",
}
ISCO08 = "urn:oid:2.16.840.1.113883.2.9.6.2.7"


def _identifier(r: dict) -> str:
    ids = r.get("identifier") or []
    first = ids[0] if ids else {}
    return f"{first.get('system', '')}|{first.get('value', '')}" if first.get("value") else ""


def _reference(ref) -> tuple[str, str, str] | None:
    """(resource type, 'resourceId' or 'identifier', value) of a Reference:
    `Practitioner/abc`, `urn:uuid:abc` with its type, or Synthea's
    conditional `Practitioner?identifier=system|value`."""
    if not isinstance(ref, dict):
        return None
    s = ref.get("reference") or ""
    if "?identifier=" in s:
        rtype, ident = s.split("?identifier=", 1)
        return (rtype, "identifier", ident) if rtype in ACTOR_LABEL else None
    if s.startswith("urn:uuid:") and ref.get("type") in ACTOR_LABEL:
        return (ref["type"], "resourceId", s[len("urn:uuid:"):])
    if "/" in s:
        rtype, rid = s.rsplit("/", 1)[-2:] if s.count("/") > 1 else s.split("/", 1)
        rtype = rtype.rsplit("/", 1)[-1]
        return (rtype, "resourceId", rid) if rtype in ACTOR_LABEL else None
    return None


def _refs(r: dict, element: str) -> list:
    v = r.get(element)
    if element == "participant":
        return [p.get("individual") for p in (v or []) if isinstance(p, dict)]
    return v if isinstance(v, list) else [v] if v else []


def actor_rows(r: dict, patient_id: str) -> tuple[str, dict] | None:
    """The node row of a Practitioner, PractitionerRole, Organization or Device."""
    rtype = r.get("resourceType")
    rid = r.get("id")
    if not rid:
        return None
    if rtype == "Practitioner":
        n = (r.get("name") or [{}])[0]
        given = " ".join(n.get("given", []))
        prefix = " ".join(n.get("prefix", []))
        family = n.get("family", "")
        return "practitioners", {
            "id": rid, "identifier": _identifier(r),
            "name": n.get("text") or " ".join(x for x in (prefix, given, family) if x),
            "given": given or None, "family": family or None, "prefix": prefix or None,
            "gender": r.get("gender") or None,
        }
    if rtype == "Organization":
        t = ((r.get("type") or [{}])[0].get("coding") or [{}])[0]
        a = (r.get("address") or [{}])[0]
        return "organizations", {
            "id": rid, "identifier": _identifier(r), "name": r.get("name", ""),
            "typeCode": t.get("code"), "typeDisplay": t.get("display"),
            "city": a.get("city"), "country": a.get("country"),
        }
    if rtype == "PractitionerRole":
        c = ((r.get("code") or [{}])[0].get("coding") or [{}])[0]
        isco = c.get("system") == ISCO08
        return "roles", {
            "id": rid, "roleCode": c.get("code"), "roleSystem": c.get("system"),
            "roleDisplay": c.get("display"),
            "iscoCode": c.get("code") if isco else None,
            "iscoDisplay": c.get("display") if isco else None,
            "practitioner": _reference(r.get("practitioner")),
            "organization": _reference(r.get("organization")),
        }
    if rtype == "Device":
        t = (r.get("type") or {})
        c = (t.get("coding") or [{}])[0]
        emdn = "emdn" in (c.get("system") or "").lower() or "eHDSIMedicalDevice" in (c.get("system") or "")
        name = (r.get("deviceName") or [{}])[0].get("name") or c.get("display")
        return "devices", {
            "id": rid, "deviceName": name, "typeCode": c.get("code"),
            "typeSystem": c.get("system"), "typeText": t.get("text") or c.get("display"),
            "emdnCode": c.get("code") if emdn else None,
            "emdnDisplay": c.get("display") if emdn else None,
            "patientId": patient_id,
        }
    return None


# ── The stay a record belongs to ──────────────────────────────────────────────

# (record label, relationship): what was diagnosed and done during an
# encounter, from the record's `encounter` reference. The hub's hospital
# discharge report is built from these (#1386).
STAY_LINKS = {"Condition": "RECORDED_DURING", "Procedure": "PERFORMED_DURING",
              "Observation": "PART_OF", "MedicationRequest": "PRESCRIBED_DURING"}
# Results and prescriptions are linked to an inpatient stay only: nothing reads
# the link of an office visit, and Synthea names a visit on every one of them.
INPATIENT_ONLY = {"Observation", "MedicationRequest"}
INPATIENT_CLASSES = {"IMP", "ACUTE", "NONAC"}


def stay_cypher(label: str) -> str:
    return f"""
UNWIND $rows AS row
MATCH (n:{label} {{resourceId: row.id}})
MATCH (e:Encounter {{resourceId: row.encounter}})
MERGE (n)-[:{STAY_LINKS[label]}]->(e)
"""


def encounter_ids(entries: list) -> dict[str, str]:
    """Every way the bundle may name an encounter -> the encounter's id."""
    out = {}
    for entry in entries:
        r = entry.get("resource", {})
        if r.get("resourceType") == "Encounter" and r.get("id"):
            for name in (entry.get("fullUrl"), f"Encounter/{r['id']}", f"urn:uuid:{r['id']}"):
                if name:
                    out[name] = r["id"]
    return out


def inpatient_ids(entries: list) -> set[str]:
    """The ids of the bundle's hospital stays (v3-ActCode)."""
    return {
        e["resource"].get("id") for e in entries
        if e.get("resource", {}).get("resourceType") == "Encounter"
        and (e["resource"].get("class") or {}).get("code") in INPATIENT_CLASSES
    }


def _medication_category(categories: list | None) -> str | None:
    """`discharge` when the source says so in any category, else its first (ADR-139)."""
    codes = [c["code"] for cat in categories or [] for c in cat.get("coding") or [] if c.get("code")]
    return "discharge" if "discharge" in codes else next(iter(codes), None)


def _concept(concept) -> tuple[str | None, str | None, str | None]:
    """(code, system, display) of a CodeableConcept's first coding, or its text."""
    concept = concept or {}
    c = (concept.get("coding") or [{}])[0]
    return c.get("code"), c.get("system"), c.get("display") or concept.get("text")


# ── Bundle parser ─────────────────────────────────────────────────────────────

UCUM = "http://unitsofmeasure.org"


def _number(v):
    """A quantity's value as a number, or None (#1218: it was a string)."""
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    try:
        return float(str(v).strip())
    except (TypeError, ValueError):
        return None


def _quantity(q):
    """(value, printed unit, UCUM code) of a FHIR Quantity.

    The unit as the source printed it, and the UCUM code only when the source
    says it is one (system unitsofmeasure.org); the FHIR facade maps a printed
    unit without one (#1214)."""
    q = q or {}
    printed = (q.get("unit") or q.get("code") or "").strip()
    ucum = (q.get("code") or "").strip() if q.get("system") == UCUM else ""
    return _number(q.get("value")), printed, ucum


def _codings(concept):
    """Every coding of a CodeableConcept, LOINC first (#1218)."""
    codings = [c for c in (concept or {}).get("coding", []) if c.get("code")]
    return sorted(codings, key=lambda c: "loinc" not in (c.get("system") or "").lower())


def _coded_value(r):
    """(code, system, display) of an Observation's valueCodeableConcept.

    A coded result (urine colour, smoking status) has no number; the loader
    kept nothing of it, and the OMOP transform wrote 0.0 for it (#1432,
    scripts/fhir-omop/README.md). SNOMED first, then the first coding with a
    code; the text alone when there is no coding."""
    concept = r.get("valueCodeableConcept") or {}
    codings = sorted(
        (c for c in concept.get("coding", []) if c.get("code")),
        key=lambda c: "snomed" not in (c.get("system") or "").lower(),
    )
    if codings:
        c = codings[0]
        return c["code"], c.get("system") or None, c.get("display") or concept.get("text") or None
    return None, None, concept.get("text") or None


def _components(r):
    """An Observation's components as aligned lists (#1218).

    Neo4j keeps no null in a list, so a component without a numeric value is
    named in componentAbsentCodes rather than given an empty slot."""
    out = {k: [] for k in ("componentCodes", "componentDisplays", "componentValues",
                           "componentUnits", "componentUcumCodes", "componentAbsentCodes")}
    for comp in r.get("component") or []:
        cs = _codings(comp.get("code"))
        if not cs:
            continue
        value, unit, ucum = _quantity(comp.get("valueQuantity"))
        if value is None:
            out["componentAbsentCodes"].append(cs[0]["code"])
            continue
        out["componentCodes"].append(cs[0]["code"])
        out["componentDisplays"].append(cs[0].get("display") or (comp.get("code") or {}).get("text") or "")
        out["componentValues"].append(value)
        out["componentUnits"].append(unit)
        out["componentUcumCodes"].append(ucum)
    return out


def parse_bundle(bundle_path: str, dataset_id: str):
    """Parse a FHIR bundle file into typed row lists ready for UNWIND upserts."""
    with open(bundle_path, encoding="utf-8") as f:
        bundle = json.load(f)
    return parse_bundle_data(bundle, dataset_id)


def parse_bundle_data(bundle: dict, dataset_id: str):
    """parse_bundle for a bundle already in memory (the openEHR path 1, #1386 A3)."""
    if bundle.get("resourceType") != "Bundle":
        return None

    entries = bundle.get("entry", [])

    # Find patient id first
    patient_id = ""
    for entry in entries:
        r = entry.get("resource", {})
        if r.get("resourceType") == "Patient":
            patient_id = r["id"]
            break

    patients, encounters, conditions, observations, medications, procedures = [], [], [], [], [], []
    allergies, allergy_snomed_rows = [], []
    snomed_rows, loinc_rows, rxnorm_rows, proc_snomed_rows = [], [], [], []
    obs_snomed_rows = []
    actors = {"practitioners": [], "organizations": [], "roles": [], "devices": []}
    links: list[dict] = []
    stays = encounter_ids(entries)
    inpatient = inpatient_ids(entries)
    stay_rows: dict[str, list] = {label: [] for label in STAY_LINKS}

    for entry in entries:
        r = entry.get("resource", {})
        rtype = r.get("resourceType", "")

        found = actor_rows(r, patient_id)
        if found:
            actors[found[0]].append(found[1])
            continue
        for source, element, rel in ACTOR_LINKS:
            if rtype != source or not r.get("id"):
                continue
            for ref in _refs(r, element):
                target = _reference(ref)
                if target:
                    links.append({"source": source, "rel": rel, "target": ACTOR_LABEL[target[0]],
                                  "by": target[1], "id": r["id"], "ref": target[2]})
        stay = stays.get((r.get("encounter") or {}).get("reference") or "")
        if rtype in stay_rows and stay and r.get("id") and (rtype not in INPATIENT_ONLY or stay in inpatient):
            stay_rows[rtype].append({"id": r["id"], "encounter": stay})

        if rtype == "Patient":
            pid = r["id"]
            names = r.get("name", [])
            n = names[0] if names else {}
            given = " ".join(n.get("given", []))
            family = n.get("family", "")
            name = f"{given} {family}".strip() or pid
            patients.append({
                "id": pid, "name": name,
                "birthDate": r.get("birthDate", ""),
                "gender": r.get("gender", ""),
                "deceased": r.get("deceasedDateTime", r.get("deceasedBoolean", False)),
                "city": (r.get("address") or [{}])[0].get("city", ""),
                "state": (r.get("address") or [{}])[0].get("state", ""),
                "datasetId": dataset_id or "",
            })

        elif rtype == "Encounter" and patient_id:
            eid = r["id"]
            date = r.get("period", {}).get("start", "")
            enc_class = r.get("class", {}).get("code", "")
            enc_type_codings = (r.get("type") or [{}])[0].get("coding", [])
            enc_type = (
                enc_type_codings[0].get("display", enc_type_codings[0].get("code", ""))
                if enc_type_codings else ""
            )
            reason = _concept((r.get("reasonCode") or [None])[0])
            stay_details = r.get("hospitalization") or {}
            admitted = _concept(stay_details.get("admitSource"))
            discharged = _concept(stay_details.get("dischargeDisposition"))
            encounters.append({
                "id": eid,
                "name": f"Encounter {date[:10] if date else eid}",
                "date": date, "encClass": enc_class, "type": enc_type,
                "status": r.get("status", ""), "patientId": patient_id,
                "endDate": r.get("period", {}).get("end"),
                "reasonCode": reason[0], "reasonSystem": reason[1], "reasonDisplay": reason[2],
                "admitSource": admitted[0], "admitSourceSystem": admitted[1],
                "admitSourceDisplay": admitted[2],
                "dischargeDisposition": discharged[0], "dischargeDispositionSystem": discharged[1],
                "dischargeDispositionDisplay": discharged[2],
            })

        elif rtype == "Condition" and patient_id:
            cid = r["id"]
            codings = r.get("code", {}).get("coding", [])
            code = codings[0].get("code", "") if codings else ""
            display = (
                codings[0].get("display", r.get("code", {}).get("text", ""))
                if codings else ""
            )
            system = codings[0].get("system", "") if codings else ""
            onset = r.get("onsetDateTime", (r.get("onsetPeriod") or {}).get("start", ""))
            cs_codings = (r.get("clinicalStatus") or {}).get("coding", [])
            status = cs_codings[0].get("code", "") if cs_codings else ""
            # ADR-122: a refuted or unconfirmed diagnosis must not become an
            # OMOP condition, so the transform needs to see it.
            vs_codings = (r.get("verificationStatus") or {}).get("coding", [])
            verification = vs_codings[0].get("code") if vs_codings else None
            row = {
                "id": cid, "name": display or cid, "onsetDate": onset,
                "code": code, "display": display, "system": system,
                "status": status, "verificationStatus": verification,
                "patientId": patient_id,
            }
            conditions.append(row)
            if code and "snomed" in system.lower():
                snomed_rows.append({"id": cid, "code": code, "display": display})

        elif rtype == "Observation" and patient_id:
            oid = r["id"]
            # #1218: every coding, LOINC first; the first is the node's code.
            codings = _codings(r.get("code"))
            text = (r.get("code") or {}).get("text", "")
            primary = codings[0] if codings else {}
            code = primary.get("code", "")
            display = primary.get("display", text) if codings else ""
            system = primary.get("system", "")
            value, unit, ucum = _quantity(r.get("valueQuantity"))
            value_code, value_system, value_display = _coded_value(r)
            cat_codings = (r.get("category") or [{}])[0].get("coding", [])
            cat = cat_codings[0].get("code", "") if cat_codings else ""
            row = {
                "id": oid, "name": display or oid,
                "dateTime": r.get("effectiveDateTime", ""),
                "code": code, "display": display, "system": system,
                "value": value, "unit": unit or None, "ucumCode": ucum or None,
                "valueCode": value_code, "valueCodeSystem": value_system,
                "valueDisplay": value_display,
                "category": cat, "status": r.get("status"),
                "patientId": patient_id,
                "codingSystems": [c.get("system", "") for c in codings],
                "codingCodes": [c["code"] for c in codings],
                "codingDisplays": [c.get("display", "") for c in codings],
                **_components(r),
            }
            observations.append(row)
            for c in codings:
                sys_ = (c.get("system") or "").lower()
                link = {"id": oid, "code": c["code"], "display": c.get("display", display)}
                if "loinc" in sys_:
                    loinc_rows.append(link)
                elif "snomed" in sys_:
                    obs_snomed_rows.append(link)

        elif rtype == "MedicationRequest" and patient_id:
            mid = r["id"]
            med = r.get("medicationCodeableConcept") or {}
            codings = med.get("coding", [])
            code = codings[0].get("code", "") if codings else ""
            display = codings[0].get("display", med.get("text", "")) if codings else ""
            system = codings[0].get("system", "") if codings else ""
            row = {
                "id": mid, "name": display or mid,
                "date": r.get("authoredOn", ""),
                "code": code, "display": display, "system": system,
                "status": r.get("status", ""), "intent": r.get("intent", ""),
                "category": _medication_category(r.get("category")),
                "patientId": patient_id,
            }
            medications.append(row)
            if code and "rxnorm" in system.lower():
                rxnorm_rows.append({"id": mid, "code": code, "display": display})

        elif rtype == "Procedure" and patient_id:
            prid = r["id"]
            codings = r.get("code", {}).get("coding", [])
            code = codings[0].get("code", "") if codings else ""
            display = (
                codings[0].get("display", r.get("code", {}).get("text", ""))
                if codings else ""
            )
            system = codings[0].get("system", "") if codings else ""
            period = r.get("performedPeriod") or {}
            performed_start = period.get("start", r.get("performedDateTime", ""))
            performed_end = period.get("end", "")
            row = {
                "id": prid, "name": display or prid,
                "performedStart": performed_start,
                "performedEnd": performed_end,
                "code": code, "display": display, "system": system,
                "status": r.get("status", ""),
                "patientId": patient_id,
            }
            procedures.append(row)
            if code and "snomed" in system.lower():
                proc_snomed_rows.append({"id": prid, "code": code, "display": display})

        elif rtype == "AllergyIntolerance" and patient_id:
            aid = r["id"]
            code, system, display = _concept(r.get("code"))
            allergies.append({
                "id": aid, "name": display or aid,
                "code": code, "display": display, "codeSystem": system,
                "clinicalStatus": _concept(r.get("clinicalStatus"))[0],
                "verificationStatus": _concept(r.get("verificationStatus"))[0],
                "type": r.get("type"),
                "category": next(iter(r.get("category") or []), None),
                "criticality": r.get("criticality"),
                "onsetDate": r.get("onsetDateTime") or (r.get("onsetPeriod") or {}).get("start"),
                "patientId": patient_id,
            })
            if code and "snomed" in (system or "").lower():
                allergy_snomed_rows.append({"id": aid, "code": code, "display": display})

    return {
        "patients": patients, "encounters": encounters,
        "conditions": conditions, "snomed_rows": snomed_rows,
        "observations": observations, "loinc_rows": loinc_rows,
        "obs_snomed_rows": obs_snomed_rows,
        "medications": medications, "rxnorm_rows": rxnorm_rows,
        "procedures": procedures, "proc_snomed_rows": proc_snomed_rows,
        "allergies": allergies, "allergy_snomed_rows": allergy_snomed_rows,
        "actors": actors, "links": links, "stay_rows": stay_rows,
    }


def load_bundle(session, bundle_path: str, dataset_id: str, stats: dict, run_id: str):
    data = parse_bundle(bundle_path, dataset_id)
    if data is None:
        return
    try:
        with session.begin_transaction() as tx:
            load_actors(tx, data["actors"], stats)
            if data["patients"]:
                tx.run(UPSERT_PATIENTS, rows=data["patients"])
                stats["Patient"] = stats.get("Patient", 0) + len(data["patients"])
            if data["encounters"]:
                tx.run(UPSERT_ENCOUNTERS, rows=data["encounters"])
                stats["Encounter"] = stats.get("Encounter", 0) + len(data["encounters"])
            if data["conditions"]:
                tx.run(UPSERT_CONDITIONS, rows=data["conditions"])
                if data["snomed_rows"]:
                    tx.run(LINK_CONDITIONS_SNOMED, rows=data["snomed_rows"])
                stats["Condition"] = stats.get("Condition", 0) + len(data["conditions"])
            if data["observations"]:
                tx.run(UPSERT_OBSERVATIONS, rows=data["observations"])
                if data["loinc_rows"]:
                    tx.run(LINK_OBSERVATIONS_LOINC, rows=data["loinc_rows"])
                if data["obs_snomed_rows"]:
                    tx.run(LINK_OBSERVATIONS_SNOMED, rows=data["obs_snomed_rows"])
                stats["Observation"] = stats.get("Observation", 0) + len(data["observations"])
            if data["medications"]:
                tx.run(UPSERT_MEDICATIONS, rows=data["medications"])
                if data["rxnorm_rows"]:
                    tx.run(LINK_MEDICATIONS_RXNORM, rows=data["rxnorm_rows"])
                stats["MedicationRequest"] = (
                    stats.get("MedicationRequest", 0) + len(data["medications"])
                )
            if data["procedures"]:
                tx.run(UPSERT_PROCEDURES, rows=data["procedures"])
                if data["proc_snomed_rows"]:
                    tx.run(LINK_PROCEDURES_SNOMED, rows=data["proc_snomed_rows"])
                stats["Procedure"] = (
                    stats.get("Procedure", 0) + len(data["procedures"])
                )
            if data["patients"]:
                # A device belongs to the patient, written after the patient.
                if data["actors"]["devices"]:
                    tx.run(UPSERT_DEVICES, rows=data["actors"]["devices"])
                    stats["Device"] = stats.get("Device", 0) + len(data["actors"]["devices"])
            for kind, label in RECORD_KINDS.items():
                if data[kind]:
                    tx.run(import_time_cypher(label), ids=[row["id"] for row in data[kind]],
                           runId=run_id)
            load_links(tx, data["links"], stats)
            for label, rows in data["stay_rows"].items():
                if rows:
                    tx.run(stay_cypher(label), rows=rows)
                    stats[STAY_LINKS[label]] = stats.get(STAY_LINKS[label], 0) + len(rows)
            tx.commit()
    except Exception as e:
        print(f"\n  WARN [{os.path.basename(bundle_path)}]: {e}")


def load_actors(tx, actors: dict, stats: dict):
    """Practitioners, organisations and roles; devices wait for their patient."""
    for key, cypher, label in [
        ("practitioners", UPSERT_PRACTITIONERS, "Practitioner"),
        ("organizations", UPSERT_CARE_ORGANIZATIONS, "CareOrganization"),
        ("roles", UPSERT_PRACTITIONER_ROLES, "PractitionerRole"),
    ]:
        if actors[key]:
            tx.run(cypher, rows=actors[key])
            stats[label] = stats.get(label, 0) + len(actors[key])
    role_links = []
    for role in actors["roles"]:
        for element, rel in (("practitioner", "PRACTITIONER"), ("organization", "AT_ORGANIZATION")):
            target = role.get(element)
            if target:
                role_links.append({"source": "PractitionerRole", "rel": rel,
                                   "target": ACTOR_LABEL[target[0]], "by": target[1],
                                   "id": role["id"], "ref": target[2]})
    load_links(tx, role_links, stats)


def load_links(tx, links: list, stats: dict):
    """One statement per (record, relationship, actor, key) the links use."""
    groups: dict[tuple, list] = {}
    for link in links:
        groups.setdefault((link["source"], link["rel"], link["target"], link["by"]), []).append(
            {"id": link["id"], "ref": link["ref"]}
        )
    for (source, rel, target, by), rows in sorted(groups.items()):
        tx.run(link_cypher(source, rel, target, by), rows=rows)
        stats[rel] = stats.get(rel, 0) + len(rows)


def information_first(paths: list[str]) -> list[str]:
    """Synthea's practitioner and hospital bundles before the patients', so a
    conditional reference finds its Practitioner or Organization."""
    def info(p: str) -> bool:
        name = os.path.basename(p)
        return name.startswith("practitionerInformation") or name.startswith("hospitalInformation")
    return sorted(paths, key=lambda p: (not info(p), p))


# ── Main ──────────────────────────────────────────────────────────────────────

def unknown_patients(session, paths: list[str]) -> list[str]:
    """Ids of the patients in these bundles that the graph does not have."""
    ids = []
    for path in paths:
        with open(path, encoding="utf-8") as f:
            entries = json.load(f).get("entry", [])
        ids += [
            e["resource"]["id"] for e in entries
            if e.get("resource", {}).get("resourceType") == "Patient"
        ]
    known = session.run(
        "MATCH (p:Patient) WHERE p.id IN $ids RETURN collect(p.id) AS known", ids=ids
    ).single()["known"]
    return sorted(set(ids) - set(known))


def main():
    repo_root = Path(__file__).parent.parent
    default_fhir_dir = repo_root / "neo4j" / "import" / "fhir"

    parser = argparse.ArgumentParser(
        description="Load Synthea FHIR bundles into Neo4j (bulk UNWIND)"
    )
    parser.add_argument("--dir", default=str(default_fhir_dir),
                        help="Directory with *.json bundles")
    parser.add_argument("--uri", default="bolt://localhost:7687")
    parser.add_argument("--user", default="neo4j")
    parser.add_argument("--password", default="healthdataspace")
    parser.add_argument("--dataset-id", default="urn:uuid:riverside:dataset:diab-001",
                        help="HealthDataset id to link patients to")
    parser.add_argument("--start-index", type=int, default=0,
                        help="Start loading from this bundle index (0-based)")
    parser.add_argument("--end-index", type=int, default=None,
                        help="Stop loading at this bundle index (exclusive)")
    parser.add_argument("--known-patients-only", action="store_true",
                        help="Write nothing if a bundle has a patient the graph does not know. "
                             "Synthea generates new patients on every run; this keeps a "
                             "reload from adding them (or KNOWN_PATIENTS_ONLY=1)")
    args = parser.parse_args()

    # Override from environment variables (for scripted use)
    uri = os.environ.get("NEO4J_URI", args.uri)
    user = os.environ.get("NEO4J_USER", args.user)
    password = os.environ.get("NEO4J_PASSWORD", args.password)
    known_only = args.known_patients_only or os.environ.get("KNOWN_PATIENTS_ONLY") == "1"

    bundles = information_first(glob.glob(os.path.join(args.dir, "*.json")))
    if not bundles:
        sys.exit(
            f"ERROR: No *.json files found in {args.dir}\n"
            "Run scripts/generate-synthea.sh first."
        )

    # Apply index range for federated/partial loading
    bundles = bundles[args.start_index:args.end_index]

    print("=== Phase 3b: Load FHIR Bundles → Neo4j ===")
    print(f"Bundles   : {len(bundles)} (index {args.start_index}–{args.end_index or 'end'})")
    print(f"Neo4j URI : {uri}")
    print(f"Dataset   : {args.dataset_id}")
    print("")

    driver = GraphDatabase.driver(uri, auth=(user, password))
    stats: dict = {}

    run_id = f"fhir-load-{datetime.now(timezone.utc).isoformat(timespec='seconds')}"
    with driver.session() as session:
        if known_only:
            unknown = unknown_patients(session, bundles)
            if unknown:
                sys.exit(
                    f"ERROR: {len(unknown)} patients of these bundles are not in the graph, "
                    f"for example {unknown[0]}. Nothing was written."
                )
            print("Every patient of these bundles is in the graph already.")
        for label in RECORD_KINDS.values():
            session.run(id_index_cypher(label)).consume()
        session.run("CALL db.awaitIndexes(600)").consume()
        session.run(RECORD_IMPORT_RUN, runId=run_id, datasetId=args.dataset_id,
                    bundles=len(bundles)).consume()
        for i, path in enumerate(bundles, 1):
            label = os.path.basename(path)
            print(f"  [{i:3d}/{len(bundles)}] {label}", end="\r", flush=True)
            load_bundle(session, path, args.dataset_id, stats, run_id)

    driver.close()

    print("\n")
    print("✓ Import complete")
    print("")
    for rtype, count in sorted(stats.items()):
        print(f"  {rtype:<25} {count:>6} nodes upserted")
    print("")
    print("Next: run FHIR → OMOP transform:")
    print(
        "  cat neo4j/fhir-to-omop-transform.cypher | "
        "docker exec -i health-dataspace-neo4j cypher-shell -u neo4j -p healthdataspace"
    )


if __name__ == "__main__":
    main()
