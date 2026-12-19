# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""OMOP CDM v5.4 rows as both FHIR to OMOP paths produce them (#1432).

The hub's path is neo4j/fhir-to-omop-transform.cypher; the other is the HL7
FHIR to OMOP IG's StructureMaps run by Matchbox. To compare them row by row
both have to land in the same shape, and this module is that shape:

- cdm_id(): the ADR-098 key, 52 bits of the MD5 of the FHIR reference, the
  same integer the Cypher (apoc.util.md5) and scripts/generate-graph-seed.py
  derive. Both sides are keyed by it, so a row is matched by the FHIR record
  it came from and never by a key one side invented.
- TABLES: per CDM table, its key column and the columns compared.
- normalise_ig_output(): what a map returned, turned into keyed CDM rows plus
  notes on what had to change (see "findings" in ig.json).
- read_tables() / write_tables(): one CSV per table, CDM column names.

Standard library only.
"""

from __future__ import annotations

import csv
import hashlib
from pathlib import Path
from typing import Any, Iterable

Row = dict[str, str]
Tables = dict[str, list[Row]]


def cdm_id(reference: str) -> int:
    """ADR-098: an OMOP row's CDM key, 52 bits of the MD5 of its FHIR reference."""
    return int(hashlib.md5(reference.encode()).hexdigest()[:13], 16)


def int32_surrogate(reference: str) -> int:
    """A 31-bit stand-in for cdm_id, for the IG's maps only.

    The maps cast keys with FHIR's integer, which is 32-bit signed, as the CDM
    v5.4 DDL's INTEGER is; an ADR-098 key (52 bits) fails that cast. The top
    31 bits of the key keep it deterministic; the harness maps it back.
    """
    return cdm_id(reference) >> 21


# Per table: the key column and the columns both paths are compared on.
# Dates are compared as YYYY-MM-DD; concept ids only where both sides have an
# integer (the Cypher writes 0 until ADR-103 adds standard concepts).
TABLES: dict[str, dict[str, Any]] = {
    "person": {
        "key": "person_id",
        "compare": ["gender_concept_id", "year_of_birth"],
    },
    "visit_occurrence": {
        "key": "visit_occurrence_id",
        "compare": ["person_id", "visit_start_date", "visit_concept_id"],
    },
    "condition_occurrence": {
        "key": "condition_occurrence_id",
        "compare": [
            "person_id",
            "condition_start_date",
            "condition_source_value",
            "condition_concept_id",
        ],
    },
    "measurement": {
        "key": "measurement_id",
        "compare": [
            "person_id",
            "measurement_date",
            "measurement_source_value",
            "measurement_concept_id",
            "value_as_number",
            "unit_source_value",
        ],
    },
    "drug_exposure": {
        "key": "drug_exposure_id",
        "compare": [
            "person_id",
            "drug_exposure_start_date",
            "drug_source_value",
            "drug_concept_id",
        ],
    },
    "procedure_occurrence": {
        "key": "procedure_occurrence_id",
        "compare": [
            "person_id",
            "procedure_date",
            "procedure_source_value",
            "procedure_concept_id",
        ],
    },
    "observation": {
        "key": "observation_id",
        "compare": [
            "person_id",
            "observation_date",
            "observation_source_value",
            "observation_concept_id",
        ],
    },
}

# RecordSet fields (the IG's logical model) and the table each holds.
RECORDSET_FIELDS = {
    "measurement": "measurement",
    "condition": "condition_occurrence",
    "allergy": "observation",
    "drugExposure": "drug_exposure",
    "procedure": "procedure_occurrence",
    "visitOccurrence": "visit_occurrence",
}

# Where a concept column's text goes when it is not a concept id.
SOURCE_VALUE_OF = {"unit_concept_id": "unit_source_value"}


def _is_int(value: Any) -> bool:
    if isinstance(value, bool):
        return False
    if isinstance(value, int):
        return True
    return isinstance(value, str) and value.strip().lstrip("-").isdigit()


def _source_column(concept_column: str) -> str:
    if concept_column in SOURCE_VALUE_OF:
        return SOURCE_VALUE_OF[concept_column]
    return concept_column[: -len("_concept_id")] + "_source_value"


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def _flat(obj: dict[str, Any]) -> dict[str, Any]:
    """A logical-model instance as columns: no resourceType, primitives only."""
    return {
        k: v
        for k, v in obj.items()
        if k != "resourceType" and not k.startswith("_") and not isinstance(v, (dict, list))
    }


def _ref_target(value: Any, rtype: str, key_map: dict[str, int] | None = None) -> int | None:
    """An IG reference column ('the text after /') re-keyed by ADR-098.

    key_map: the input's references carried int32 surrogates
    (transform.py --adapt keys); the column's surrogate maps back to its key.
    """
    text = _text(value).strip()
    if key_map is not None and text in key_map:
        return key_map[text]
    if not text:
        return None
    # Synthea refers inside its transaction Bundle by 'urn:uuid:<id>', which
    # has no '/', so the map's substring after '/' is the whole URN.
    if text.startswith("urn:uuid:"):
        text = text[len("urn:uuid:") :]
    if "/" in text:
        text = text.rsplit("/", 1)[1]
    return cdm_id(f"{rtype}/{text}")


def _normalise_row(
    table: str, raw: dict[str, Any], reference: str, notes: list[str], key_map: dict[str, int] | None = None
) -> Row:
    spec = TABLES[table]
    row: dict[str, Any] = _flat(raw)
    key = spec["key"]

    ig_key = row.get(key)
    if ig_key not in (None, "") and not _is_int(ig_key):
        notes.append(f"{table}.{key}: IG key {ig_key!r} is not an integer")
    row[key] = cdm_id(reference)

    if table == "person":
        row["person_id"] = row[key]
    elif row.get("person_id") not in (None, ""):
        row["person_id"] = _ref_target(row["person_id"], "Patient", key_map)
    if row.get("visit_occurrence_id") not in (None, "") and table != "visit_occurrence":
        row["visit_occurrence_id"] = _ref_target(row["visit_occurrence_id"], "Encounter", key_map)

    for col in list(row):
        if not col.endswith("_concept_id") or row[col] in (None, ""):
            continue
        if _is_int(row[col]):
            continue
        src = _source_column(col)
        if row.get(src) in (None, ""):
            row[src] = row[col]
            notes.append(f"{table}.{col}: {row[col]!r} is not a concept id, moved to {src}")
        else:
            notes.append(f"{table}.{col}: {row[col]!r} is not a concept id, dropped ({src} already set)")
        row[col] = 0

    for col in list(row):
        if col.endswith("_date") and row[col] not in (None, ""):
            row[col] = _text(row[col])[:10]

    return {k: _text(v) for k, v in row.items()}


def normalise_ig_output(
    resource: dict[str, Any],
    output: dict[str, Any],
    table: str,
    component_codes: Iterable[str] = (),
    key_map: dict[str, int] | None = None,
) -> tuple[Tables, list[str]]:
    """Keyed CDM rows from one $transform result, and what had to change.

    resource is the FHIR resource that was sent, output what the map returned
    and table the map's table in ig.json. A RecordSet output (the blood
    pressure map) is flattened: its first measurement is the parent
    Observation, keyed by the Observation's reference, the ones after it are
    the components the map takes (component_codes), keyed
    '<reference>/component/<code>' in the order the input lists them, as the
    hub's Cypher keys them.
    """
    reference = f"{resource['resourceType']}/{resource['id']}"
    notes: list[str] = []
    tables: Tables = {}

    if any(f in output for f in RECORDSET_FIELDS):
        wanted = list(component_codes)
        comp_codes = [
            code
            for comp in resource.get("component", [])
            for code in _component_code(comp, wanted)
        ]
        for field, field_table in RECORDSET_FIELDS.items():
            items = output.get(field) or []
            items = items if isinstance(items, list) else [items]
            for i, item in enumerate(items):
                if not isinstance(item, dict):
                    continue
                if field == "measurement" and i > 0:
                    if i - 1 >= len(comp_codes):
                        notes.append(f"measurement[{i}]: no component left to key it by")
                        continue
                    ref = f"{reference}/component/{comp_codes[i - 1]}"
                    item = dict(item)
                    if item.get("person_id") in (None, ""):
                        notes.append(f"measurement[{i}]: no person_id from the map")
                else:
                    ref = reference
                tables.setdefault(field_table, []).append(
                    _normalise_row(field_table, item, ref, notes, key_map)
                )
        return tables, notes

    tables[table] = [_normalise_row(table, output, reference, notes, key_map)]
    return tables, notes


def _component_code(component: dict[str, Any], wanted: list[str]) -> list[str]:
    codes = [
        c.get("code")
        for c in (component.get("code") or {}).get("coding", [])
        if isinstance(c, dict)
    ]
    hit = [c for c in codes if c in wanted]
    return hit[:1]


def merge(into: Tables, more: Tables) -> Tables:
    for table, rows in more.items():
        into.setdefault(table, []).extend(rows)
    return into


def write_tables(directory: Path, tables: Tables) -> None:
    """One CSV per table, the CDM column names, the key column first."""
    directory.mkdir(parents=True, exist_ok=True)
    for table, rows in sorted(tables.items()):
        key = TABLES.get(table, {}).get("key")
        columns: list[str] = [key] if key else []
        for row in rows:
            columns += [c for c in row if c not in columns]
        with (directory / f"{table}.csv").open("w", newline="", encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=columns)
            writer.writeheader()
            for row in sorted(rows, key=lambda r: r.get(key or "", "")):
                writer.writerow({c: row.get(c, "") for c in columns})


def read_tables(directory: Path) -> Tables:
    tables: Tables = {}
    for path in sorted(directory.glob("*.csv")):
        with path.open(newline="", encoding="utf-8") as fh:
            tables[path.stem] = [dict(r) for r in csv.DictReader(fh)]
    return tables
