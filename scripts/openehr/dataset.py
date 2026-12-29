# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""The HealthDCAT-AP description of an openEHR CDR's dataset, checked (#1386 A6).

neo4j/register-openehr-dataset-hdcatap.cypher describes the records path 1
imports as a dataset of AlphaKlinik Berlin; path1.py load runs it and
register-healthdcat-ap-r9.cypher after every import. This checks the
description a researcher would get, on a throwaway Neo4j through a real
neo4j-proxy:

1. The participants, the CDR's people (one of them opted out, ADR-062, with
   the fictional demographics of the hub's samples) and path 1's import.
2. GET /catalog/datasets, the catalogue in HealthDCAT-AP Release 9 JSON-LD,
   written to scripts/openehr/report/dataset.jsonld.
3. scripts/healthdcat-ap/validate.py, the official Release 9 SHACL, on it.
4. What the description says: openEHR, FHIR and OMOP CDM as standards, the
   templates on the distribution, the people without the one who opted out.

    python3 scripts/openehr/dataset.py check

Needs the openEHR overlay with the round trip's compositions, a throwaway
Neo4j named openehr-path1* (wiped), a neo4j-proxy started against it on
--proxy (see optout.py), and pyshacl. Writes scripts/openehr/report/dataset.md.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(HERE))

import export  # noqa: E402
import path1  # noqa: E402

REPORT = HERE / "report"
JSONLD = REPORT / "dataset.jsonld"
DATASET_ID = "dataset:alphaklinik-openehr-cdr"
STANDARD = "https://hdeu-dcat.data.health.europa.eu/resource/authority/standard/"
OPTED_OUT = "patient-2000"


# ── pure helpers (unit-tested) ─────────────────────────────────────────────


def as_list(value) -> list:
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def ids(value) -> list[str]:
    return sorted(v["@id"] if isinstance(v, dict) else str(v) for v in as_list(value))


def literal(value):
    return value.get("@value") if isinstance(value, dict) else value


def number(value) -> int | None:
    """A typed literal such as {"@value": "5", "@type": "xsd:..."} as an int."""
    v = literal(value)
    return int(v) if v not in (None, "") else None


def stable(node):
    """The catalogue with its CSVW tables and columns sorted by @id: the proxy
    collects them in no set order, and JSON-LD arrays are unordered, so two
    runs then write the same file."""
    if isinstance(node, list):
        return [stable(n) for n in node]
    if not isinstance(node, dict):
        return node
    out = {k: stable(v) for k, v in node.items()}
    for key in ("csvw:table", "csvw:column"):
        if isinstance(out.get(key), list):
            out[key] = sorted(out[key], key=lambda n: str(n.get("@id", "")) if isinstance(n, dict) else str(n))
    return out


def find_dataset(catalog: dict, identifier: str) -> dict | None:
    for ds in as_list(catalog.get("dcat:dataset")):
        if literal(ds.get("dct:identifier")) == identifier or identifier in str(ds.get("@id", "")):
            return ds
    return None


def described(ds: dict) -> dict:
    """What the description says, in the terms the checks compare."""
    distributions = as_list(ds.get("dcat:distribution"))
    publisher = ds.get("dct:publisher") or {}
    return {
        "standards": [i.removeprefix(STANDARD) for i in ids(ds.get("dct:conformsTo"))],
        "templates": sorted(
            i for d in distributions for i in ids(d.get("dct:conformsTo")) if i.endswith(".opt")
        ),
        "people": number(ds.get("healthdcatap:numberOfUniqueIndividuals")),
        "minAge": number(ds.get("healthdcatap:minTypicalAge")),
        "maxAge": number(ds.get("healthdcatap:maxTypicalAge")),
        "publisher": literal((publisher.get("foaf:name") if isinstance(publisher, dict) else None)),
    }


def verdicts(seen: dict, expected: dict) -> list[dict]:
    d = seen["described"]
    checks = [
        (
            "The catalogue passes the official HealthDCAT-AP Release 9 SHACL",
            seen["shaclPassed"],
            seen["shacl"],
        ),
        (
            "It names openEHR, FHIR and OMOP CDM as the dataset's standards",
            sorted(d["standards"]) == ["FHIR", "OMOP-CDM", "OPENEHR"],
            ", ".join(d["standards"]) or "none",
        ),
        (
            "Its distribution names every openEHR template the CDR holds",
            len(d["templates"]) == expected["templates"],
            f"{len(d['templates'])} of {expected['templates']}",
        ),
        (
            "Its people are those with a record from openEHR, without the opt-out and the app account",
            d["people"] == expected["people"],
            f"{d['people']} described, {expected['people']} expected",
        ),
        (
            "The app account has records from openEHR and is not linked to the dataset",
            expected["appAccountRecords"] > 0 and expected["appAccountLinks"] == 0,
            f"{expected['appAccountRecords']} records, {expected['appAccountLinks']} links",
        ),
        (
            "Its ages come from people with a birth date",
            d["minAge"] is not None and d["maxAge"] is not None and 0 <= d["minAge"] <= d["maxAge"] <= 120,
            f"{d['minAge']} to {d['maxAge']}",
        ),
        (
            "Its publisher is the holder, AlphaKlinik Berlin",
            d["publisher"] == "AlphaKlinik Berlin",
            str(d["publisher"]),
        ),
    ]
    return [{"check": name, "passed": bool(ok), "observed": obs} for name, ok, obs in checks]


def markdown(report: dict) -> str:
    d = report["described"]
    lines = [
        "# HealthDCAT-AP description of the openEHR CDR's dataset",
        "",
        "Written by `scripts/openehr/dataset.py check` (#1386 A6). The description is",
        "what `GET /catalog/datasets` served from a graph that held the CDR's people and",
        "path 1's import: [`dataset.jsonld`](dataset.jsonld).",
        "",
        f"- Standards: {', '.join(d['standards'])}",
        f"- Templates on the distribution: {', '.join(t.rsplit('/', 1)[-1] for t in d['templates'])}",
        f"- People: {d['people']}, aged {d['minAge']} to {d['maxAge']}; `{OPTED_OUT}` opted out, "
        f"`{path1.APP_ACCOUNT}` is an app account (ADR-124)",
        f"- Publisher: {d['publisher']}",
        "",
        "| Check | Result | Observed |",
        "| ----- | ------ | -------- |",
    ]
    for v in report["verdicts"]:
        lines.append(f"| {v['check']} | {'pass' if v['passed'] else 'FAIL'} | {v['observed']} |")
    return "\n".join(lines) + "\n"


# ── the run ───────────────────────────────────────────────────────────────


def scalar(container: str, query: str) -> int:
    return int(path1.cypher_shell(container, query).split()[-1])


def check(container: str, proxy: str) -> dict:
    path1.guard(container)
    port = subprocess.run(["docker", "port", container, "7687"], capture_output=True, text=True, check=True)
    uri = f"bolt://{port.stdout.split()[0]}"
    path1.fresh_graph(container)
    path1.cypher_shell(container, file=ROOT / "neo4j" / "participant-source-init.cypher")
    # Their names, as insert-synthetic-schema-data.cypher gives them on a full seed.
    path1.cypher_shell(
        container,
        "MATCH (a:Participant {participantId: 'did:web:alpha-klinik.de:participant'}) SET a.name = 'AlphaKlinik Berlin' "
        "WITH 1 AS one MATCH (m:Participant {participantId: 'did:web:medreg.de:hdab'}) SET m.name = 'MedReg DE';",
    )
    path1.patients_only(uri, OPTED_OUT)
    path1.mark_app_account(uri)
    known = export.demographics(json.loads(export.SAMPLES.read_text()))
    driver = path1.connect(uri)
    try:
        with driver.session() as session:
            for person, fields in known.items():
                session.run("MATCH (p:Patient {id: $id}) SET p += $fields", id=person, fields=fields).consume()
    finally:
        driver.close()
    path1.load(uri, "neo4j", "unused")
    expected = {
        "templates": scalar(container, "MATCH (t:OpenEhrTemplate) RETURN count(t);"),
        "people": scalar(
            container,
            "MATCH (p:Patient) WHERE NOT p:OptedOut AND coalesce(p.sandbox, false) = false AND EXISTS { MATCH (p)--(n) WHERE n.sourceSystem = 'openEHR' } "
            "RETURN count(p);",
        ),
        "appAccountRecords": scalar(
            container,
            "MATCH (p:Patient {sandbox: true})--(n) WHERE n.sourceSystem = 'openEHR' RETURN count(DISTINCT n);",
        ),
        "appAccountLinks": scalar(
            container, "MATCH (:Patient {sandbox: true})-[r:FROM_DATASET]->() RETURN count(r);"
        ),
    }
    with urllib.request.urlopen(f"{proxy}/catalog/datasets", timeout=60) as response:
        catalog = stable(json.loads(response.read()))
    REPORT.mkdir(parents=True, exist_ok=True)
    JSONLD.write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + "\n")
    run = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "healthdcat-ap" / "validate.py"), str(JSONLD)],
        capture_output=True,
        text=True,
    )
    lines = (run.stdout + run.stderr).strip().splitlines()
    # The validator's own verdict on Release 9, the second of its two stages.
    stage = next((line for line in lines if line.startswith("2. ")), lines[-1] if lines else "")
    ds = find_dataset(catalog, DATASET_ID)
    if ds is None:
        raise SystemExit(f"{DATASET_ID} is not in the catalogue")
    seen = {"shaclPassed": run.returncode == 0, "shacl": stage[:200], "described": described(ds)}
    report = {**seen, "expected": expected}
    report["verdicts"] = verdicts(seen, expected)
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    one = sub.add_parser("check", help="describe, serve and validate on a throwaway Neo4j")
    one.add_argument("--container", default="openehr-path1-neo4j")
    one.add_argument("--proxy", default="http://127.0.0.1:9190")
    args = parser.parse_args()
    report = check(args.container, args.proxy)
    (REPORT / "dataset.md").write_text(markdown(report))
    print(markdown(report))
    return 0 if all(v["passed"] for v in report["verdicts"]) else 1


if __name__ == "__main__":
    sys.exit(main())
