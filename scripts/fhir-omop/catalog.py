# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""What a researcher needs to know about an OMOP extract the IG mapper made (#1432, step 8).

profile() reads one transform.py run (the CDM CSVs and run.json) and the FHIR
it was made from, and answers the questions a researcher asks before
requesting access: how many people and records, which tables and which of
their columns are filled, which period, which code systems and codes, and
how the extract was produced and how far it can be trusted. The catalogue
entry is built from that profile, never written by hand.

Standard library only.
"""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import cdm  # noqa: E402
import transform  # noqa: E402

# Coding system URIs to the names HealthDCAT-AP's coding-system list uses.
CODING_SYSTEMS = {
    "http://loinc.org": "LOINC",
    "http://snomed.info/sct": "SNOMED CT",
    "http://www.nlm.nih.gov/research/umls/rxnorm": "RxNorm",
    "http://hl7.org/fhir/sid/icd-10": "ICD-10",
    "http://www.whocc.no/atc": "ATC",
    "http://unitsofmeasure.org": "UCUM",
}

# The date column of each event table, for the period the extract covers.
DATE_COLUMNS = {
    "visit_occurrence": "visit_start_date",
    "condition_occurrence": "condition_start_date",
    "measurement": "measurement_date",
    "procedure_occurrence": "procedure_date",
    "drug_exposure": "drug_exposure_start_date",
    "observation": "observation_date",
}

TOP_CODES = 10


def _codings(resource: dict[str, Any]) -> list[dict[str, Any]]:
    code = resource.get("code") or {}
    out = [c for c in code.get("coding", []) if isinstance(c, dict)]
    value = resource.get("valueCodeableConcept") or {}
    out += [c for c in value.get("coding", []) if isinstance(c, dict)]
    return out


def profile(run_dir: Path, bundles: list[Path]) -> dict[str, Any]:
    """The facts about one mapper run that its catalogue entry states."""
    tables = cdm.read_tables(run_dir)
    run = json.loads((run_dir / "run.json").read_text(encoding="utf-8"))

    # Which FHIR resource each row came from: its key is the ADR-098 key of
    # the resource's reference, so the codes are read from the source and
    # not from the IG's output, whose code columns hold displays (ig.json,
    # concept-columns-carry-source).
    by_key: dict[str, dict[str, Any]] = {}
    for path in bundles:
        for r in transform.resources_of(json.loads(path.read_text(encoding="utf-8"))):
            if r.get("resourceType") and r.get("id"):
                by_key[str(cdm.cdm_id(f"{r['resourceType']}/{r['id']}"))] = r

    persons: set[str] = set()
    systems: Counter[str] = Counter()
    codes: Counter[tuple[str, str, str]] = Counter()
    per_table: dict[str, Any] = {}
    first, last = "", ""
    for table, rows in sorted(tables.items()):
        key = cdm.TABLES.get(table, {}).get("key", "")
        filled = sorted({c for r in rows for c, v in r.items() if v and not (c.endswith("_concept_id") and v == "0")})
        with_person = [r for r in rows if r.get("person_id")]
        persons.update(r["person_id"] for r in with_person)
        dates = [r[DATE_COLUMNS[table]] for r in rows if r.get(DATE_COLUMNS.get(table, ""), "")]
        if dates:
            first = min([d for d in (first, min(dates)) if d])
            last = max(last, max(dates))
        per_table[table] = {
            "rows": len(rows),
            "rowsWithoutPerson": len(rows) - len(with_person),
            "columns": filled,
        }
        for r in rows:
            src = by_key.get(r.get(key, ""))
            if src is None:
                continue
            for c in _codings(src):
                system = CODING_SYSTEMS.get(c.get("system", ""), c.get("system", ""))
                if system and c.get("code"):
                    systems[system] += 1
                    codes[(system, c["code"], c.get("display", ""))] += 1

    return {
        "package": run.get("package"),
        "adapted": run.get("adapted", []),
        "resources": run.get("resources"),
        "persons": len(persons),
        "records": sum(t["rows"] for t in per_table.values()),
        "tables": per_table,
        "period": {"start": first, "end": last} if first else None,
        "codingSystems": sorted(systems),
        "topCodes": [
            {"system": s, "code": c, "display": d, "rows": n}
            for (s, c, d), n in codes.most_common(TOP_CODES)
        ],
        "maps": {
            name: {k: m[k] for k in ("sent", "rows", "empty", "errors")}
            for name, m in run.get("maps", {}).items()
        },
        "unmapped": {t: u["count"] for t, u in run.get("unmapped", {}).items()},
    }


# ── The catalogue entry ─────────────────────────────────────────────────────

# Who the generated datasets belong to: the source dataset's holder publishes
# the extract made from it, and the access body that governs the source
# governs the extract (fictional organisations only).
SOURCES = {
    "synthea-fhir-r4-mvd": {
        "title": "the hub's Synthea FHIR R4 sample",
        "population": "Synthetic patients generated with Synthea for the hub",
        "spatial": ["US-MA"],
        "publisher": "did:web:alpha-klinik.de:participant",
        "hdab": "did:web:medreg.de:hdab",
        "bundles": "scripts/eehrxf/samples/synthea-sample.json",
    },
}

CDM = "https://ohdsi.github.io/CommonDataModel/cdm54.html"
ENGINE = "Matchbox 4.1.21"
IG_HOME = json.loads((Path(__file__).resolve().parent / "ig.json").read_text(encoding="utf-8"))["package"]["home"]

# What a researcher reads about a column, for the columns the maps fill.
COLUMN_TEXT = {
    "person_id": "Person, the ADR-098 key of the FHIR Patient",
    "year_of_birth": "Year of birth",
    "month_of_birth": "Month of birth",
    "day_of_birth": "Day of birth",
    "birth_datetime": "Date of birth",
    "gender_source_value": "Gender as recorded in FHIR",
    "visit_occurrence_id": "Visit, the key of the FHIR Encounter",
    "visit_start_date": "Start of the visit",
    "visit_end_date": "End of the visit",
    "visit_source_value": "Encounter type as recorded",
    "condition_start_date": "Onset of the condition",
    "condition_end_date": "End of the condition",
    "condition_source_value": "The condition as the source names it (the IG writes its display)",
    "condition_status_source_value": "Clinical status as recorded",
    "measurement_date": "When the value was measured",
    "measurement_source_value": "What was measured, as recorded (LOINC code, or a display for vital signs)",
    "value_as_number": "The measured value",
    "value_as_concept_id": "A coded result; holds the source code (for example SNOMED CT), not an OMOP concept",
    "unit_source_value": "The unit as recorded",
    "procedure_date": "When the procedure was done",
    "procedure_source_value": "The procedure code as recorded (SNOMED CT)",
    "drug_exposure_start_date": "Start of the drug exposure",
}


def _datatype(column: str) -> str:
    """The column's CSVW datatype; an OMOP key is 64-bit, `long` (ADR-112)."""
    if column in cdm.KEY_COLUMNS:
        return "long"
    if column.endswith("_datetime"):
        return "dateTime"
    if column.endswith("_date"):
        return "date"
    if column.startswith("value_as_number"):
        return "decimal"
    if column.endswith("_id") or column.endswith("_of_birth"):
        return "integer"
    return "string"


def _title(name: str) -> str:
    return name.replace("_", " ").capitalize()


def entry(prof: dict[str, Any], source: str, compare: dict[str, Any] | None = None) -> dict[str, Any]:
    """The catalogue entry for one profile, as plain data (the seed and the tests read it)."""
    src = SOURCES[source]
    tables = prof["tables"]
    names = sorted(tables)
    pkg = prof["package"] or ""
    ig_version = pkg.split("#", 1)[-1] if "#" in pkg else pkg
    agreement = {t: v["agreement"] for t, v in (compare or {}).get("tables", {}).items() if "agreement" in v}

    notes: list[str] = []
    if prof["unmapped"]:
        missing = ", ".join(f"{t} ({n})" for t, n in sorted(prof["unmapped"].items()))
        notes.append(f"Not in the extract: {missing}; the IG has no map for them.")
    empty = [m for m, s in sorted(prof["maps"].items()) if s["sent"] and not s["rows"]]
    if empty:
        notes.append("Maps that gave no rows: " + ", ".join(empty) + ".")
    orphan = {t: v["rowsWithoutPerson"] for t, v in tables.items() if v["rowsWithoutPerson"]}
    for t, n in sorted(orphan.items()):
        notes.append(f"{n} of {tables[t]['rows']} {t} rows have no person.")
    notes.append(
        "Concept columns hold source codes or displays, not OMOP standard concepts: map them with the "
        "OHDSI vocabularies before analysis."
    )
    if prof["adapted"]:
        notes.append(
            "Made from a labelled copy of the FHIR ("
            + ", ".join(prof["adapted"])
            + "): as received, the IG's maps reject UUID keys and dateTime onsets."
        )

    description = (
        f"OMOP CDM 5.4 tables made from {src['title']} by the maps of the HL7 FHIR to OMOP IG "
        f"{ig_version} ({ENGINE}). {prof['persons']} people, {prof['records']} records in "
        f"{len(names)} tables ({', '.join(names)})"
        + (f", {prof['period']['start'][:4]} to {prof['period']['end'][:4]}" if prof["period"] else "")
        + ". "
        + " ".join(notes)
    )
    quality = [
        {
            "table": t,
            "rows": tables[t]["rows"],
            "rowsWithoutPerson": tables[t]["rowsWithoutPerson"],
            "agreementWithHub": agreement.get(t),
        }
        for t in names
    ]
    return {
        "datasetId": f"dataset:omop-ig:{source}",
        "title": f"OMOP CDM 5.4 extract of {src['title']}, mapped with the HL7 FHIR to OMOP IG",
        "description": description,
        "population": src["population"],
        "spatial": src["spatial"],
        "publisher": src["publisher"],
        "hdab": src["hdab"],
        "source": f"dataset:{source}",
        "records": prof["records"],
        "persons": prof["persons"],
        "period": prof["period"],
        "codingSystems": [s.replace(" ", "-") for s in prof["codingSystems"]],
        "codeValues": [f"{c['system'].replace(' ', '-')}:{c['code']}" for c in prof["topCodes"]],
        "provenance": (
            f"Transformed from FHIR R4 with the StructureMaps of {pkg} in {ENGINE}"
            + (f", from a copy adapted for the maps ({', '.join(prof['adapted'])})" if prof["adapted"] else "")
            + f"; {prof['resources']} source resources. Synthetic data; it describes no real person."
        ),
        "generatedBy": {
            "software": ENGINE,
            "standard": pkg,
            "standardUrl": IG_HOME,
            "maps": sorted(m for m, s in prof["maps"].items() if s["rows"]),
            "adapted": prof["adapted"],
        },
        "quality": quality,
        "notes": notes,
        "tables": [
            {
                "name": t,
                "rows": tables[t]["rows"],
                "columns": [
                    {
                        "name": c,
                        "title": _title(c),
                        "description": COLUMN_TEXT.get(c, _title(c)),
                        "datatype": _datatype(c),
                    }
                    for c in tables[t]["columns"]
                ],
            }
            for t in names
        ],
    }


def _q(value: Any) -> str:
    """A Cypher literal."""
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return repr(value)
    if isinstance(value, list):
        return "[" + ", ".join(_q(v) for v in value) + "]"
    if isinstance(value, dict):
        return "{" + ", ".join(f"{k}: {_q(v)}" for k, v in value.items()) + "}"
    return "'" + str(value).replace("\\", "\\\\").replace("'", "\\'") + "'"


def cypher(entries: list[dict[str, Any]]) -> str:
    """The seed: idempotent MERGE of each entry, before register-healthdcat-ap-r9.cypher."""
    out = [
        "// Generated by scripts/fhir-omop/catalog.py from the IG mapper's run (#1432, step 8).",
        "// Do not edit by hand: change the generator or the run and regenerate.",
        "// OMOP CDM extracts made by the HL7 FHIR to OMOP IG's maps, described for a",
        "// researcher in HealthDCAT-AP Release 9 (ADR-063). Runs before",
        "// register-healthdcat-ap-r9.cypher, which adds what every dataset carries",
        "// (access rights, contact point, the access URL of each distribution).",
        "",
    ]
    for e in entries:
        props = {
            "title": e["title"],
            "description": e["description"],
            "license": "CC-BY-SA-4.0",
            "conformsTo": CDM,
            "theme": "Clinical Research",
            "hdcatapDatasetType": "AnalyticsData",
            "hdcatapLegalBasisForAccess": "EHDS Article 53 Secondary Use",
            "hdcatapHasStructuredData": True,
            "hdcatapNumberOfRecords": e["records"],
            "hdcatapNumberOfUniqueIndividuals": e["persons"],
            "hdcatapPopulationCoverage": e["population"],
            "hdcatapCodingSystems": e["codingSystems"],
            "hdcatapCodeValues": e["codeValues"],
            "hdcatapProvenance": e["provenance"],
            "dctTemporalStart": e["period"]["start"] if e["period"] else None,
            "dctTemporalEnd": e["period"]["end"] if e["period"] else None,
            "dctSpatial": e["spatial"],
            "provSourceDatasets": [e["source"]],
            "provSoftware": e["generatedBy"]["software"],
            "provStandard": e["generatedBy"]["standard"],
            "provStandardUrl": e["generatedBy"]["standardUrl"],
            "provMaps": e["generatedBy"]["maps"],
            "provAdapted": e["generatedBy"]["adapted"],
            "omopIgQuality": json.dumps(e["quality"], separators=(",", ":")),
        }
        sets = ",\n    ".join(f"d.{k} = {_q(v)}" for k, v in props.items())
        did = _q(e["datasetId"])
        out += [
            f"// ── {e['datasetId']} ──",
            f"MERGE (d:HealthDataset {{datasetId: {did}}})",
            f"  ON CREATE SET {sets.replace(chr(10) + '    ', chr(10) + '                ')}",
            f"  ON MATCH SET {sets.replace(chr(10) + '    ', chr(10) + '               ')};",
            "",
            f"MATCH (d:HealthDataset {{datasetId: {did}}})",
            f"MATCH (pub:Participant {{participantId: {_q(e['publisher'])}}})",
            f"MATCH (hdab:Participant {{participantId: {_q(e['hdab'])}}})",
            "MERGE (d)-[:PUBLISHED_BY]->(pub)",
            "MERGE (hdab)-[:GOVERNS]->(d);",
            "",
            f"MATCH (d:HealthDataset {{datasetId: {did}}}), (cat:Catalog)",
            "MERGE (cat)-[:LISTS]->(d);",
            "",
            "// One distribution per CDM table, reached under a data permit.",
            f"MATCH (d:HealthDataset {{datasetId: {did}}})",
            "UNWIND " + _q([{"name": t["name"], "rows": t["rows"]} for t in e["tables"]]) + " AS t",
            f"MERGE (x:Distribution {{distributionId: 'dist:' + d.datasetId + ':' + t.name}})",
            "  ON CREATE SET x.title = t.name + ' (' + toString(t.rows) + ' rows, CSV)', x.format = 'CSV', x.mediaType = 'text/csv'",
            "  ON MATCH SET x.title = t.name + ' (' + toString(t.rows) + ' rows, CSV)', x.format = 'CSV', x.mediaType = 'text/csv'",
            "MERGE (d)-[:HAS_DISTRIBUTION]->(x);",
            "",
            "// The variables: only the columns the maps filled.",
            f"MATCH (d:HealthDataset {{datasetId: {did}}})",
            f"MERGE (tg:VariablesTableGroup {{groupId: 'vars:' + d.datasetId}})",
            "  ON CREATE SET tg.title = 'OMOP CDM 5.4 tables of the extract, the columns the maps filled'",
            "  ON MATCH SET tg.title = 'OMOP CDM 5.4 tables of the extract, the columns the maps filled'",
            "MERGE (d)-[:HAS_VARIABLES]->(tg)",
            "WITH tg",
            "UNWIND " + _q([{"name": t["name"], "columns": t["columns"]} for t in e["tables"]]) + " AS t",
            "MERGE (tb:VariablesTable {tableId: tg.groupId + ':' + t.name})",
            "  ON CREATE SET tb.name = t.name, tb.title = t.name",
            "  ON MATCH SET tb.name = t.name, tb.title = t.name",
            "MERGE (tg)-[:HAS_TABLE]->(tb)",
            "WITH tb, t",
            "UNWIND t.columns AS c",
            "MERGE (col:VariablesColumn {columnId: tb.tableId + ':' + c.name})",
            "  ON CREATE SET col.name = c.name, col.title = c.title, col.description = c.description, col.datatype = c.datatype",
            "  ON MATCH SET col.name = c.name, col.title = c.title, col.description = c.description, col.datatype = c.datatype",
            "MERGE (tb)-[:HAS_COLUMN]->(col);",
            "",
        ]
    return "\n".join(out)


def main(argv: list[str] | None = None) -> int:
    import argparse

    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("profile", help="profile one transform.py run")
    p.add_argument("--run", type=Path, required=True)
    p.add_argument("--fhir", type=Path, nargs="+", required=True)
    p.add_argument("--out", type=Path, required=True)
    s = sub.add_parser("seed", help="write the Cypher seed from profiles")
    s.add_argument("--source", action="append", required=True, help="source=profile.json[,compare.json]")
    s.add_argument("--out", type=Path, required=True)
    a = ap.parse_args(argv)
    if a.cmd == "profile":
        a.out.write_text(json.dumps(profile(a.run, a.fhir), indent=2) + "\n", encoding="utf-8")
        print(f"profile: {a.out}")
        return 0
    entries = []
    for spec in a.source:
        name, files = spec.split("=", 1)
        prof_file, _, cmp_file = files.partition(",")
        prof = json.loads(Path(prof_file).read_text(encoding="utf-8"))
        cmp = json.loads(Path(cmp_file).read_text(encoding="utf-8")) if cmp_file else None
        entries.append(entry(prof, name, cmp))
    a.out.write_text(cypher(entries), encoding="utf-8")
    print(f"seed: {a.out} ({len(entries)} datasets)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
