# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""openEHR into the graph, path 1 (#1386 A3, ADR-116 decision 3).

The CDR is read only through the openEHR REST API and AQL (ADR-116
decision 4). Every composition in an EHR held by AlphaKlinik Berlin goes
through openFHIR to FHIR, is parsed by scripts/load_fhir_neo4j.py and written
into L3 with the loader's own statements; neo4j/fhir-to-omop-transform.cypher
then takes it into L4 like any other FHIR record.

What path 1 adds to the loader, as ADR-116 decision 1 and the FHIR document
import (#1173, ui/src/lib/fhir-documents/store.ts) do it:

- A record the patient already has is not written twice. The same rule as
  the document import: the same code (Condition, MedicationRequest,
  AllergyIntolerance), the same code and day (Procedure), the same code, day,
  value and unit (Observation).
  The import's Provenance points at the existing node instead.
- Every node the import writes carries `sourceSystem: 'openEHR'`,
  `compositionUid`, `templateId` and `ehrId`, and `OptedOut` when its patient
  opted out (ADR-062).
- One `Provenance` per composition (activity `openehr-import`, the CDR as
  agent) with `TARGET` to every node it wrote or confirmed.
- Keys are derived from the composition: openFHIR's FHIR has no resource ids,
  so a record is `openehr-<uuid5(composition, type, position)>`, the same on
  every run.

    python3 scripts/openehr/path1.py load --uri bolt://localhost:7687
    python3 scripts/openehr/path1.py load --audit-proxy http://localhost:9090   # Art. 9
    python3 scripts/openehr/path1.py compare --container openehr-path1-neo4j

`compare` runs three scenarios on a throwaway Neo4j container (it wipes it)
and writes scripts/openehr/report/path1.{json,md}. Needs the openEHR overlay
with the round trip's compositions (scripts/openehr/roundtrip.py), Docker and
the `neo4j` driver (Python 3.10 or later, as the loader).
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import urllib.parse
import uuid
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))

import roundtrip  # noqa: E402
from roundtrip import EHRBASE, OPENFHIR, SUBJECT_NAMESPACE, StepError, http  # noqa: E402

ROOT = HERE.parents[1]
REPORT = HERE / "report"
# The test documents' Klarbefund app account (ADR-124).
APP_ACCOUNT = "sandbox-demo"

# uuid5 namespace for path 1 keys; any fixed uuid does.
KEY_NAMESPACE = uuid.UUID("5d2a6f0e-3c1b-4b8e-9a51-7e0c4f1d2a86")

# The kinds parse_bundle_data returns that path 1 writes, with the rule that
# finds the same record already in the patient's graph (store.ts's BLOCKS).
KINDS = [
    {
        "kind": "conditions",
        "label": "Condition",
        "rel": "HAS_CONDITION",
        "natural": "r.code <> '' AND same.code = r.code",
        "upsert": "UPSERT_CONDITIONS",
        "links": [("LINK_CONDITIONS_SNOMED", "snomed_rows")],
    },
    {
        "kind": "observations",
        "label": "Observation",
        "rel": "HAS_OBSERVATION",
        "natural": (
            "same.code = r.code AND coalesce(same.unit, '') = coalesce(r.unit, '')"
            " AND left(coalesce(same.dateTime, toString(same.effectiveDate), same.date, ''), 10)"
            " = left(coalesce(r.dateTime, ''), 10)"
            " AND toFloat(coalesce(same.valueQuantity, same.value)) = toFloat(r.value)"
        ),
        "upsert": "UPSERT_OBSERVATIONS",
        "links": [("LINK_OBSERVATIONS_LOINC", "loinc_rows"), ("LINK_OBSERVATIONS_SNOMED", "obs_snomed_rows")],
    },
    {
        "kind": "medications",
        "label": "MedicationRequest",
        "rel": "HAS_MEDICATION",
        "natural": "r.code <> '' AND coalesce(same.medicationCode, same.code) = r.code",
        "upsert": "UPSERT_MEDICATIONS",
        "links": [("LINK_MEDICATIONS_RXNORM", "rxnorm_rows")],
    },
    {
        "kind": "procedures",
        "label": "Procedure",
        "rel": "HAS_PROCEDURE",
        "natural": (
            "r.code <> '' AND same.code = r.code AND"
            " left(toString(coalesce(same.performedStart, same.date, '')), 10)"
            " = left(coalesce(r.performedStart, ''), 10)"
        ),
        "upsert": "UPSERT_PROCEDURES",
        "links": [("LINK_PROCEDURES_SNOMED", "proc_snomed_rows")],
    },
    {
        "kind": "allergies",
        "label": "AllergyIntolerance",
        "rel": "HAS_ALLERGY_INTOLERANCE",
        "natural": "r.code <> '' AND same.code = r.code",
        "upsert": "UPSERT_ALLERGIES",
        "links": [("LINK_ALLERGIES_SNOMED", "allergy_snomed_rows")],
    },
    {
        "kind": "encounters",
        "label": "Encounter",
        "rel": "HAS_ENCOUNTER",
        "natural": "false",
        "upsert": "UPSERT_ENCOUNTERS",
        "links": [],
    },
]

# FHIR resource types the loader writes; anything else openFHIR returns is
# counted as not loaded.
LOADED_TYPES = {"Patient", "Condition", "Observation", "MedicationRequest", "Procedure", "AllergyIntolerance", "Encounter"}
WRAPPER_TYPES = {"Composition"}

OMOP_LABELS = [
    "OMOPPerson",
    "OMOPVisitOccurrence",
    "OMOPConditionOccurrence",
    "OMOPMeasurement",
    "OMOPDrugExposure",
    "OMOPProcedureOccurrence",
]
L3_LABELS = ["Condition", "Observation", "MedicationRequest", "Procedure", "AllergyIntolerance", "Encounter"]


# ── pure helpers (unit-tested) ─────────────────────────────────────────────


def base_uid(uid: str) -> str:
    """The composition's id without the system and version: `<uuid>::<system>::<n>` -> `<uuid>`."""
    return uid.split("::", 1)[0]


def system_of(uid: str) -> str:
    """The CDR's system id inside a version uid, the agent of the import."""
    parts = uid.split("::")
    return parts[1] if len(parts) > 1 else ""


def record_key(uid: str, rtype: str, position: int) -> str:
    """A stable key for the position-th resource of a type in a composition."""
    return "openehr-" + str(uuid.uuid5(KEY_NAMESPACE, f"{base_uid(uid)}/{rtype}/{position}"))


def provenance_id(uid: str) -> str:
    """One Provenance per composition version."""
    return "openehr-import-" + str(uuid.uuid5(KEY_NAMESPACE, uid))


def report_times(fhir: dict) -> dict[str, str]:
    """fullUrl of each result -> the effective time of the report that lists it."""
    times = {}
    for entry in fhir.get("entry", []):
        report = entry.get("resource") or {}
        when = report.get("effectiveDateTime")
        if report.get("resourceType") != "DiagnosticReport" or not when:
            continue
        for result in report.get("result", []):
            if result.get("reference"):
                times[result["reference"]] = when
    return times


LABORATORY = "laboratory"
# The category codes by which a report says it is a laboratory report: HL7
# v2-0074 LAB, LOINC "Laboratory studies (set)", FHIR's own.
LABORATORY_CODES = {"LAB", "26436-6", LABORATORY}
LABORATORY_CATEGORY = {
    "coding": [
        {
            "system": "http://terminology.hl7.org/CodeSystem/observation-category",
            "code": LABORATORY,
            "display": "Laboratory",
        }
    ]
}


def laboratory_results(fhir: dict) -> set[str]:
    """fullUrl of each result a laboratory report lists."""
    found = set()
    for entry in fhir.get("entry", []):
        report = entry.get("resource") or {}
        if report.get("resourceType") != "DiagnosticReport":
            continue
        codes = {c.get("code") for category in report.get("category") or [] for c in category.get("coding") or []}
        if codes & LABORATORY_CODES:
            found |= {r["reference"] for r in report.get("result", []) if r.get("reference")}
    return found


def keyed_bundle(fhir: dict, patient_key: str, uid: str) -> tuple[dict, Counter, int]:
    """The FHIR openFHIR returned, as a bundle the loader reads.

    The composition wrapper goes, every other resource gets its stable key,
    and a Patient with the graph's key leads so the loader attaches the
    records to it. A result without an effective time of its own takes its
    report's: openFHIR 3.0.8 puts a lab composition's time on the
    DiagnosticReport only (A2), and without it no lab value could be matched.
    The same goes for the category: without `laboratory` on the value, the
    hub's Art. 7 laboratory report leaves it out (export.py).
    Returns the bundle, the resource types the loader does not load and how
    many results took their report's time.
    """
    entries = [{"resource": {"resourceType": "Patient", "id": patient_key}}]
    positions: Counter = Counter()
    skipped: Counter = Counter()
    times = report_times(fhir)
    laboratory = laboratory_results(fhir)
    dated = 0
    for entry in in_stay(fhir).get("entry", []):
        resource = dict(entry.get("resource") or {})
        rtype = resource.get("resourceType")
        if not rtype or rtype in WRAPPER_TYPES:
            continue
        if rtype not in LOADED_TYPES or rtype == "Patient":
            skipped[rtype] += 1
            continue
        if rtype == "Observation" and not resource.get("effectiveDateTime") and entry.get("fullUrl") in times:
            resource["effectiveDateTime"] = times[entry["fullUrl"]]
            dated += 1
        if rtype == "Observation" and not resource.get("category") and entry.get("fullUrl") in laboratory:
            resource["category"] = [LABORATORY_CATEGORY]
        resource["id"] = record_key(uid, rtype, positions[rtype])
        positions[rtype] += 1
        # The fullUrl stays, so a record still finds the encounter it names.
        entries.append({**({"fullUrl": entry["fullUrl"]} if entry.get("fullUrl") else {}), "resource": resource})
    return {"resourceType": "Bundle", "type": "collection", "entry": entries}, skipped, dated


STAY_TYPES = ("Condition", "Procedure", "MedicationRequest")


def in_stay(fhir: dict) -> dict:
    """The document with each section's record naming the document's stay.

    A discharge report says which stay it is about once, on the Composition,
    and openFHIR leaves `encounter` off the Condition, the Procedure and the
    MedicationRequest. All are entries of a document about one stay, so the graph can link them to it
    as the loader links any record that names its encounter."""
    entries = fhir.get("entry", [])
    composition = next((e["resource"] for e in entries if (e.get("resource") or {}).get("resourceType") == "Composition"), {})
    stay = (composition.get("encounter") or {}).get("reference")
    if not stay or stay not in {e.get("fullUrl") for e in entries}:
        return fhir
    listed = {ref.get("reference") for s in composition.get("section") or [] for ref in s.get("entry") or []}
    out = []
    for entry in entries:
        resource = entry.get("resource") or {}
        if entry.get("fullUrl") in listed and resource.get("resourceType") in STAY_TYPES:
            resource = {**resource, "encounter": resource.get("encounter") or {"reference": stay}}
        out.append({**entry, "resource": resource})
    return {**fhir, "entry": out}


def composition_codes(composition: dict) -> Counter:
    """How often each code (terminology, code) occurs in a canonical composition."""
    found: Counter = Counter()

    def walk(node) -> None:
        if isinstance(node, dict):
            code = node.get("defining_code")
            if isinstance(code, dict) and code.get("code_string"):
                found[((code.get("terminology_id") or {}).get("value", ""), code["code_string"])] += 1
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(composition)
    return found


def fhir_codes(fhir: dict) -> Counter:
    """How often each code (system, code) leads a record path 1 loads."""
    found: Counter = Counter()
    for entry in fhir.get("entry", []):
        resource = entry.get("resource") or {}
        if resource.get("resourceType") not in LOADED_TYPES - {"Patient"}:
            continue
        concept = resource.get("code") or resource.get("medicationCodeableConcept") or {}
        for coding in concept.get("coding") or []:
            if coding.get("code"):
                found[(coding.get("system", ""), coding["code"])] += 1
                break
    return found


def _system(name: str) -> str:
    """http://snomed.info/sct and SNOMED-CT, http://loinc.org and LOINC: one name each."""
    name = name.lower().removeprefix("http://").removeprefix("https://")
    return {"snomed.info/sct": "snomed-ct", "loinc.org": "loinc"}.get(name, name)


def multiplied(composition: dict, fhir: dict) -> list[str]:
    """Codes the FHIR holds more often than the composition it came from.

    A code the composition does not hold at all may be the mapping's own
    constant, so only a code it holds and the FHIR repeats counts. openFHIR
    3.0.8 does this when a repeated element has more than ten occurrences:
    `sliceForOccurrence` takes `:1` as the prefix of `:10` to `:19`, so the
    second item gets a later item's values and its own are gone.
    """
    held: Counter = Counter()
    for (terminology, code), n in composition_codes(composition).items():
        held[(_system(terminology), code)] += n
    out = []
    for (system, code), n in sorted(fhir_codes(fhir).items()):
        m = held[(_system(system), code)]
        if m and n > m:
            out.append(f"{code} {n} times, the composition holds it {m}")
    return out


def split(rows: list[dict], matches: dict[str, str | None]) -> tuple[list[dict], dict[str, str]]:
    """Rows to write, and rows confirmed by another node (row id -> that node's elementId).

    A row whose match is its own key (an earlier run of path 1) is written
    again, which changes nothing; a row matched by another node is confirmed.
    """
    write, confirmed = [], {}
    for row in rows:
        match = matches.get(row["id"])
        if match is None or match == "self":
            write.append(row)
        else:
            confirmed[row["id"]] = match
    return write, confirmed


def only(rows: list[dict], ids: set[str]) -> list[dict]:
    return [r for r in rows if r.get("id") in ids]


# ── the CDR ───────────────────────────────────────────────────────────────


def compositions(of: str = SUBJECT_NAMESPACE) -> list[dict]:
    """Every composition in an EHR the hub's holder keeps, through AQL."""
    aql = (
        "SELECT e/ehr_id/value, e/ehr_status/subject/external_ref/id/value,"
        " e/ehr_status/subject/external_ref/namespace, c/uid/value,"
        " c/archetype_details/template_id/value FROM EHR e CONTAINS COMPOSITION c"
    )
    status, raw, _ = http("POST", f"{EHRBASE}/query/aql", body={"q": aql}, headers={"Accept": "application/json"}, auth=True)
    if status != 200:
        raise StepError(f"AQL: HTTP {status} {raw[:300]!r}")
    found = []
    for ehr_id, subject, namespace, uid, template_id in json.loads(raw).get("rows", []):
        if namespace == of:
            found.append({"ehrId": ehr_id, "subject": subject, "uid": uid, "templateId": template_id})
    return sorted(found, key=lambda c: (c["subject"], c["templateId"], c["uid"]))


def fhir_of(composition: dict) -> tuple[dict, dict]:
    """The stored composition and the FHIR openFHIR makes of it."""
    stored = roundtrip.read_back(composition["ehrId"], composition["uid"])
    query = urllib.parse.urlencode({"templateId": composition["templateId"], "ehrId": composition["ehrId"]})
    status, raw, _ = http("POST", f"{OPENFHIR}/openfhir/tofhir?{query}", body=stored)
    if status != 200:
        raise StepError(f"tofhir {composition['uid']}: HTTP {status} {raw[:300]!r}")
    return stored, json.loads(raw)


# ── the graph ─────────────────────────────────────────────────────────────


def connect(uri: str, user: str = "neo4j", password: str = "unused"):
    """A driver without the server's notifications (unknown labels on an empty graph)."""
    from neo4j import GraphDatabase

    return GraphDatabase.driver(uri, auth=(user, password), notifications_min_severity="OFF")


def match_cypher(kind: dict) -> str:
    return f"""
MATCH (p:Patient {{id: $patientId}})
UNWIND $rows AS r
OPTIONAL MATCH (p)-[:{kind['rel']}]->(same:{kind['label']})
  WHERE coalesce(same.resourceId, same.id) = r.id OR ({kind['natural']})
WITH r, collect(DISTINCT same) AS candidates
WITH r, head([c IN candidates WHERE coalesce(c.resourceId, c.id) = r.id] + candidates) AS same
RETURN r.id AS id,
       CASE WHEN same IS NULL THEN null
            WHEN coalesce(same.resourceId, same.id) = r.id THEN 'self'
            ELSE elementId(same) END AS match"""


def tag_cypher(label: str) -> str:
    return f"""
MATCH (p:Patient {{id: $patientId}})
UNWIND $ids AS id
MATCH (n:{label} {{id: id}})
SET n.sourceSystem = 'openEHR', n.compositionUid = $uid, n.templateId = $templateId,
    n.ehrId = $ehrId, n.imported = true, n.importedAt = coalesce(n.importedAt, datetime())
FOREACH (_ IN CASE WHEN p:OptedOut THEN [1] ELSE [] END | SET n:OptedOut)
FOREACH (_ IN CASE WHEN p:OwnUseOnly THEN [1] ELSE [] END | SET n:OwnUseOnly)
RETURN collect(elementId(n)) AS elements"""


def stay_link_cypher(label: str, rel: str) -> str:
    """A record to its stay; the record may be another node that confirmed it."""
    return f"""
UNWIND $rows AS row
MATCH (:Patient {{id: $patientId}})-[:HAS_ENCOUNTER]->(e:Encounter {{resourceId: row.encounter}})
MATCH (:Patient {{id: $patientId}})--(n:{label})
  WHERE elementId(n) = row.element OR (row.element IS NULL AND n.resourceId = row.id)
MERGE (n)-[:{rel}]->(e)"""


PROVENANCE_CYPHER = """
MATCH (p:Patient {id: $patientId})
MERGE (prov:Provenance {provenanceId: $provenanceId})
  ON CREATE SET prov.recorded = datetime(), prov.activity = 'openehr-import',
    prov.agentRole = 'CDR', prov.agentId = $system,
    prov.name = 'openEHR import of ' + $templateId + ' ' + $uid,
    prov.compositionUid = $uid, prov.templateId = $templateId, prov.ehrId = $ehrId
WITH prov
OPTIONAL MATCH (t:OpenEhrTemplate {templateId: $templateId})
FOREACH (_ IN CASE WHEN t IS NULL THEN [] ELSE [1] END | MERGE (prov)-[:USED]->(t))
WITH DISTINCT prov
UNWIND $targets AS target
MATCH (n) WHERE elementId(n) = target
MERGE (prov)-[:TARGET]->(n)
RETURN count(n) AS targets"""


def import_composition(session, loader, composition: dict) -> dict:
    """Path 1 for one composition. Returns what it wrote, confirmed and skipped."""
    stored, fhir = fhir_of(composition)
    bundle, skipped, dated = keyed_bundle(fhir, composition["subject"], composition["uid"])
    result = {
        "composition": composition["uid"],
        "subject": composition["subject"],
        "templateId": composition["templateId"],
        "written": Counter(),
        "confirmed": Counter(),
        "notLoaded": dict(skipped),
        "datedFromReport": dated,
        "refused": multiplied(stored, fhir),
    }
    if result["refused"]:
        # A record that is not what the composition says stays out of the graph.
        result["written"], result["confirmed"] = {}, {}
        return result
    data = loader.parse_bundle_data(bundle, "")
    targets: list[str] = []
    elements: dict[str, str] = {}
    params = {
        "patientId": composition["subject"],
        "uid": composition["uid"],
        "templateId": composition["templateId"],
        "ehrId": composition["ehrId"],
    }
    with session.begin_transaction() as tx:
        found = tx.run("MATCH (p:Patient {id: $patientId}) RETURN count(p) AS n", **params).single()["n"]
        if found != 1:
            raise StepError(f"no Patient {composition['subject']!r} in the graph")
        for kind in KINDS:
            rows = data[kind["kind"]]
            if not rows:
                continue
            matches = {rec["id"]: rec["match"] for rec in tx.run(match_cypher(kind), rows=rows, **params)}
            write, confirmed = split(rows, matches)
            if write:
                ids = {r["id"] for r in write}
                tx.run(getattr(loader, kind["upsert"]), rows=write)
                for statement, key in kind["links"]:
                    linked = only(data[key], ids)
                    if linked:
                        tx.run(getattr(loader, statement), rows=linked)
                targets += tx.run(tag_cypher(kind["label"]), ids=sorted(ids), **params).single()["elements"]
            targets += list(confirmed.values())
            elements.update(confirmed)
            result["written"][kind["label"]] += len(write)
            result["confirmed"][kind["label"]] += len(confirmed)
        for label, rows in data["stay_rows"].items():
            if rows:
                rows = [{**r, "element": elements.get(r["id"])} for r in rows]
                tx.run(stay_link_cypher(label, loader.STAY_LINKS[label]), rows=rows, **params).consume()
        tx.run(
            PROVENANCE_CYPHER,
            provenanceId=provenance_id(composition["uid"]),
            system=system_of(composition["uid"]),
            targets=targets,
            **params,
        ).consume()
        tx.commit()
    result["written"] = dict(result["written"])
    result["confirmed"] = dict(result["confirmed"])
    return result


TEMPLATES_CYPHER = ROOT / "neo4j" / "register-openehr-templates.cypher"


def statements(text: str) -> list[str]:
    """The statements of a generated Cypher file: each ends with `;` at a line end."""
    out = []
    for chunk in text.split(";\n"):
        body = "\n".join(line for line in chunk.splitlines() if not line.lstrip().startswith("//")).strip()
        if body:
            out.append(body.rstrip(";"))
    return out


def register_templates(session) -> None:
    """The templates and their bindings (L2, L5) before the records that use them.

    seed.sh does not load them: openEHR is off by default (ADR-116 decision 6),
    so the graph knows the templates once it holds a record made from one.
    """
    for statement in statements(TEMPLATES_CYPHER.read_text(encoding="utf-8")):
        session.run(statement).consume()


DATASET_CYPHER = ROOT / "neo4j" / "register-openehr-dataset-hdcatap.cypher"
RELEASE_9_CYPHER = ROOT / "neo4j" / "register-healthdcat-ap-r9.cypher"


def register_dataset(session) -> None:
    """The HealthDCAT-AP description of what path 1 imported (#1386 A6): the
    dataset, then Release 9's mandatory and derived properties, which follow
    the records, so after every import."""
    for path in (DATASET_CYPHER, RELEASE_9_CYPHER):
        for statement in statements(path.read_text(encoding="utf-8")):
            session.run(statement).consume()


def split_known(found: list[dict], known: set[str]) -> tuple[list[dict], dict[str, int]]:
    """The compositions of people the graph holds, and how many each other person has."""
    kept = [c for c in found if c["subject"] in known]
    return kept, dict(Counter(c["subject"] for c in found if c["subject"] not in known))


def load(uri: str, user: str, password: str, before_read=None, known_only: bool = False) -> list[dict]:
    """Path 1 for every composition. `before_read(composition)` runs before
    each composition is read from the CDR (access_log.py records the read on
    the person's audit chain there); when it raises, nothing more is read.
    `known_only` leaves out the compositions of people the graph does not
    hold, before they are read; without it the first of them stops the load."""
    import load_fhir_neo4j as loader

    results = []
    driver = connect(uri, user, password)
    try:
        with driver.session() as session:
            register_templates(session)
            found = compositions()
            if known_only:
                known = {rec["id"] for rec in session.run("MATCH (p:Patient) RETURN p.id AS id")}
                found, left_out = split_known(found, known)
                for subject, count in sorted(left_out.items()):
                    print(f"left out: {count} composition(s) of {subject}, no such patient in the graph")
            for composition in found:
                if before_read:
                    before_read(composition)
                results.append(import_composition(session, loader, composition))
            register_dataset(session)
    finally:
        driver.close()
    return results


# ── compare: three scenarios on a throwaway Neo4j ─────────────────────────


def cypher_shell(container: str, statement: str | None = None, file: Path | None = None) -> str:
    command = ["docker", "exec", "-i", container, "cypher-shell", "--format", "plain"]
    if statement:
        command.append(statement)
    done = subprocess.run(
        command, input=file.read_text() if file else None, capture_output=True, text=True, check=False
    )
    if done.returncode != 0:
        raise StepError(f"cypher-shell: {done.stderr.strip()[:300]}")
    return done.stdout


def guard(container: str) -> None:
    """compare wipes the database: only a container made for it."""
    if not container.startswith("openehr-path1"):
        raise SystemExit(f"refusing to wipe {container!r}: compare runs only on a container named openehr-path1*")


def fresh_graph(container: str) -> None:
    cypher_shell(container, "MATCH (n) CALL (n) { DETACH DELETE n } IN TRANSACTIONS OF 10000 ROWS")
    cypher_shell(container, file=ROOT / "neo4j" / "init-schema.cypher")
    cypher_shell(container, file=ROOT / "neo4j" / "register-eehrxf-profiles.cypher")


def transform(container: str) -> None:
    """L4, then the CODED_BY backfill seed.sh runs after it (#19)."""
    cypher_shell(container, file=ROOT / "neo4j" / "fhir-to-omop-transform.cypher")
    cypher_shell(container, file=ROOT / "neo4j" / "backfill-coded-by.cypher")


def direct_load(uri: str) -> None:
    """The same documents straight through the loader, Patient keyed as path 1 keys it."""
    import load_fhir_neo4j as loader

    driver = connect(uri)
    try:
        with driver.session() as session:
            for path in roundtrip.documents():
                bundle = json.loads(path.read_text())
                if roundtrip.template_for(bundle) is None:
                    continue
                key = roundtrip.subject_id(bundle)
                for entry in bundle["entry"]:
                    if entry["resource"].get("resourceType") == "Patient":
                        entry["resource"]["id"] = key
                data = loader.parse_bundle_data(bundle, "")
                with session.begin_transaction() as tx:
                    tx.run(loader.UPSERT_PATIENTS, rows=data["patients"])
                    for kind in KINDS:
                        if data[kind["kind"]]:
                            tx.run(getattr(loader, kind["upsert"]), rows=data[kind["kind"]])
                            for statement, link_key in kind["links"]:
                                if data[link_key]:
                                    tx.run(getattr(loader, statement), rows=data[link_key])
                    tx.commit()
    finally:
        driver.close()


def patients_only(uri: str, opted_out: str) -> None:
    subjects = sorted({c["subject"] for c in compositions()})
    driver = connect(uri)
    try:
        with driver.session() as session:
            session.run("UNWIND $ids AS id MERGE (p:Patient {id: id}) SET p.resourceId = id", ids=subjects).consume()
            session.run("MATCH (p:Patient {id: $id}) SET p:OptedOut", id=opted_out).consume()
    finally:
        driver.close()


def mark_app_account(uri: str, subject: str = APP_ACCOUNT) -> None:
    """Mark the test's app account the way the hub does (ui/src/lib/app-accounts.ts)."""
    driver = connect(uri)
    try:
        with driver.session() as s:
            s.run("MATCH (p:Patient {id: $id}) SET p.sandbox = true, p:OwnUseOnly", id=subject).consume()
    finally:
        driver.close()


def counts(uri: str) -> dict:
    driver = connect(uri)
    out: dict = {"L3": {}, "L4": {}}
    try:
        with driver.session() as session:
            for label in L3_LABELS:
                rec = session.run(
                    f"MATCH (n:{label}) RETURN count(n) AS all,"
                    " count(CASE WHEN n.sourceSystem = 'openEHR' THEN 1 END) AS openEHR,"
                    " count(CASE WHEN n.sourceSystem = 'openEHR' AND n:OptedOut THEN 1 END) AS optedOut,"
                    " count(CASE WHEN (n)-[:MAPPED_TO]->() THEN 1 END) AS mapped"
                ).single()
                out["L3"][label] = dict(rec)
            for label in OMOP_LABELS:
                rec = session.run(
                    f"MATCH (o:{label}) RETURN count(o) AS all,"
                    " count(CASE WHEN EXISTS { MATCH (s)-[:MAPPED_TO]->(o) WHERE s.sourceSystem = 'openEHR' }"
                    " THEN 1 END) AS fromOpenEHR,"
                    " count(CASE WHEN o:OptedOut THEN 1 END) AS optedOut"
                ).single()
                out["L4"][label] = dict(rec)
            rec = session.run(
                "MATCH (pv:Provenance {activity: 'openehr-import'}) OPTIONAL MATCH (pv)-[:TARGET]->(n)"
                " RETURN count(DISTINCT pv) AS provenance, count(n) AS targets,"
                " count(CASE WHEN n IS NOT NULL AND n.sourceSystem IS NULL THEN 1 END) AS confirmedTargets"
            ).single()
            out["provenance"] = dict(rec)
            rec = session.run(
                "OPTIONAL MATCH (t:OpenEhrTemplate) WITH count(t) AS templates"
                " OPTIONAL MATCH (:OpenEhrTemplate)-[m:MAPS_TO]->(:EEHRxFProfile)"
                " WITH templates, count(m) AS mapsTo, count(CASE WHEN m.validated THEN 1 END) AS validated"
                " OPTIONAL MATCH (:OpenEhrTemplate)-[:BINDS]->(cm:CodeMapping)"
                " WITH templates, mapsTo, validated, count(cm) AS bindings,"
                " count(CASE WHEN (cm)-[:TO_CODE]->() THEN 1 END) AS bindingsWithConcept"
                " OPTIONAL MATCH (pv:Provenance {activity: 'openehr-import'})-[:USED]->(:OpenEhrTemplate)"
                " WITH templates, mapsTo, validated, bindings, bindingsWithConcept, count(pv) AS importsUsingTemplate"
                " OPTIONAL MATCH (n) WHERE n.sourceSystem = 'openEHR'"
                f" AND ({' OR '.join(f'n:{label}' for label in L3_LABELS)})"
                " RETURN templates, mapsTo, validated, bindings, bindingsWithConcept, importsUsingTemplate,"
                " count(n) AS openEHRRecords, count(CASE WHEN (n)-[:CODED_BY]->() THEN 1 END) AS openEHRRecordsCoded"
            ).single()
            out["model"] = dict(rec)
    finally:
        driver.close()
    return out


def compare(container: str, opted_out: str) -> dict:
    guard(container)
    port = subprocess.run(
        ["docker", "port", container, "7687"], capture_output=True, text=True, check=True
    ).stdout.split()[0]
    uri = f"bolt://{port}"
    report: dict = {"optedOutPatient": opted_out}

    fresh_graph(container)
    patients_only(uri, opted_out)
    report["openEHR alone"] = {"imports": load(uri, "neo4j", "unused")}
    transform(container)
    report["openEHR alone"]["graph"] = counts(uri)

    fresh_graph(container)
    direct_load(uri)
    transform(container)
    report["FHIR direct"] = {"graph": counts(uri)}

    report["both"] = {"imports": load(uri, "neo4j", "unused")}
    transform(container)
    report["both"]["graph"] = counts(uri)
    second = load(uri, "neo4j", "unused")
    transform(container)
    report["both"]["second run"] = counts(uri)
    report["both"]["second run imports"] = second
    return report


def totals(imports: list[dict], field: str) -> Counter:
    total: Counter = Counter()
    for result in imports:
        total.update(result.get(field, {}))
    return total


def markdown(report: dict) -> str:
    alone, direct, both = report["openEHR alone"], report["FHIR direct"], report["both"]
    lines = [
        "# openEHR path 1 into the graph",
        "",
        "Written by `scripts/openehr/path1.py compare` (#1386 A3). The compositions the",
        "round trip committed to EHRbase go through openFHIR to FHIR and",
        "`scripts/load_fhir_neo4j.py` into L3, then `neo4j/fhir-to-omop-transform.cypher`",
        "into L4. Three runs on a throwaway Neo4j:",
        "",
        "- **openEHR alone:** the patients, then path 1. "
        f"`{report['optedOutPatient']}` opted out first (Art. 71, ADR-062).",
        "- **FHIR direct:** the same documents straight through the loader, as the hub loads them.",
        "- **both:** FHIR direct, then path 1 on top, then path 1 again.",
        "",
        "## L3, records per label",
        "",
        "| Label | openEHR alone | FHIR direct | both | of which openEHR | openEHR and opted out |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
    ]
    for label in L3_LABELS:
        a, d, b = alone["graph"]["L3"][label], direct["graph"]["L3"][label], both["graph"]["L3"][label]
        lines.append(
            f"| {label} | {a['openEHR']} | {d['all']} | {b['all']} | {b['openEHR']} | {a['optedOut']} |"
        )
    lines += [
        "",
        "## L4, OMOP rows per table",
        "",
        "| Table | openEHR alone | FHIR direct | both | added by openEHR | opted out (alone) |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
    ]
    for label in OMOP_LABELS:
        a, d, b = alone["graph"]["L4"][label], direct["graph"]["L4"][label], both["graph"]["L4"][label]
        lines.append(
            f"| {label} | {a['all']} | {d['all']} | {b['all']} | {b['all'] - d['all']} | {a['optedOut']} |"
        )
    written, confirmed = totals(both["imports"], "written"), totals(both["imports"], "confirmed")
    not_loaded = totals(alone["imports"], "notLoaded")
    second_written = totals(both["second run imports"], "written")
    lines += [
        "",
        "## Path 1 beside the direct load",
        "",
        "A record the patient already has is confirmed, not written again (the rule of the",
        "FHIR document import, #1173). What path 1 wrote anyway is what it could not match.",
        "",
        "| Label | confirmed | written |",
        "| --- | ---: | ---: |",
    ]
    for label in L3_LABELS:
        if written[label] or confirmed[label]:
            lines.append(f"| {label} | {confirmed[label]} | {written[label]} |")
    same = both["second run"] == both["graph"]
    lines += [
        "",
        f"A second run changes nothing in the graph: **{'yes' if same else 'no'}** "
        f"(it wrote {sum(second_written.values())} records again under their own keys).",
        "",
        f"{sum(r['datedFromReport'] for r in alone['imports'])} lab results had no effective time"
        " of their own and took their report's.",
        "",
        "## Refused",
        "",
        "A composition whose FHIR holds a code more often than the composition does is not",
        "imported at all: openFHIR overwrote one of its records with another.",
        "",
    ]
    lines += [
        f"- `{r['subject']}` {r['templateId']}: {'; '.join(r['refused'])}"
        for r in alone["imports"]
        if r["refused"]
    ] or ["- none"]
    lines += [
        "",
        "## Not loaded",
        "",
        "Resource types openFHIR returned that `load_fhir_neo4j.py` does not write:",
        "",
    ]
    lines += [f"- {rtype}: {n}" for rtype, n in sorted(not_loaded.items())] or ["- none"]
    model = alone["graph"]["model"]
    lines += [
        "",
        "## L2 and L5 (openEHR alone)",
        "",
        f"- {model['templates']} `OpenEhrTemplate` nodes, {model['mapsTo']} `MAPS_TO` an EEHRxF profile"
        f" ({model['validated']} validated; #1386 A5 validates).",
        f"- {model['bindings']} term bindings as `CodeMapping` (ADR-103),"
        f" {model['bindingsWithConcept']} of them with `TO_CODE` to a concept the graph holds.",
        f"- {model['importsUsingTemplate']} imports `USED` their template;"
        f" {model['openEHRRecordsCoded']} of {model['openEHRRecords']} records from openEHR are `CODED_BY` a concept.",
    ]
    prov = alone["graph"]["provenance"]
    lines += [
        "",
        "## Provenance",
        "",
        f"openEHR alone: {prov['provenance']} `Provenance` nodes (activity `openehr-import`),"
        f" {prov['targets']} `TARGET` links. Both: {both['graph']['provenance']['provenance']} nodes,"
        f" {both['graph']['provenance']['targets']} links, {both['graph']['provenance']['confirmedTargets']}"
        " of them to records the direct load had written.",
    ]
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    one = sub.add_parser("load", help="import every composition into a Neo4j")
    one.add_argument("--uri", default="bolt://localhost:7687")
    one.add_argument("--user", default="neo4j")
    one.add_argument("--password", default="healthdataspace")
    one.add_argument(
        "--audit-proxy",
        help="neo4j-proxy URL: record each read on the person's audit chain first (Art. 9, access_log.py)",
    )
    one.add_argument(
        "--known-only",
        action="store_true",
        help="leave out compositions of people the graph does not hold, and name them, instead of stopping",
    )
    many = sub.add_parser("compare", help="three scenarios on a throwaway Neo4j container")
    many.add_argument("--container", default="openehr-path1-neo4j")
    many.add_argument("--opted-out", default="patient-2000")
    args = parser.parse_args()
    if args.command == "load":
        before_read = None
        if args.audit_proxy:
            import access_log

            before_read = access_log.recorder(args.audit_proxy)
        for result in load(args.uri, args.user, args.password, before_read, args.known_only):
            print(json.dumps(result))
        print("Next: neo4j/fhir-to-omop-transform.cypher takes the new records into L4.")
        return 0
    report = compare(args.container, args.opted_out)
    REPORT.mkdir(parents=True, exist_ok=True)
    stable = json.loads(json.dumps(report, default=dict))
    for scenario in stable.values():
        for key in ("imports", "second run imports"):
            for result in scenario.get(key, []) if isinstance(scenario, dict) else []:
                # The uid changes whenever the round trip commits again.
                result["composition"] = f"<{result['templateId']} of {result['subject']}>"
    (REPORT / "path1.json").write_text(json.dumps(stable, indent=2, ensure_ascii=False) + "\n")
    (REPORT / "path1.md").write_text(markdown(stable))
    print(markdown(stable))
    return 0


if __name__ == "__main__":
    sys.exit(main())
