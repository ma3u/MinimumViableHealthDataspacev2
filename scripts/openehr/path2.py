# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Path 2 of #1386 into L4, on the comparison graph only (ADR-116, ADR-119).

Eos converts the CDR's compositions into OMOP CDM 5.4 in the overlay's
omop-db (with the vocabulary subset, vocabulary.py). This loads those rows
into L4 of a throwaway Neo4j next to path 1's:

- one OMOP person per patient: path 2's rows hang on the person path 1 made
  for the EHR's subject, or on one keyed the way the transform keys it
  (md5 of `Patient/<id>`, ADR-098) when path 1 made none;
- each event row its own node, with path 1's labels and CDM names, plus
  `omopPath: 'eos'`, `sourceSystem: 'openEHR'` and `ehrId`, keyed by the MD5
  of `openEHR/<table>/<ehr id>/<source value>/<date>/<n>` (Eos keeps no
  composition uid on a row);
- `MAPPED_TO {path: 'eos', lossOfDetail}` from the path 1 node it matches by
  EHR, code and date; a row with no counterpart is loaded, not linked;
- nothing of a patient who opted out (ADR-062): Eos is sent only the EHRs
  eos.py lets through, so their rows never reach omop-db. A row whose
  patient opts out later still gets `OptedOut`;
- nothing of an app account either (ADR-124), for the same reason.

The transform ignores rows with `omopPath`, so path 1 is the same with or
without path 2. Observations have no L4 label in the hub and are counted as
not loaded.

    python3 scripts/openehr/path2.py check    # path 1, Eos, path 2 on a throwaway Neo4j

check wipes the Neo4j it is given, refuses any container not named
openehr-path1*, and writes scripts/openehr/report/path2.{json,md}.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import subprocess
import sys
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import eos  # noqa: E402
import path1  # noqa: E402
import roundtrip  # noqa: E402
import vocabulary  # noqa: E402

REPORT = HERE / "report"
PATH = "eos"
OPTED_OUT = "patient-2000"
TIMES_AQL = (
    "SELECT e/ehr_id/value, c/context/start_time/value, v/commit_audit/time_committed/value"
    " FROM EHR e CONTAINS VERSION v CONTAINS COMPOSITION c"
)

# What each loaded CDM table becomes in L4, and how its row meets path 1.
TABLES = {
    "condition_occurrence": {
        "label": "OMOPConditionOccurrence", "key": "conditionOccurrenceId", "edge": "HAS_CONDITION_OCCURRENCE",
        "l3": "Condition", "l3Date": "onsetDate",
        "sql": "condition_occurrence_id AS id, person_id, condition_concept_id AS concept, condition_start_date::text AS day,"
               " condition_source_value AS source, NULL::text AS unit, NULL::bigint AS unit_concept, NULL::float AS value",
        "props": {"concept": "conditionConceptId", "day": "conditionStartDate", "source": "conditionSourceValue"},
    },
    "measurement": {
        "label": "OMOPMeasurement", "key": "measurementId", "edge": "HAS_MEASUREMENT",
        "l3": "Observation", "l3Date": "dateTime",
        "sql": "measurement_id AS id, person_id, measurement_concept_id AS concept, measurement_date::text AS day,"
               " measurement_source_value AS source, unit_source_value AS unit, unit_concept_id AS unit_concept,"
               " value_as_number AS value",
        "props": {"concept": "measurementConceptId", "day": "measurementDate", "source": "measurementSourceValue",
                  "unit": "unit", "unit_concept": "unitConceptId", "value": "valueAsNumber"},
    },
    "procedure_occurrence": {
        "label": "OMOPProcedureOccurrence", "key": "procedureOccurrenceId", "edge": "HAS_PROCEDURE_OCCURRENCE",
        "l3": "Procedure", "l3Date": "performedStart",
        "sql": "procedure_occurrence_id AS id, person_id, procedure_concept_id AS concept, procedure_date::text AS day,"
               " procedure_source_value AS source, NULL::text AS unit, NULL::bigint AS unit_concept, NULL::float AS value",
        "props": {"concept": "procedureConceptId", "day": "procedureDate", "source": "procedureSourceValue"},
    },
    "drug_exposure": {
        "label": "OMOPDrugExposure", "key": "drugExposureId", "edge": "HAS_DRUG_EXPOSURE",
        "l3": "MedicationRequest", "l3Date": "authoredOn",
        "sql": "drug_exposure_id AS id, person_id, drug_concept_id AS concept, drug_exposure_start_date::text AS day,"
               " drug_source_value AS source, NULL::text AS unit, NULL::bigint AS unit_concept, NULL::float AS value",
        "props": {"concept": "drugConceptId", "day": "drugExposureStartDate", "source": "drugSourceValue"},
    },
    "visit_occurrence": {
        "label": "OMOPVisitOccurrence", "key": "visitOccurrenceId", "edge": "HAS_VISIT_OCCURRENCE",
        "l3": None, "l3Date": None,
        "sql": "visit_occurrence_id AS id, person_id, visit_concept_id AS concept, visit_start_date::text AS day,"
               " visit_start_datetime::text AS source, NULL::text AS unit, NULL::bigint AS unit_concept, NULL::float AS value",
        "props": {"concept": "visitConceptId", "day": "visitStartDate"},
    },
}
# Eos writes them; the hub's L4 has no label for them.
NOT_LOADED = ["observation", "specimen", "device_exposure", "death"]


# ── pure helpers (unit-tested) ─────────────────────────────────────────────


def cdm_id(reference: str) -> int:
    """ADR-098: the first 13 hex digits (52 bits) of the MD5 of the reference."""
    return int(hashlib.md5(reference.encode()).hexdigest()[:13], 16)  # noqa: S324 (a key, not a secret)


def day_of(value) -> str:
    return str(value or "")[:10]


def keyed(table: str, rows: list[dict], ehr_of: dict[int, str]) -> list[dict]:
    """Each row with its ehrId and its ADR-098 key, stable across Eos runs:
    rows that are otherwise the same are numbered in Eos's order."""
    seen: Counter = Counter()
    out = []
    for r in sorted(rows, key=lambda r: r["id"]):
        ehr = ehr_of[r["person_id"]]
        base = f"openEHR/{table}/{ehr}/{r.get('source') or ''}/{day_of(r.get('day'))}"
        seen[base] += 1
        out.append({**r, "ehrId": ehr, "cdmId": cdm_id(f"{base}/{seen[base]}")})
    return out


def loss(row: dict, l3_day: str | None) -> list[str]:
    """What path 2's row lost against path 1's node."""
    lost = []
    if not row.get("concept"):
        lost.append("concept")
    if row.get("unit") and not row.get("unit_concept"):
        lost.append("unit")
    if l3_day is not None and day_of(row.get("day")) != day_of(l3_day):
        lost.append("date")
    return lost


def pair(rows: list[dict], nodes: list[dict]) -> tuple[list[dict], list[dict], list[dict]]:
    """Each path 2 row with at most one path 1 node of the same EHR and code,
    the same day first. Returns (pairs, rows without a node, nodes without a row)."""
    free: dict[tuple, list[dict]] = defaultdict(list)
    for n in sorted(nodes, key=lambda n: (str(n.get("day")), n["id"])):
        free[(n["ehrId"], n["code"])].append(n)
    pairs, lonely = [], []
    # Same day first, then any node left for that code.
    for same_day in (True, False):
        for r in rows:
            if r.get("_paired"):
                continue
            candidates = free.get((r["ehrId"], r.get("source")), [])
            hit = next((n for n in candidates if not same_day or day_of(n.get("day")) == day_of(r.get("day"))), None)
            if hit:
                candidates.remove(hit)
                r["_paired"] = True
                pairs.append({"row": r, "node": hit, "lossOfDetail": loss(r, hit.get("day"))})
    lonely = [r for r in rows if not r.pop("_paired", False)]
    left = [n for ns in free.values() for n in ns]
    return pairs, lonely, left


def stamped_days(rows: list[list], within: dt.timedelta = dt.timedelta(minutes=1)) -> dict[str, set[str]]:
    """{ehr id: days} of the compositions whose start time is the moment they
    were stored: openFHIR writes the time of its conversion where it maps no
    date, and Eos dates the visit with it. `rows` are (ehr id, start time,
    time committed)."""
    out: dict[str, set[str]] = defaultdict(set)
    for ehr, start, committed in rows:
        started, stored = roundtrip.parse_time(start or ""), roundtrip.parse_time(committed or "")
        if started and stored and abs(stored - started) <= within:
            out[ehr].add(day_of(start))
    return dict(out)


def verdicts(report: dict) -> list[dict]:
    loaded = report["loaded"]
    l4 = report["graph"]["path2"]
    checks = [
        ("Every Eos row of a table L4 has is in L4",
         all(l4.get(t, 0) == loaded[t] for t in loaded),
         ", ".join(f"{t} {l4.get(t, 0)} of {loaded[t]}" for t in loaded if loaded[t])),
        ("One OMOP person per patient", report["graph"]["patientsWithTwoPersons"] == 0,
         f"{report['graph']['persons']} persons, {report['graph']['patientsWithTwoPersons']} patients with two"),
        ("Path 1's L4 is the same with path 2 loaded and the transform run again",
         report["graph"]["path1Before"] == report["graph"]["path1After"] == report["graph"]["path1Rerun"],
         f"{sum(report['graph']['path1Before'].values())} rows before, "
         f"{sum(report['graph']['path1After'].values())} after, {sum(report['graph']['path1Rerun'].values())} after a rerun"),
        ("A second load gives the same keys", report["sameKeys"], "keys compared"),
        ("The opted-out patient has no path 2 row",
         report["graph"]["optedOutExpected"] == 0 and report["graph"]["optedOutRows"] == 0
         and eos.OPTED_OUT_REASON in report.get("leftOut", []),
         f"{report['graph']['optedOutExpected']} rows; Eos was not sent "
         f"{report.get('leftOut', []).count(eos.OPTED_OUT_REASON)} EHR"),
        ("The app account has no OMOP person and no row",
         report["graph"]["appAccountRows"] == 0 and eos.APP_ACCOUNT_REASON in report.get("leftOut", []),
         f"{report['graph']['appAccountRows']} persons and rows; Eos was not sent "
         f"{report.get('leftOut', []).count(eos.APP_ACCOUNT_REASON)} EHR"),
        ("Every path 2 row is linked from path 1 or counted as without a counterpart",
         sum(m["linked"] + m["withoutPath1"] for m in report["matching"].values())
         == sum(v for t, v in loaded.items() if TABLES[t]["l3"]),
         ", ".join(f"{t} {m['linked']} linked, {m['withoutPath1']} without" for t, m in report["matching"].items())),
    ]
    return [{"check": name, "passed": bool(ok), "observed": obs} for name, ok, obs in checks]


def markdown(report: dict) -> str:
    lines = [
        "# openEHR path 2 in L4, next to path 1",
        "",
        "Written by `scripts/openehr/path2.py check` (#1386 A3 path 2, ADR-119) on a throwaway",
        "Neo4j: path 1 (openFHIR, the L3 loader, the transform), then Eos with the vocabulary",
        f"subset, then this loader. `{report['optedOutPatient']}` opted out, `{report['appAccountPatient']}` is an app account.",
        "",
        "| Check | Result | Observed |",
        "| ----- | ------ | -------- |",
    ]
    for v in report["verdicts"]:
        lines.append(f"| {v['check']} | {'pass' if v['passed'] else 'FAIL'} | {v['observed']} |")
    lines += [
        "",
        "## Row against row",
        "",
        "| Table | Path 2 rows | Linked to path 1 | Path 2 only | Path 1 only | Lost on the link |",
        "| ----- | ----------- | ---------------- | ----------- | ----------- | ---------------- |",
    ]
    for t, m in report["matching"].items():
        lost = ", ".join(f"{k} {v}" for k, v in sorted(m["lossOfDetail"].items())) or "nothing"
        lines.append(f"| `{t}` | {report['loaded'][t]} | {m['linked']} | {m['withoutPath1']} | {m['path1Only']} | {lost} |")
    dated = report["graph"].get("datedAtConversion", {})
    if any(dated.values()):
        lines += ["", "Dated with the time openFHIR converted the document, not a clinical date: "
                  + ", ".join(f"`{t}` {n} of {report['loaded'][t]}" for t, n in dated.items() if n)]
    lines += ["", "Not loaded (no L4 label in the hub): "
              + (", ".join(f"`{t}` {n}" for t, n in report["notLoaded"].items() if n) or "nothing")]
    return "\n".join(lines) + "\n"


# ── the run ───────────────────────────────────────────────────────────────


def omop_rows(container: str = vocabulary.OMOP_DB) -> tuple[dict[int, str], dict[str, list[dict]], dict[str, int]]:
    ehr = json.loads(vocabulary.psql(
        "SELECT coalesce(json_agg(json_build_object('p', person_id, 'e', ehr_id)), '[]') FROM ehr_to_person;",
        container) or "[]")
    ehr_of = {int(r["p"]): r["e"] for r in ehr}
    rows = {}
    for table, spec in TABLES.items():
        out = vocabulary.psql(f"SELECT coalesce(json_agg(t), '[]') FROM (SELECT {spec['sql']} FROM {table}) t;", container)
        rows[table] = json.loads(out or "[]")
    skipped = {t: int(vocabulary.psql(f"SELECT count(*) FROM {t};", container).strip() or 0) for t in NOT_LOADED}
    return ehr_of, rows, skipped


PERSON_CYPHER = """
MATCH (p:Patient {id: $subject})
WHERE NOT (p)-[:MAPPED_TO]->(:OMOPPerson)
MERGE (op:OMOPPerson {personId: $personId})
  ON CREATE SET op.name = 'OMOP person ' + $personId,
                op.genderConceptId = CASE p.gender WHEN 'male' THEN 8507 WHEN 'female' THEN 8532 ELSE 0 END,
                op.yearOfBirth = toInteger(left(toString(p.birthDate), 4)),
                op.ethnicity = 'Unknown', op.raceConceptId = 0
MERGE (p)-[:MAPPED_TO]->(op)
FOREACH (_ IN CASE WHEN p:OptedOut THEN [1] ELSE [] END | SET op:OptedOut)
"""


def load(uri: str, container: str = vocabulary.OMOP_DB) -> dict:
    subject_of = {c["ehrId"]: c["subject"] for c in path1.compositions()}
    ehr_of, rows, skipped = omop_rows(container)
    keyed_rows = {t: keyed(t, rs, ehr_of) for t, rs in rows.items()}
    matching = {}
    driver = path1.connect(uri)
    try:
        with driver.session() as s:
            s.run("MATCH (x) WHERE x.omopPath = $path DETACH DELETE x", path=PATH).consume()
            persons = {}
            for ehr, subject in sorted({(e, subject_of[e]) for e in ehr_of.values() if e in subject_of}):
                s.run(PERSON_CYPHER, subject=subject, personId=cdm_id(f"Patient/{subject}")).consume()
                rec = s.run("MATCH (p:Patient {id: $subject})-[:MAPPED_TO]->(op:OMOPPerson) "
                            "RETURN op.personId AS id, p:OptedOut AS out", subject=subject).single()
                persons[ehr] = (rec["id"], rec["out"])
            for table, spec in TABLES.items():
                for r in keyed_rows[table]:
                    person, out = persons[r["ehrId"]]
                    props = {name: r.get(col) for col, name in spec["props"].items()}
                    props.update(omopPath=PATH, sourceSystem="openEHR", ehrId=r["ehrId"], personId=person,
                                 name=f"{spec['label']} {r['cdmId']}")
                    s.run(
                        f"MATCH (op:OMOPPerson {{personId: $person}}) "
                        f"MERGE (x:{spec['label']} {{{spec['key']}: $key}}) SET x += $props "
                        f"MERGE (op)-[:{spec['edge']}]->(x) "
                        "FOREACH (_ IN CASE WHEN $out THEN [1] ELSE [] END | SET x:OptedOut)",
                        person=person, key=r["cdmId"], props=props, out=bool(out),
                    ).consume()
                if not spec["l3"]:
                    continue
                nodes = [dict(rec) for rec in s.run(
                    f"MATCH (n:{spec['l3']}) WHERE n.sourceSystem = 'openEHR' "
                    f"RETURN n.id AS id, n.ehrId AS ehrId, n.code AS code, toString(n.{spec['l3Date']}) AS day")]
                pairs, lonely, left = pair(keyed_rows[table], nodes)
                for p in pairs:
                    s.run(
                        f"MATCH (n:{spec['l3']} {{id: $node}}) MATCH (x:{spec['label']} {{{spec['key']}: $key}}) "
                        "MERGE (n)-[m:MAPPED_TO {path: $path}]->(x) SET m.lossOfDetail = $loss",
                        node=p["node"]["id"], key=p["row"]["cdmId"], path=PATH, loss=p["lossOfDetail"],
                    ).consume()
                matching[table] = {
                    "linked": len(pairs), "withoutPath1": len(lonely), "path1Only": len(left),
                    "lossOfDetail": dict(Counter(x for p in pairs for x in p["lossOfDetail"])),
                }
    finally:
        driver.close()
    return {
        "loaded": {t: len(rs) for t, rs in rows.items()},
        "notLoaded": skipped,
        "matching": matching,
        "keys": sorted(r["cdmId"] for rs in keyed_rows.values() for r in rs),
    }


def graph_counts(uri: str) -> dict:
    driver = path1.connect(uri)
    try:
        with driver.session() as s:
            def one(q, **kw):
                return s.run(q, **kw).single()[0]

            path1_rows = {spec["label"]: one(f"MATCH (x:{spec['label']}) WHERE x.omopPath IS NULL RETURN count(x)")
                          for spec in TABLES.values()}
            path2_rows = {t: one(f"MATCH (x:{spec['label']}) WHERE x.omopPath = $p RETURN count(x)", p=PATH)
                          for t, spec in TABLES.items()}
            return {
                "path1": path1_rows,
                "path2": path2_rows,
                "persons": one("MATCH (op:OMOPPerson) RETURN count(op)"),
                "patientsWithTwoPersons": one(
                    "MATCH (p:Patient)-[:MAPPED_TO]->(op:OMOPPerson) WITH p, count(op) AS n WHERE n > 1 RETURN count(p)"),
                "optedOutRows": one("MATCH (x) WHERE x.omopPath = $p AND x:OptedOut RETURN count(x)", p=PATH),
                "optedOutExpected": one(
                    "MATCH (p:Patient:OptedOut)-[:MAPPED_TO]->(:OMOPPerson)-->(x) WHERE x.omopPath = $p RETURN count(x)",
                    p=PATH),
                "appAccountRows": one(
                    "MATCH (p:Patient)-[:MAPPED_TO]->(op:OMOPPerson) WHERE p.sandbox = true OR p.appAccount IS NOT NULL"
                    " OPTIONAL MATCH (op)-->(x) RETURN count(DISTINCT op) + count(x)"),
            }
    finally:
        driver.close()


def composition_times() -> list[list]:
    status, raw, _ = roundtrip.http("POST", f"{roundtrip.EHRBASE}/query/aql", body={"q": TIMES_AQL},
                                    auth=True, headers={"Accept": "application/json"})
    if status != 200:
        raise SystemExit(f"AQL: HTTP {status} {raw[:300]!r}")
    return json.loads(raw).get("rows", [])


def dated_at_conversion(uri: str, days: dict[str, set[str]]) -> dict:
    """Path 2 rows that carry the day openFHIR converted the document, not a
    clinical date."""
    pairs = [[ehr, day] for ehr, of in days.items() for day in sorted(of)]
    driver = path1.connect(uri)
    try:
        with driver.session() as s:
            out = {}
            for table, spec in TABLES.items():
                prop = spec["props"]["day"]
                out[table] = s.run(f"MATCH (x:{spec['label']}) WHERE x.omopPath = $p "
                                   f"AND [x.ehrId, left(x.{prop}, 10)] IN $pairs "
                                   "RETURN count(x)", p=PATH, pairs=pairs).single()[0]
            return out
    finally:
        driver.close()


def check(container: str) -> dict:
    path1.guard(container)
    port = subprocess.run(["docker", "port", container, "7687"], capture_output=True, text=True, check=True)
    uri = f"bolt://{port.stdout.split()[0]}"
    path1.fresh_graph(container)
    path1.patients_only(uri, OPTED_OUT)
    path1.mark_app_account(uri)
    path1.load(uri, "neo4j", "unused")
    path1.transform(container)
    before = graph_counts(uri)["path1"]

    vocabulary.load(vocabulary.read_manifest())
    exported = eos.export(uri)
    first = load(uri)
    after = graph_counts(uri)
    path1.transform(container)
    rerun = graph_counts(uri)
    second = load(uri)
    graph = graph_counts(uri)
    graph.update(path1Before=before, path1After=after["path1"], path1Rerun=rerun["path1"])
    graph["datedAtConversion"] = dated_at_conversion(uri, stamped_days(composition_times()))
    report = {
        "optedOutPatient": OPTED_OUT,
        "appAccountPatient": path1.APP_ACCOUNT,
        "leftOut": sorted(exported["leftOut"].values()),
        "loaded": {t: n for t, n in second["loaded"].items()},
        "notLoaded": second["notLoaded"],
        "matching": second["matching"],
        "sameKeys": first["keys"] == second["keys"],
        "graph": graph,
    }
    report["verdicts"] = verdicts(report)
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    one = sub.add_parser("check", help="path 1, Eos and path 2 on a throwaway Neo4j")
    one.add_argument("--container", default="openehr-path1-neo4j")
    args = parser.parse_args()
    report = check(args.container)
    REPORT.mkdir(parents=True, exist_ok=True)
    (REPORT / "path2.json").write_text(json.dumps(report, indent=2) + "\n")
    (REPORT / "path2.md").write_text(markdown(report))
    print(markdown(report))
    return 0 if all(v["passed"] for v in report["verdicts"]) else 1


if __name__ == "__main__":
    sys.exit(main())
