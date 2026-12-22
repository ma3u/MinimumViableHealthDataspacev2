# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""The Art. 7 Patient Summary for a record kept in an openEHR CDR (#1386 A5, #718).

A person may have their record in the European exchange format (EHDS Art. 7).
The design note of A5 has the hub answer from the graph, not by passing
openFHIR's output on (which passes no EEHRxF profile, #1489). This checks that
answer end to end, for records that came only from the CDR:

1. A throwaway Neo4j gets the CDR's people (with the fictional names, sexes
   and birth dates the hub's own samples use) and nothing else of theirs.
2. Path 1 imports every composition through openFHIR into L3.
3. The hub's own Patient Summary builder, the one GET
   /api/patient/documents/patient-summary uses, writes each person's document
   (ui/scripts/export-patient-summaries.ts).
4. Every record path 1 imported must be in the document, and the document
   and its entries are validated against the EEHRxF profiles with the HL7 FHIR
   Validator, as scripts/eehrxf/validate.py does.

    python3 scripts/openehr/export.py check

Needs the openEHR overlay with the round trip's compositions, a throwaway
Neo4j named openehr-path1* (wiped), Java 21, and ui/node_modules. Writes the
documents to scripts/openehr/report/export/ and the result to
scripts/openehr/report/export.{json,md}; exit 1 when a record is missing or a
document fails a profile.
"""

from __future__ import annotations

import argparse
import collections
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT / "scripts" / "eehrxf"))

import path1  # noqa: E402
import validate  # noqa: E402

REPORT = HERE / "report"
DOCUMENTS = REPORT / "export"
SAMPLES = ROOT / "scripts" / "eehrxf" / "samples" / "documents" / "graph-rows.json"
SUMMARY_TEMPLATE = "EPS Patient Summary"
# What the builder puts in a Patient Summary, by graph label (load.ts).
SECTION_LABELS = ["Condition", "MedicationRequest", "MedicationStatement", "Immunization", "Procedure", "AllergyIntolerance"]


# ── pure helpers (unit-tested) ─────────────────────────────────────────────


def demographics(samples: dict) -> dict[str, dict]:
    """The fictional Patient fields of the hub's document samples, by id."""
    out: dict[str, dict] = {}
    for sample in samples.get("samples", []):
        patient = sample.get("patient") or {}
        if patient.get("id") and sample.get("identity", {}).get("kind") == "identified":
            out[patient["id"]] = {k: patient.get(k) for k in ("name", "gender", "birthDate")}
    return out


def missing(imported: dict[str, list[str]], document: dict) -> dict[str, list[str]]:
    """Imported record ids, by label, that the document does not carry."""
    text = json.dumps(document)
    return {label: [i for i in ids if i not in text] for label, ids in imported.items() if any(i not in text for i in ids)}


def left_out(results: list[dict]) -> dict[str, list[str]]:
    """What path 1 kept out of the graph, per person, from its import results
    for the Patient Summary compositions: a refused composition, and resource
    types the loader does not write. The document cannot carry these."""
    out: dict[str, list[str]] = {}
    for r in results:
        if r["templateId"] != SUMMARY_TEMPLATE:
            continue
        notes = out.setdefault(r["subject"], [])
        if r.get("refused"):
            notes.append("composition refused: openFHIR repeats " + ", ".join(r["refused"]))
        for rtype, n in sorted((r.get("notLoaded") or {}).items()):
            notes.append(f"{n} {rtype} not loaded")
    return {k: v for k, v in sorted(out.items()) if v}


def tally(index: dict, outcomes: dict) -> dict[str, dict]:
    """{profileId: {tested, passed, errors: {message: count}}}."""
    out: dict[str, dict] = {}
    for name, (profile_id, _sid, _origin) in sorted(index.items()):
        entry = out.setdefault(profile_id, {"tested": 0, "passed": 0, "errors": collections.Counter()})
        entry["tested"] += 1
        errors = outcomes.get(name, [])
        if not errors:
            entry["passed"] += 1
        for issue in errors:
            entry["errors"][validate.generic(validate.issue_text(issue))] += 1
    return {k: {**v, "errors": dict(v["errors"].most_common())} for k, v in out.items()}


def verdicts(report: dict) -> list[dict]:
    gaps = {p: m for p, m in report["missing"].items() if m}
    failing = {p: r for p, r in report["profiles"].items() if r["passed"] < r["tested"]}
    eps = report["profiles"].get("bundle-eps-eu", {"tested": 0})
    checks = [
        (
            "Every record path 1 imported is in the person's Patient Summary",
            not gaps,
            "; ".join(f"{p}: {sum(len(v) for v in m.values())} missing" for p, m in gaps.items())
            or f"{report['importedRecords']} records, all in a document",
        ),
        (
            "Each document is tested as an EPS Bundle",
            eps["tested"] == len(report["people"]),
            f"{eps['tested']} of {len(report['people'])} documents",
        ),
        (
            "Every document and entry passes its EEHRxF profile",
            not failing,
            "; ".join(f"{p} {r['passed']}/{r['tested']}" for p, r in failing.items())
            or ", ".join(f"{p} {r['passed']}/{r['tested']}" for p, r in report["profiles"].items()),
        ),
    ]
    return [{"check": name, "passed": bool(ok), "observed": seen} for name, ok, seen in checks]


def markdown(report: dict) -> str:
    lines = [
        "# Art. 7 Patient Summary from an openEHR CDR",
        "",
        "Written by `scripts/openehr/export.py check` (#1386 A5, #718, EHDS Art. 7).",
        "The graph held only the CDR's people and what path 1 imported from it; the",
        "documents are the hub's own builder's ([`export/`](export/)).",
        "",
        "| Person | Records imported | In the document | Left out before the graph |",
        "| ------ | ---------------- | --------------- | ------------------------- |",
    ]
    for person, counts in report["people"].items():
        absent = sum(len(v) for v in report["missing"].get(person, {}).values())
        total = sum(counts.values())
        detail = ", ".join(f"{n} {label}" for label, n in counts.items() if n)
        kept_out = "; ".join(report.get("leftOut", {}).get(person, [])) or "nothing"
        lines.append(f"| `{person}` | {total} ({detail or 'none'}) | {total - absent} | {kept_out} |")
    lines += ["", "| Profile | Passed |", "| ------- | ------ |"]
    for profile_id, r in report["profiles"].items():
        lines.append(f"| `{profile_id}` | {r['passed']}/{r['tested']} |")
    lines += ["", "| Check | Result | Observed |", "| ----- | ------ | -------- |"]
    for v in report["verdicts"]:
        lines.append(f"| {v['check']} | {'pass' if v['passed'] else 'FAIL'} | {v['observed']} |")
    errors = {p: r["errors"] for p, r in report["profiles"].items() if r["errors"]}
    if errors:
        lines += ["", "## Validator errors", ""]
        for profile_id, messages in errors.items():
            for message, n in messages.items():
                lines.append(f"- `{profile_id}` ({n}x): {message}")
    return "\n".join(lines) + "\n"


# ── the run ───────────────────────────────────────────────────────────────


def imported_ids(container: str, person: str) -> dict[str, list[str]]:
    out = {}
    for label in SECTION_LABELS:
        rows = path1.cypher_shell(
            container,
            f"MATCH (:Patient {{id: '{person}'}})--(n:{label}) WHERE n.sourceSystem = 'openEHR' "
            "RETURN DISTINCT coalesce(n.resourceId, n.id) ORDER BY 1;",
        ).splitlines()[1:]
        out[label] = [r.strip().strip('"') for r in rows if r.strip()]
    return out


def export_documents(uri: str, people: list[str]) -> None:
    shutil.rmtree(DOCUMENTS, ignore_errors=True)
    env = {**os.environ, "NEO4J_URI": uri, "NEO4J_USER": "neo4j", "NEO4J_PASSWORD": "unused"}
    subprocess.run(
        ["npx", "--yes", "tsx", "scripts/export-patient-summaries.ts", str(DOCUMENTS), *people],
        cwd=ROOT / "ui",
        env=env,
        check=True,
    )


def validated(people: list[str]) -> dict[str, dict]:
    cfg = validate.load_config()
    resources = []
    for person in people:
        bundle = json.loads((DOCUMENTS / f"{person}.json").read_text())
        resources += validate.with_entries(f"{person}.json", bundle)
    sources = {"export": {"resources": resources}}
    jar = validate.ensure_validator(cfg)
    work = Path(tempfile.mkdtemp(prefix="openehr-export-"))
    try:
        inputs = work / "in"
        inputs.mkdir()
        index = validate.write_inputs(cfg, sources, inputs, cfg["profiles"])
        out = work / "outcome.json"
        validate.run_validator(cfg, jar, inputs, out, list(cfg["igs"].values()))
        return tally(index, validate.parse_outcomes(out))
    finally:
        shutil.rmtree(work, ignore_errors=True)


def check(container: str) -> dict:
    path1.guard(container)
    port = subprocess.run(["docker", "port", container, "7687"], capture_output=True, text=True, check=True)
    uri = f"bolt://{port.stdout.split()[0]}"
    compositions = path1.compositions()
    people = sorted({c["subject"] for c in compositions if c["templateId"] == SUMMARY_TEMPLATE})
    known = demographics(json.loads(SAMPLES.read_text()))
    path1.fresh_graph(container)
    path1.patients_only(uri, "")
    driver = path1.connect(uri)
    try:
        with driver.session() as session:
            for person in people:
                if person in known:
                    session.run("MATCH (p:Patient {id: $id}) SET p += $fields", id=person, fields=known[person]).consume()
    finally:
        driver.close()
    results = path1.load(uri, "neo4j", "unused")
    imported = {person: imported_ids(container, person) for person in people}
    export_documents(uri, people)
    documents = {p: json.loads((DOCUMENTS / f"{p}.json").read_text()) for p in people}
    report = {
        "people": {p: {label: len(ids) for label, ids in imported[p].items()} for p in people},
        "importedRecords": sum(len(ids) for p in people for ids in imported[p].values()),
        "missing": {p: missing(imported[p], documents[p]) for p in people},
        "leftOut": left_out(results),
        "profiles": validated(people),
    }
    report["verdicts"] = verdicts(report)
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    one = sub.add_parser("check", help="import, export and validate on a throwaway Neo4j")
    one.add_argument("--container", default="openehr-path1-neo4j")
    args = parser.parse_args()
    report = check(args.container)
    REPORT.mkdir(parents=True, exist_ok=True)
    (REPORT / "export.json").write_text(json.dumps(report, indent=2) + "\n")
    (REPORT / "export.md").write_text(markdown(report))
    print(markdown(report))
    return 0 if all(v["passed"] for v in report["verdicts"]) else 1


if __name__ == "__main__":
    sys.exit(main())
