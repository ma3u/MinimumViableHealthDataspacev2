# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""The Art. 7 documents for a record kept in an openEHR CDR (#1386 A5, #718).

A person may have their record in the European exchange format (EHDS Art. 7).
The design note of A5 has the hub answer from the graph, not by passing
openFHIR's output on (which passes no EEHRxF profile, #1489). This checks that
answer end to end, for records that came only from the CDR:

1. A throwaway Neo4j gets the CDR's people (with the fictional names, sexes
   and birth dates the hub's own samples use) and nothing else of theirs.
2. Path 1 imports every composition through openFHIR into L3.
3. The hub's own builders, the ones GET /api/patient/documents/
   patient-summary and lab-report use, write each person's Patient Summary
   and laboratory reports (ui/scripts/export-patient-documents.ts).
4. Every record path 1 imported must be in a document, and each document
   and its entries are validated against the EEHRxF profiles with the HL7 FHIR
   Validator, as scripts/eehrxf/validate.py does.
5. Each laboratory report is compared with the hub's document the CDR's
   composition was made from: the values must be the same, and what the way
   through openEHR and back lost is listed.
6. The reference discharge report (ADR-136) is imported for a person of its
   own, REFERENCE_PERSON, and the hub's discharge report about that stay is
   compared and validated the same way (ADR-138). It is on this throwaway
   graph only: path 1 never takes the reference example in.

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
import roundtrip  # noqa: E402
import validate  # noqa: E402

REPORT = HERE / "report"
DOCUMENTS = REPORT / "export"
SAMPLES = ROOT / "scripts" / "eehrxf" / "samples" / "documents" / "graph-rows.json"
SUMMARY_TEMPLATE = "EPS Patient Summary"
# What the builder puts in a Patient Summary, by graph label (load.ts).
SECTION_LABELS = ["Condition", "MedicationRequest", "MedicationStatement", "Immunization", "Procedure", "AllergyIntolerance"]
# What the laboratory reports carry (load.ts, loadLabReports).
LAB_LABELS = ["Observation"]
LAB_TEMPLATE = "KDS_Laborbericht"
LAB_PROFILE = "bundle-lab-report-eu"
STAY_PROFILE = "bundle-hdr-eu"
REFERENCE_PERSON = "reference-discharge"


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


def lab_values(document: dict) -> dict[str, dict]:
    """A laboratory report's results by LOINC code: value, unit, day, status."""
    out: dict[str, dict] = {}
    for entry in document["entry"]:
        r = entry["resource"]
        if r["resourceType"] == "Observation":
            quantity = r.get("valueQuantity") or {}
            out[r["code"]["coding"][0]["code"]] = {
                "value": quantity.get("value"),
                "unit": quantity.get("unit"),
                "date": (r.get("effectiveDateTime") or "")[:10],
                "status": r.get("status"),
            }
    return out


def lab_features(document: dict) -> dict:
    """What else a laboratory report says: its laboratory, and how many of its
    results have a reference range or the page and line they were read from."""
    resources = [e["resource"] for e in document["entry"]]
    results = [r for r in resources if r["resourceType"] == "Observation"]
    report = next((r for r in resources if r["resourceType"] == "DiagnosticReport"), {})
    return {
        "laboratory": ((report.get("performer") or [{}])[0]).get("display"),
        "referenceRanges": sum(1 for r in results if r.get("referenceRange")),
        "paperSources": sum(1 for r in results if r.get("extension")),
    }


def lab_comparison(original: dict, exported: list[dict]) -> dict:
    """The hub's laboratory report beside what came back from the CDR."""
    before = lab_values(original)
    after = {code: value for document in exported for code, value in lab_values(document).items()}
    had = lab_features(original)
    has = [lab_features(document) for document in exported]
    lost = []
    if had["laboratory"] and had["laboratory"] not in [f["laboratory"] for f in has]:
        lost.append("the laboratory's name")
    for key, name in (("referenceRanges", "reference ranges"), ("paperSources", "sources on the paper")):
        gone = had[key] - sum(f[key] for f in has)
        if gone > 0:
            lost.append(f"{gone} {name}")
    return {
        "documents": len(exported),
        "results": len(before),
        "different": sorted(c for c in before.keys() | after.keys() if before.get(c) != after.get(c)),
        "lost": lost,
    }


def _codes(concept: dict | None) -> list[str]:
    return [c.get("code", "") for c in (concept or {}).get("coding") or []][:1]


def _medicine(request: dict) -> list[str]:
    """The code of the medicine, given in the request or in a Medication it contains."""
    held = [r for r in request.get("contained") or [] if r["resourceType"] == "Medication"]
    return _codes(request.get("medicationCodeableConcept") or (held[0].get("code") if held else None))


def stay_facts(document: dict) -> dict[str, object]:
    """What a discharge report says about the stay, by name."""
    resources = [e["resource"] for e in document["entry"]]

    def of(rtype: str) -> list[dict]:
        return [r for r in resources if r["resourceType"] == rtype]

    stay = of("Encounter")[0]
    details = stay.get("hospitalization") or {}
    return {
        "admission and discharge": stay.get("period"),
        "reason": [c for r in stay.get("reasonCode") or [] for c in _codes(r)],
        "admitted from": _codes(details.get("admitSource")),
        "discharged to": _codes(details.get("dischargeDisposition")),
        "diagnoses": sorted((*_codes(r.get("code")), (r.get("onsetDateTime") or "")[:10]) for r in of("Condition")),
        "procedures": sorted((*_codes(r.get("code")), r.get("performedDateTime") or "") for r in of("Procedure")),
        "discharge medication": sorted(
            (*_medicine(r), *(c for k in r.get("category") or [] for c in _codes(k)), (r.get("authoredOn") or "")[:10])
            for r in of("MedicationRequest")
        ),
        "allergies": sorted(
            (
                *_codes(r.get("code")),
                *_codes(r.get("clinicalStatus")),
                *_codes(r.get("verificationStatus")),
                r.get("type") or "",
                *(r.get("category") or []),
                r.get("criticality") or "",
                (r.get("onsetDateTime") or "")[:10],
            )
            for r in of("AllergyIntolerance")
        ),
    }


def stay_extras(document: dict) -> set[str]:
    """The parts of a discharge report that are not coded facts of the stay."""
    resources = [e["resource"] for e in document["entry"]]
    found = set()
    if any(r["resourceType"] == "Practitioner" for r in resources):
        found.add("the author's name")
    if any(r.get("serviceProvider") for r in resources if r["resourceType"] == "Encounter"):
        found.add("the hospital's name")
    if any(d.get("text") for r in resources for d in r.get("dosageInstruction") or []):
        found.add("the dosage (free text)")
    for section in resources[0].get("section") or []:
        if _codes(section.get("code")) == ["8648-8"] and not section.get("emptyReason"):
            found.add("the hospital course (free text)")
    return found


def stay_comparison(original: dict, exported: list[dict]) -> dict:
    """The reference discharge report beside the hub's own, from the graph."""
    before = stay_facts(original)
    after = stay_facts(exported[0]) if exported else {}
    has = stay_extras(exported[0]) if exported else set()
    return {
        "documents": len(exported),
        "facts": len(before),
        "different": [k for k, v in before.items() if after.get(k) != v],
        "lost": sorted(stay_extras(original) - has),
    }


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
    lab = report["profiles"].get(LAB_PROFILE, {"tested": 0})
    reports = report["labReports"]
    stay = report["dischargeReport"]
    hdr = report["profiles"].get(STAY_PROFILE, {"tested": 0})
    lab_gaps = {p: m for p, m in report["labMissing"].items() if m}
    values = sum(r["results"] for r in reports.values())
    different = {p: r["different"] for p, r in reports.items() if r["different"]}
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
            "Every lab value path 1 imported is in a laboratory report",
            bool(report["importedLabValues"]) and not lab_gaps,
            "; ".join(f"{p}: {sum(len(v) for v in m.values())} missing" for p, m in lab_gaps.items())
            or f"{report['importedLabValues']} values, all in a report",
        ),
        (
            "Each laboratory report is one document, tested as an EU lab Bundle",
            bool(reports) and lab["tested"] == len(reports) and all(r["documents"] == 1 for r in reports.values()),
            f"{lab['tested']} tested, {len(reports)} reports in the CDR",
        ),
        (
            "Value, unit, day and status are the ones the CDR was given",
            bool(values) and not different,
            "; ".join(f"{p}: {', '.join(codes)}" for p, codes in different.items()) or f"{values} of {values} results",
        ),
        (
            "The stay is one discharge report, tested as an EU HDR Bundle",
            stay["documents"] == 1 and hdr["tested"] == 1,
            f"{hdr['tested']} tested, {stay['documents']} from the graph",
        ),
        (
            "Dates, reason, origin, destination, diagnoses, procedures, discharge medication and allergies are the ones the CDR was given",
            stay["documents"] == 1 and not stay["different"],
            "differs: " + ", ".join(stay["different"]) if stay["different"] else f"{stay['facts']} of {stay['facts']} facts",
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
        "# Art. 7 documents from an openEHR CDR",
        "",
        "Written by `scripts/openehr/export.py check` (#1386 A5, #718, EHDS Art. 7).",
        "The graph held only the CDR's people and what path 1 imported from it; the",
        "documents are the hub's own builders' ([`export/`](export/)).",
        "",
        "## Patient Summary",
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
    lines += [
        "",
        "## Laboratory reports",
        "",
        "| Person | Results | Same value, unit, day and status | Lost on the way through the CDR |",
        "| ------ | ------- | -------------------------------- | ------------------------------- |",
    ]
    for person, r in report["labReports"].items():
        same = r["results"] - len(r["different"])
        lines.append(f"| `{person}` | {r['results']} | {same} | {', '.join(r['lost']) or 'nothing'} |")
    stay = report["dischargeReport"]
    lines += [
        "",
        "## Hospital discharge report",
        "",
        "The reference example (ADR-136), imported on this throwaway graph only and written",
        "again by the hub's builder (ADR-138).",
        "",
        "| Facts of the stay | The same | Lost on the way |",
        "| ----------------- | -------- | --------------- |",
        f"| {stay['facts']} | {stay['facts'] - len(stay['different'])} | {', '.join(stay['lost']) or 'nothing'} |",
    ]
    lines += ["", "## Validation"]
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


def imported_ids(container: str, person: str, labels: list[str]) -> dict[str, list[str]]:
    out = {}
    for label in labels:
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
        ["npx", "--yes", "tsx", "scripts/export-patient-documents.ts", str(DOCUMENTS), *people],
        cwd=ROOT / "ui",
        env=env,
        check=True,
    )


def lab_documents(person: str) -> list[Path]:
    """The person's laboratory reports among the exported documents."""
    return sorted(DOCUMENTS.glob(f"{person}.lab-*.json"))


def lab_originals() -> dict[str, dict]:
    """The hub's laboratory report behind each person's KDS composition."""
    out: dict[str, dict] = {}
    for path in roundtrip.documents():
        bundle = json.loads(path.read_text())
        if (roundtrip.template_for(bundle) or ("",))[0] == LAB_TEMPLATE:
            out[roundtrip.subject_id(bundle)] = bundle
    return out


def stay_documents(person: str) -> list[Path]:
    """The person's hospital discharge reports among the exported documents."""
    return sorted(DOCUMENTS.glob(f"{person}.stay-*.json"))


def import_reference(uri: str) -> dict:
    """The reference discharge report into the graph, for REFERENCE_PERSON.
    Returns the document it was made from."""
    import load_fhir_neo4j as loader

    found = path1.compositions(roundtrip.REFERENCE_NAMESPACE)
    if len(found) != 1:
        raise path1.StepError(f"{len(found)} reference compositions in the CDR, expected 1; run roundtrip.py")
    original = json.loads(roundtrip.REFERENCES[0].read_text())
    patient = next(e["resource"] for e in original["entry"] if e["resource"]["resourceType"] == "Patient")
    row = {
        "id": REFERENCE_PERSON,
        "name": " ".join([*patient["name"][0].get("given", []), patient["name"][0].get("family", "")]),
        "gender": patient.get("gender"),
        "birthDate": patient.get("birthDate"),
    }
    driver = path1.connect(uri)
    try:
        with driver.session() as session:
            session.run("MERGE (p:Patient {id: $row.id}) SET p += $row, p.resourceId = $row.id", row=row).consume()
            path1.import_composition(session, loader, {**found[0], "subject": REFERENCE_PERSON})
    finally:
        driver.close()
    return original


def validated(people: list[str]) -> dict[str, dict]:
    cfg = validate.load_config()
    resources = []
    for person in people:
        for path in [DOCUMENTS / f"{person}.json", *lab_documents(person)]:
            resources += validate.with_entries(path.name, json.loads(path.read_text()))
    for path in stay_documents(REFERENCE_PERSON):
        resources += validate.with_entries(path.name, json.loads(path.read_text()))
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
    imported = {person: imported_ids(container, person, SECTION_LABELS) for person in people}
    lab_imported = {person: imported_ids(container, person, LAB_LABELS) for person in people}
    reference = import_reference(uri)
    export_documents(uri, [*people, REFERENCE_PERSON])
    # Its Patient Summary says nothing the check is about.
    (DOCUMENTS / f"{REFERENCE_PERSON}.json").unlink()
    # A stay's id comes from the composition's, new in every CDR; the file name must not.
    for n, path in enumerate(stay_documents(REFERENCE_PERSON), 1):
        path.rename(DOCUMENTS / f"{REFERENCE_PERSON}.stay-{n}.json")
    documents = {p: json.loads((DOCUMENTS / f"{p}.json").read_text()) for p in people}
    labs = {p: [json.loads(path.read_text()) for path in lab_documents(p)] for p in people}
    originals = lab_originals()
    report = {
        "people": {p: {label: len(ids) for label, ids in imported[p].items()} for p in people},
        "importedRecords": sum(len(ids) for p in people for ids in imported[p].values()),
        "missing": {p: missing(imported[p], documents[p]) for p in people},
        "leftOut": left_out(results),
        "importedLabValues": sum(len(ids) for p in people for ids in lab_imported[p].values()),
        "labMissing": {p: missing(lab_imported[p], {"entry": labs[p]}) for p in people if any(lab_imported[p].values())},
        "labReports": {p: lab_comparison(originals[p], labs[p]) for p in sorted(originals)},
        "dischargeReport": stay_comparison(
            reference, [json.loads(path.read_text()) for path in stay_documents(REFERENCE_PERSON)]
        ),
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
