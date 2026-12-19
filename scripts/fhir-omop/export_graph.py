# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Export the graph's OMOP layer (L4) as CDM CSV (#1432, step 3).

    python3 scripts/fhir-omop/export_graph.py --uri bolt://localhost:7687 \
        --user neo4j --password ... --out scripts/fhir-omop/out/graph

Reads the rows neo4j/fhir-to-omop-transform.cypher wrote, keyed by their
ADR-098 integers, and writes one CSV per CDM table with the CDM column names,
so compare.py can put them next to the IG's output. Only rows that are
MAPPED_TO from a FHIR record are exported: the comparison is about the
transform, not the other writers. Rows marked OptedOut (ADR-062) are left out,
as secondary use leaves them out.

Needs the neo4j Python driver (pip install neo4j), as scripts/load_fhir_neo4j.py does.
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import cdm  # noqa: E402

# Graph label, CDM table.
LABELS = {
    "OMOPPerson": "person",
    "OMOPVisitOccurrence": "visit_occurrence",
    "OMOPConditionOccurrence": "condition_occurrence",
    "OMOPMeasurement": "measurement",
    "OMOPDrugExposure": "drug_exposure",
    "OMOPProcedureOccurrence": "procedure_occurrence",
}

# Graph properties whose CDM column is not their snake_case name.
RENAMES = {
    "unit": "unit_source_value",
    "drugExposureStart": "drug_exposure_start_date",
}

# Graph properties that are no CDM column: a label for the UI, not data.
SKIP = {"name", "ethnicity"}


def snake(name: str) -> str:
    return re.sub(r"(?<=[a-z0-9])([A-Z])", r"_\1", name).lower()


def to_row(props: dict[str, Any]) -> dict[str, str]:
    row: dict[str, str] = {}
    for key, value in props.items():
        if key in SKIP or isinstance(value, (list, dict)):
            continue
        column = RENAMES.get(key, snake(key))
        row[column] = "" if value is None else str(value)
    for column in list(row):
        if column.endswith("_date") and row[column]:
            row[column] = row[column][:10]
    return row


def query(label: str) -> str:
    return (
        f"MATCH (src)-[:MAPPED_TO]->(o:{label}) "
        # A label test the planner does not warn about when no row has it.
        "WHERE NOT 'OptedOut' IN labels(o) "
        "RETURN DISTINCT properties(o) AS props"
    )


def export(session: Any) -> cdm.Tables:
    tables: cdm.Tables = {}
    for label, table in LABELS.items():
        rows = [to_row(r["props"]) for r in session.run(query(label))]
        if rows:
            tables[table] = rows
    return tables


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--uri", default="bolt://localhost:7687")
    ap.add_argument("--user", default="neo4j")
    ap.add_argument("--password", required=True)
    ap.add_argument("--out", type=Path, required=True)
    args = ap.parse_args(argv)
    try:
        from neo4j import GraphDatabase
    except ImportError:
        print("export_graph: pip install neo4j", file=sys.stderr)
        return 2
    with GraphDatabase.driver(args.uri, auth=(args.user, args.password)) as driver, driver.session() as session:
        tables = export(session)
    cdm.write_tables(args.out, tables)
    for table, rows in sorted(tables.items()):
        print(f"  {table:<22}{len(rows):>6}")
    print(f"written: {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
