# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""What an SPE workspace receives of an openEHR source (#1386 A6, ADR-068).

The hub releases data into a Secure Processing Environment through one path,
the SPE loader (services/spe-loader): `extract` exports the hub graph for an
SPE and seals it under a key that only an attested workspace gets; `export`
writes the same extract in plain text, for inspection. This check runs
`export` for both SPEs against a throwaway hub that holds the CDR's records
through path 1, and reads what each workspace would receive:

- every openEHR record reaches exactly one workspace, with its provenance
  (`sourceSystem`, `compositionUid`, `templateId`, `ehrId`);
- the opted-out patient's records travel with the `OptedOut` label
  (ADR-062: the workspace enforces the opt-out);
- what does not travel: openEHR-sourced nodes the extract leaves out;
- the permit chooses (ADR-121): it grants AlphaKlinik Berlin's openEHR
  dataset, so every record goes to AlphaKlinik's workspace (SPE-1), Limburg
  Medical Centre's (SPE-2) is refused, and the same permit revoked releases
  nothing.

    python3 scripts/openehr/spe.py check

Needs the openEHR overlay, a throwaway Neo4j named openehr-path1* (wiped),
and the loader built (cd services/spe-loader && npm ci && npm run build).
Writes scripts/openehr/report/spe.{json,md}.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import path1  # noqa: E402

ROOT = HERE.parents[1]
REPORT = HERE / "report"
LOADER = ROOT / "services" / "spe-loader" / "dist" / "cli.js"
OPTED_OUT = "patient-2000"
PERMIT = "permit-openehr-check"
DATASET = "dataset:alphaklinik-openehr-cdr"
HOLDER_SPE = "1"  # AlphaKlinik Berlin publishes the CDR's dataset
PARTICIPANTS = {"did:web:alpha-klinik.de:participant": "AlphaKlinik Berlin",
                "did:web:lmc.nl:clinic": "Limburg Medical Centre"}
PROVENANCE = ["sourceSystem", "compositionUid", "templateId", "ehrId"]
SPES = ["1", "2"]


# ── pure helpers (unit-tested) ─────────────────────────────────────────────


def read_extract(text: str) -> dict:
    """The extract's JSON lines as header, nodes and relationships."""
    out = {"header": None, "nodes": [], "rels": []}
    for line in text.splitlines():
        if not line.strip():
            continue
        item = json.loads(line)
        kind = item.get("k")
        if kind == "header":
            out["header"] = item
        elif kind == "node":
            out["nodes"].append(item)
        elif kind == "rel":
            out["rels"].append(item)
    return out


def openehr_nodes(extract: dict) -> list[dict]:
    return [n for n in extract["nodes"] if n["props"].get("sourceSystem") == "openEHR"]


def patient_of(extract: dict) -> dict[str, str]:
    """Each record's patient id, from the Patient's relationships in the extract."""
    patients = {(n["primary"], n["key"]): n["props"].get("id") or n["props"].get("resourceId")
                for n in extract["nodes"] if n["primary"] == "Patient"}
    out = {}
    for r in extract["rels"]:
        s, e = (r["s"]["primary"], r["s"]["key"]), (r["e"]["primary"], r["e"]["key"])
        if s in patients:
            out[e[1]] = patients[s]
        elif e in patients:
            out[s[1]] = patients[e]
    return out


def summarise(extract: dict) -> dict:
    nodes = openehr_nodes(extract)
    owner = patient_of(extract)
    patients = sorted({n["props"].get("id") or n["props"].get("resourceId")
                       for n in extract["nodes"] if n["primary"] == "Patient"})
    return {
        "header": {k: extract["header"].get(k) for k in ("speId", "holder", "permitId", "eligible", "patients")}
        if extract["header"] else None,
        "patients": patients,
        "openEHR": {
            "records": sorted(n["key"] for n in nodes),
            "byLabel": dict(sorted(Counter(n["primary"] for n in nodes).items())),
            "withoutProvenance": sorted(n["key"] for n in nodes if any(not n["props"].get(p) for p in PROVENANCE)),
            "patients": sorted({owner[n["key"]] for n in nodes if n["key"] in owner}),
            "optedOut": sorted(n["key"] for n in nodes if "OptedOut" in n["labels"]),
            "optedOutPatientRecords": sorted(n["key"] for n in nodes if owner.get(n["key"]) == OPTED_OUT),
        },
        "omop": dict(sorted(Counter(n["primary"] for n in extract["nodes"] if n["primary"].startswith("OMOP")
                                    and n["primary"] != "OMOPPerson").items())),
        "provenance": sum(1 for n in extract["nodes"] if n["primary"] == "Provenance"),
        "optedOutPatientLabelled": any(n["primary"] == "Patient" and "OptedOut" in n["labels"]
                                       and (n["props"].get("id") or n["props"].get("resourceId")) == OPTED_OUT
                                       for n in extract["nodes"]),
    }


def received(report: dict) -> dict:
    """The SPEs that got an extract; a refused one has only `refused`."""
    return {k: s for k, s in report["spes"].items() if "refused" not in s}


def overlap(sets: list[set]) -> set:
    return {x for i, a in enumerate(sets) for b in sets[i + 1:] for x in a & b}


def verdicts(report: dict) -> list[dict]:
    hub = report["hub"]
    spes = received(report)
    sets = [set(s["openEHR"]["records"]) for s in spes.values()]
    union = set().union(*sets)
    both = overlap(sets)
    patients = [set(s["patients"]) for s in spes.values()]
    out_records = {k for s in spes.values() for k in s["openEHR"]["optedOutPatientRecords"]}
    labelled = {k for s in spes.values() for k in s["openEHR"]["optedOut"]}
    holder = report["datasetHolder"]
    others = [k for k in report["spes"] if k != holder]
    revoked = report.get("revoked") or {}
    checks = [
        ("Every other openEHR record on the hub reaches a workspace", union == set(hub["openEHRRecords"]),
         f"{len(union)} of {len(hub['openEHRRecords'])}"),
        ("The app account reaches no workspace (ADR-124)",
         bool(hub["appAccountRecords"]) and not union & set(hub["appAccountRecords"])
         and not any(report["appAccountPatient"] in p for p in patients),
         f"{len(union & set(hub['appAccountRecords']))} of its {len(hub['appAccountRecords'])} records"),
        ("No record reaches both workspaces", not both, f"{len(both)} in both"),
        ("Every patient is in one workspace only", not overlap(patients),
         " / ".join(f"SPE-{k} " + ("refused" if "refused" in s else str(len(s["patients"])))
                    for k, s in report["spes"].items())),
        ("The permit's dataset reaches its holder's workspace only",
         holder in spes and set(spes[holder]["openEHR"]["records"]) == set(hub["openEHRRecords"])
         and all("refused" in report["spes"][k] for k in others),
         f"{report['dataset']} to SPE-{holder}; "
         + "; ".join(f"SPE-{k} refused" if "refused" in report["spes"][k] else f"SPE-{k} received data"
                     for k in others)),
        ("Every L4 row of these patients reaches a workspace",
         dict(sum((Counter(s["omop"]) for s in spes.values()), Counter())) == hub["omop"],
         ", ".join(f"{label} {n}" for label, n in sorted(hub["omop"].items()))),
        ("Every openEHR record keeps its provenance",
         all(not s["openEHR"]["withoutProvenance"] for s in spes.values()),
         ", ".join(PROVENANCE)),
        ("The opted-out patient's records travel with OptedOut",
         bool(out_records) and out_records <= labelled
         and any(s["optedOutPatientLabelled"] for s in spes.values()),
         f"{len(out_records & labelled)} of {len(out_records)} records, and the Patient"),
        ("The permit's id reaches the extract",
         bool(spes) and all(s["header"]["permitId"] == report["permit"] for s in spes.values()),
         report["permit"]),
        ("The same permit revoked releases nothing", "refused" in revoked and bool(revoked.get("refused")),
         revoked["refused"] if "refused" in revoked else "released data"),
    ]
    return [{"check": n, "passed": bool(ok), "observed": o} for n, ok, o in checks]


def markdown(report: dict) -> str:
    lines = [
        "# What an SPE workspace receives of an openEHR source",
        "",
        "Written by `scripts/openehr/spe.py check` (#1386 A6). The SPE loader's `export` ran for both",
        "SPEs against a throwaway hub holding the CDR's records through path 1, with",
        f"`{report['optedOutPatient']}` opted out, `{report['appAccountPatient']}` an app account and the permit",
        f"`{report['permit']}`, which grants",
        f"`{report['dataset']}` (published by AlphaKlinik Berlin). The loader releases only the",
        "patients of the datasets a permit grants, to the SPE whose holder holds them (ADR-121).",
        "",
        "| Check | Result | Observed |",
        "| ----- | ------ | -------- |",
    ]
    lines += [f"| {v['check']} | {'pass' if v['passed'] else 'FAIL'} | {v['observed']} |" for v in report["verdicts"]]
    lines += ["", "| SPE | Holder | Patients | openEHR records | openEHR patients |",
              "| --- | ------ | -------- | --------------- | ---------------- |"]
    for k, s in report["spes"].items():
        if "refused" in s:
            lines.append(f"| SPE-{k} | {s['holder']} | refused | none | {s['refused']} |")
            continue
        by = ", ".join(f"{label} {n}" for label, n in s["openEHR"]["byLabel"].items())
        lines.append(f"| SPE-{k} | {s['header']['holder']} | {len(s['patients'])} | {by or 'none'} | "
                     f"{', '.join(f'`{p}`' for p in s['openEHR']['patients']) or 'none'} |")
    left = {k: v - sum(s.get("provenance", 0) for s in received(report).values()) if k == "Provenance" else v
            for k, v in report["hub"]["notExported"].items()}
    left = {k: v for k, v in left.items() if v}
    lines += ["", "openEHR-sourced nodes on the hub that no workspace receives: "
              + (", ".join(f"`{label}` {n}" for label, n in sorted(left.items())) or "none")]
    return "\n".join(lines) + "\n"


# ── the run ───────────────────────────────────────────────────────────────


def hub_facts(uri: str) -> dict:
    driver = path1.connect(uri)
    try:
        with driver.session() as s:
            found = [(str(r["k"]), r["app"]) for r in s.run(
                "MATCH (n) WHERE n.sourceSystem = 'openEHR' AND NOT n:Patient "
                "AND any(l IN labels(n) WHERE l IN $labels) "
                "RETURN coalesce(n.resourceId, n.id) AS k, EXISTS { (p:Patient)-->(n) "
                "WHERE p.sandbox = true OR p.appAccount IS NOT NULL } AS app", labels=CLINICAL)]
            left = {r["l"]: r["n"] for r in s.run(
                "MATCH (n) WHERE n.sourceSystem = 'openEHR' AND NOT n:Patient "
                "AND NOT any(l IN labels(n) WHERE l IN $labels) "
                "RETURN labels(n)[0] AS l, count(*) AS n", labels=CLINICAL)}
            omop = {r["l"]: r["n"] for r in s.run(
                "MATCH (:Patient)-[:MAPPED_TO]->(:OMOPPerson)-->(x) WHERE x.omopPath IS NULL "
                "AND any(l IN labels(x) WHERE l STARTS WITH 'OMOP') "
                "RETURN labels(x)[0] AS l, count(DISTINCT x) AS n")}
            prov = s.run("MATCH (pr:Provenance) WHERE pr.compositionUid IS NOT NULL RETURN count(pr) AS n").single()["n"]
            if prov:
                left["Provenance"] = prov
            return {"openEHRRecords": sorted(k for k, app in found if not app),
                    "appAccountRecords": sorted(k for k, app in found if app), "notExported": left,
                    "omop": dict(sorted(omop.items()))}
    finally:
        driver.close()


# The loader's CLINICAL_LABELS (services/spe-loader/src/extract.ts), read from the source.
def clinical_labels() -> list[str]:
    text = (ROOT / "services" / "spe-loader" / "src" / "extract.ts").read_text()
    block = text.split("export const CLINICAL_LABELS = [", 1)[1].split("]", 1)[0]
    return [x.strip().strip('"') for x in block.split(",") if x.strip().strip('"')]


CLINICAL: list[str] = []


REFUSED = "nothing is released"


def export(spe: str, uri: str, work: Path) -> dict:
    """The extract's text, or the loader's refusal (ADR-121). Any other failure stops the check."""
    out = work / f"spe-{spe}.jsonl"
    env = {**os.environ, "HUB_NEO4J_URI": uri, "HUB_NEO4J_USER": "neo4j", "HUB_NEO4J_PASSWORD": "unused",
           "SPE_PERMIT_ID": PERMIT}
    done = subprocess.run(["node", str(LOADER), "export", "--spe", spe, "--out", str(out),
                           "--policy-hash", "sha256:" + "0" * 64],
                          capture_output=True, text=True, env=env, check=False)
    if done.returncode != 0:
        reason = refusal(done.stderr)
        if reason:
            return {"refused": reason}
        raise SystemExit(f"spe-loader export --spe {spe}: {done.stderr.strip()[:400]}")
    return {"text": out.read_text()}


def refusal(stderr: str) -> str | None:
    """The loader's refusal line, without the stack trace, or None."""
    for line in stderr.splitlines():
        if REFUSED in line:
            return re.sub(r"^.*?\b[Ee]rror: ", "", line).strip()
    return None


def participants(uri: str) -> None:
    """The two holders, so the dataset names its publisher (register-openehr-dataset-hdcatap.cypher)."""
    driver = path1.connect(uri)
    try:
        with driver.session() as s:
            s.run("UNWIND $ps AS p MERGE (x:Participant {participantId: p.did}) SET x.name = p.name",
                  ps=[{"did": d, "name": n} for d, n in PARTICIPANTS.items()]).consume()
    finally:
        driver.close()


def grant(uri: str, status: str) -> None:
    """The access body's permit for the CDR's dataset, as /api/compliance/permits writes it."""
    driver = path1.connect(uri)
    try:
        with driver.session() as s:
            s.run("MERGE (a:HDABApproval {approvalId: $permit}) SET a.status = $status "
                  "WITH a MATCH (d:HealthDataset {datasetId: $dataset}) MERGE (a)-[:GRANTS_ACCESS_TO]->(d)",
                  permit=PERMIT, status=status, dataset=DATASET).consume()
    finally:
        driver.close()


def holder(spe: str) -> str:
    text = (ROOT / "services" / "spe-loader" / "src" / "spes.ts").read_text()
    block = text.split(f"  {spe}: {{", 1)[1]
    return block.split('holder: "', 1)[1].split('"', 1)[0]


def check(container: str) -> dict:
    CLINICAL[:] = clinical_labels()
    if not LOADER.exists():
        raise SystemExit(f"{LOADER} is missing: cd services/spe-loader && npm ci && npm run build")
    path1.guard(container)
    port = subprocess.run(["docker", "port", container, "7687"], capture_output=True, text=True, check=True)
    uri = f"bolt://{port.stdout.split()[0]}"
    path1.fresh_graph(container)
    path1.patients_only(uri, OPTED_OUT)
    path1.mark_app_account(uri)
    participants(uri)
    path1.load(uri, "neo4j", "unused")
    path1.transform(container)
    grant(uri, "APPROVED")
    report = {"optedOutPatient": OPTED_OUT, "appAccountPatient": path1.APP_ACCOUNT, "permit": PERMIT, "dataset": DATASET, "datasetHolder": HOLDER_SPE,
              "hub": hub_facts(uri), "spes": {}}
    with tempfile.TemporaryDirectory() as work:
        for spe in SPES:
            got = export(spe, uri, Path(work))
            report["spes"][spe] = ({"refused": got["refused"], "holder": holder(spe)} if "refused" in got
                                   else summarise(read_extract(got["text"])))
        grant(uri, "REVOKED")
        got = export(HOLDER_SPE, uri, Path(work))
        report["revoked"] = {"refused": got["refused"]} if "refused" in got else {"released": True}
    report["verdicts"] = verdicts(report)
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    one = sub.add_parser("check", help="export both SPEs' extracts from a throwaway hub and read them")
    one.add_argument("--container", default="openehr-path1-neo4j")
    args = parser.parse_args()
    report = check(args.container)
    REPORT.mkdir(parents=True, exist_ok=True)
    (REPORT / "spe.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    (REPORT / "spe.md").write_text(markdown(report))
    print(markdown(report))
    return 0 if all(v["passed"] for v in report["verdicts"]) else 1


if __name__ == "__main__":
    sys.exit(main())
