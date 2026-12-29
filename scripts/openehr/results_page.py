#!/usr/bin/env python3
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Write the tables of docs/developer/openehr-results.md from the reports
(#1386): the round trip, and openFHIR beside Eos.

    python3 scripts/openehr/results_page.py           # write them
    python3 scripts/openehr/results_page.py --check   # exit 1 when they are stale

The text between the tables is written by hand; test_results_page.py holds the
numbers it names to the same reports.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REPORT = ROOT / "scripts/openehr/report"
PAGE = ROOT / "docs/developer/openehr-results.md"

# What a reader calls it, and the FHIR resource types it is counted by.
KINDS = [
    ("Diagnoses", ["Condition"]),
    ("Lab values", ["Observation"]),
    ("Procedures", ["Procedure"]),
    ("Allergies", ["AllergyIntolerance"]),
    ("Medications", ["MedicationRequest", "MedicationStatement"]),
    ("Vaccinations", ["Immunization"]),
]
# The same for the two paths: FHIR label at the hub, OMOP table of Eos.
PATHS = [
    ("Diagnoses", "Condition", "condition_occurrence"),
    ("Lab values", "Observation", "measurement"),
    ("Procedures", "Procedure", "procedure_occurrence"),
    ("Medications", "MedicationRequest", "drug_exposure"),
]


def report(name):
    return json.loads((REPORT / f"{name}.json").read_text())


def table(header, rows):
    """Laid out as Prettier does it, so the formatter leaves the page alone."""
    cells = [header] + [[str(c) for c in row] for row in rows]
    width = [max(3, *(len(row[i]) for row in cells)) for i in range(len(header))]

    def line(row):
        return "| " + " | ".join(c.ljust(w) if i == 0 else c.rjust(w) for i, (c, w) in enumerate(zip(row, width))) + " |"

    rule = "| " + " | ".join("-" * w if i == 0 else "-" * (w - 1) + ":" for i, w in enumerate(width)) + " |"
    return "\n".join([line(cells[0]), rule, *map(line, cells[1:])])


def round_trip(results):
    rows = []
    for name, types in KINDS:
        counts = [r["per_type"][t] for r in results for t in types if t in r["per_type"]]
        rows.append([name, sum(c["in"] for c in counts), sum(c["out"] for c in counts)])
    return table(["Records", "Sent", "Came back"], rows)


def paths(path1, path2):
    rows = []
    for name, label, omop in PATHS:
        match = path2["matching"][omop]
        fhir = path1["openEHR alone"]["graph"]["L3"][label]["openEHR"]
        eos = path2["loaded"][omop]
        if fhir != match["linked"] + match["path1Only"] or eos != match["linked"] + match["withoutPath1"]:
            raise ValueError(f"{name}: path1.json and path2.json are from different runs")
        rows.append([name, fhir, eos, match["linked"], match["path1Only"], match["withoutPath1"]])
    return table(["Records", "openFHIR", "Eos", "In both", "Only openFHIR", "Only Eos"], rows)


def filled(page):
    tables = {"round-trip": round_trip(report("roundtrip")), "paths": paths(report("path1"), report("path2"))}
    for name, content in tables.items():
        pattern = re.compile(rf"(<!-- {name}:start[^>]*-->\n).*?(<!-- {name}:end -->)", re.S)
        if len(pattern.findall(page)) != 1:
            raise ValueError(f"{PAGE.name} needs one pair of {name} markers")
        page = pattern.sub(lambda m, c=content: f"{m[1]}\n{c}\n\n{m[2]}", page)
    return page


def main(argv):
    page = PAGE.read_text()
    new = filled(page)
    if "--check" in argv:
        if new != page:
            print(f"{PAGE.relative_to(ROOT)} is stale: run python3 scripts/openehr/results_page.py")
            return 1
        return 0
    PAGE.write_text(new)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
