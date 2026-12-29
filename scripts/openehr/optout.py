# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Opt-out black-box test for an openEHR source (#1386 A5, Art. 71, ADR-062).

A person who objected to secondary use must be absent from what the hub
serves for research, also when their record came from an openEHR CDR. The
test looks from outside, at two places:

1. The CDR. openEHR's own signal is `EHR_STATUS.is_queryable`: false means
   the EHR should be left out of population queries. The test sets it on the
   opted-out person's EHR in EHRbase, asks whether the AQL path 1 runs still
   returns that EHR's compositions, and sets it back. EHRbase is expected to
   return them: the flag is advice to whoever writes the query, so the
   exporting side has to filter.
2. The hub. Path 1 imports every composition into a throwaway Neo4j, with the
   person opted out at the hub (ADR-062's label), and the transform takes it
   into L4. A neo4j-proxy started against that Neo4j is then asked what a
   researcher would ask: the OMOP cohort figures, the person's OMOP timeline
   and their FHIR `$everything`, and the same for a person who did not opt
   out. The opted-out person must be in none of the answers, and the other
   one in all of them.

Needs the openEHR overlay (docker-compose.openehr.yml) with the round trip's
compositions, a throwaway Neo4j named openehr-path1* (this test wipes it, as
path1.py compare does), and the proxy listening on --proxy:

    docker run -d --name openehr-path1-neo4j -p 127.0.0.1::7687 -e NEO4J_AUTH=none \\
      -e 'NEO4J_PLUGINS=["apoc"]' neo4j:5.26.35-community
    (cd services/neo4j-proxy && npm ci && npm run build:rules && \\
      PORT=9190 NEO4J_URI=bolt://$(docker port openehr-path1-neo4j 7687) npx tsx src/index.ts) &
    python3 scripts/openehr/optout.py

Writes scripts/openehr/report/optout.{json,md}; exit 1 when the hub serves
the opted-out person anywhere.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import path1  # noqa: E402
import roundtrip  # noqa: E402

REPORT = HERE / "report"


# ── pure helpers (unit-tested) ─────────────────────────────────────────────


def verdicts(observed: dict) -> list[dict]:
    """What the hub must and must not serve, each with what it did."""
    hub = observed["hub"]
    raw, proxy = hub["raw"], hub["proxy"]
    checks = [
        (
            "Cohort figures leave out the opted-out person's conditions",
            proxy["conditionTotal"] == raw["conditions"] - raw["optedOutConditions"],
            f"proxy {proxy['conditionTotal']}, graph {raw['conditions']} of which"
            f" {raw['optedOutConditions']} opted out",
        ),
        (
            "Cohort figures leave out the opted-out person",
            proxy["personTotal"] == raw["persons"] - raw["optedOutPersons"],
            f"proxy {proxy['personTotal']}, graph {raw['persons']} of which {raw['optedOutPersons']} opted out",
        ),
        (
            "The opted-out person's OMOP timeline is not found",
            proxy["optedOutTimeline"] == 404,
            f"HTTP {proxy['optedOutTimeline']}",
        ),
        (
            "The opted-out person's FHIR $everything is not found",
            proxy["optedOutEverything"] == 404,
            f"HTTP {proxy['optedOutEverything']}",
        ),
        (
            "The other person's OMOP timeline is served",
            proxy["controlTimeline"] == 200,
            f"HTTP {proxy['controlTimeline']}",
        ),
        (
            "The other person's FHIR $everything is served",
            proxy["controlEverything"] == 200,
            f"HTTP {proxy['controlEverything']}",
        ),
        (
            "The opted-out person's records came in through openEHR",
            raw["optedOutFromOpenEhr"] > 0,
            f"{raw['optedOutFromOpenEhr']} L3 records with sourceSystem openEHR and OptedOut",
        ),
        (
            "The app account's openEHR records are kept out of OMOP (ADR-124)",
            raw["appAccountExcluded"] > 0 and raw["appAccountPersons"] == 0,
            f"{raw['appAccountExcluded']} records marked 'app account', {raw['appAccountPersons']} OMOP persons",
        ),
    ]
    return [{"check": name, "passed": bool(ok), "observed": seen} for name, ok, seen in checks]


def markdown(report: dict) -> str:
    cdr = report["cdr"]
    lines = [
        "# Opt-out black-box test, openEHR source",
        "",
        "Written by `scripts/openehr/optout.py` (#1386 A5, Art. 71, ADR-062).",
        f"Opted out: `{report['optedOut']}`. Control: `{report['control']}`. App account: `{path1.APP_ACCOUNT}`.",
        "",
        "## The CDR (EHRbase 2.40.0)",
        "",
        f"With `EHR_STATUS.is_queryable` set to false on the opted-out person's EHR, the AQL",
        f"path 1 runs still listed {cdr['listedWhileNotQueryable']} of their"
        f" {cdr['listedBefore']} composition(s), and the composition itself answered HTTP"
        f" {cdr['compositionWhileNotQueryable']}. The flag was set back to"
        f" {str(cdr['restored']).lower()} afterwards.",
        "",
        "EHRbase does not apply the flag to a query; the exporting side has to.",
        "",
        "## The hub (neo4j-proxy against the imported graph)",
        "",
        "| Check | Result | Observed |",
        "| ----- | ------ | -------- |",
    ]
    for v in report["verdicts"]:
        lines.append(f"| {v['check']} | {'pass' if v['passed'] else 'FAIL'} | {v['observed']} |")
    return "\n".join(lines) + "\n"


# ── the two sides ─────────────────────────────────────────────────────────


def cdr_check(subject: str) -> dict:
    """Set is_queryable false on the subject's EHR, look, and set it back."""
    before = [c for c in path1.compositions() if c["subject"] == subject]
    if not before:
        raise SystemExit(f"no composition of {subject} in EHRbase: run scripts/openehr/roundtrip.py first")
    ehr, uid = before[0]["ehrId"], before[0]["uid"]
    url = f"{roundtrip.EHRBASE}/ehr/{ehr}/ehr_status"
    accept = {"Accept": "application/json"}
    status, raw, _ = roundtrip.http("GET", url, auth=True, headers=accept)
    if status != 200:
        raise SystemExit(f"ehr_status: HTTP {status}")
    current = json.loads(raw)
    original = bool(current.get("is_queryable", True))

    def put(queryable: bool, base: dict) -> dict:
        body = {**base, "is_queryable": queryable}
        code, answer, _ = roundtrip.http(
            "PUT",
            url,
            body=body,
            auth=True,
            headers={**accept, "Prefer": "return=representation", "If-Match": base["uid"]["value"]},
        )
        if code >= 300:
            raise SystemExit(f"ehr_status update: HTTP {code} {answer[:200]!r}")
        return json.loads(answer)

    changed = put(False, current)
    try:
        listed = [c for c in path1.compositions() if c["subject"] == subject]
        code, _, _ = roundtrip.http("GET", f"{roundtrip.EHRBASE}/ehr/{ehr}/composition/{uid}", auth=True, headers=accept)
    finally:
        restored = put(original, changed)
    return {
        "listedBefore": len(before),
        "listedWhileNotQueryable": len(listed),
        "compositionWhileNotQueryable": code,
        "restored": bool(restored.get("is_queryable")),
    }


def call(method: str, url: str, body: dict | None = None) -> tuple[int, dict]:
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.status, json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as error:
        return error.code, {}


def scalar(container: str, query: str) -> int:
    out = subprocess.run(
        ["docker", "exec", "-i", container, "cypher-shell", "--format", "plain"],
        input=query,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split()
    return int(out[-1])


def person_id(container: str, patient: str) -> int:
    return scalar(
        container,
        f"MATCH (:Patient {{id: '{patient}'}})-[:MAPPED_TO]->(op:OMOPPerson) RETURN op.personId;",
    )


def hub_check(container: str, proxy: str, opted_out: str, control: str) -> dict:
    path1.guard(container)
    port = subprocess.run(
        ["docker", "port", container, "7687"], capture_output=True, text=True, check=True
    ).stdout.split()[0]
    uri = f"bolt://{port}"
    path1.fresh_graph(container)
    path1.patients_only(uri, opted_out)
    path1.mark_app_account(uri)
    path1.load(uri, "neo4j", "unused")
    path1.transform(container)
    raw = {
        "conditions": scalar(container, "MATCH (c:OMOPConditionOccurrence) RETURN count(c);"),
        "optedOutConditions": scalar(container, "MATCH (c:OMOPConditionOccurrence:OptedOut) RETURN count(c);"),
        "persons": scalar(container, "MATCH (p:OMOPPerson) RETURN count(p);"),
        "optedOutPersons": scalar(container, "MATCH (p:OMOPPerson:OptedOut) RETURN count(p);"),
        "optedOutFromOpenEhr": scalar(
            container, "MATCH (n:OptedOut) WHERE n.sourceSystem = 'openEHR' RETURN count(n);"
        ),
        "appAccountExcluded": scalar(
            container,
            "MATCH (:Patient {sandbox: true})-->(n) WHERE n.sourceSystem = 'openEHR' "
            "AND n.omopExcluded = 'app account' RETURN count(DISTINCT n);",
        ),
        "appAccountPersons": scalar(
            container, "MATCH (:Patient {sandbox: true})-[:MAPPED_TO]->(op:OMOPPerson) RETURN count(op);"
        ),
    }
    _, by_concept = call("POST", f"{proxy}/omop/cohort", {"groupBy": "concept", "limit": 500})
    _, by_gender = call("POST", f"{proxy}/omop/cohort", {"groupBy": "gender", "limit": 500})
    out_pid, control_pid = person_id(container, opted_out), person_id(container, control)
    return {
        "raw": raw,
        "proxy": {
            "conditionTotal": by_concept.get("total"),
            "personTotal": by_gender.get("total"),
            "optedOutTimeline": call("GET", f"{proxy}/omop/person/{out_pid}/timeline")[0],
            "controlTimeline": call("GET", f"{proxy}/omop/person/{control_pid}/timeline")[0],
            "optedOutEverything": call("GET", f"{proxy}/fhir/Patient/{opted_out}/$everything")[0],
            "controlEverything": call("GET", f"{proxy}/fhir/Patient/{control}/$everything")[0],
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--container", default="openehr-path1-neo4j")
    parser.add_argument("--proxy", default="http://127.0.0.1:9190")
    parser.add_argument("--opted-out", default="patient-2000")
    parser.add_argument("--control", default="fhir-pat-1002")
    args = parser.parse_args()
    status, health = call("GET", f"{args.proxy}/health")
    if status != 200:
        raise SystemExit(f"no proxy at {args.proxy}: start one against the throwaway Neo4j (see --help)")
    if port_of(args.container) not in str(health.get("neo4j", "")):
        raise SystemExit(f"the proxy at {args.proxy} reads {health.get('neo4j')}, not {args.container}")
    report = {"optedOut": args.opted_out, "control": args.control, "cdr": cdr_check(args.opted_out)}
    report["hub"] = hub_check(args.container, args.proxy, args.opted_out, args.control)
    report["verdicts"] = verdicts(report)
    REPORT.mkdir(parents=True, exist_ok=True)
    (REPORT / "optout.json").write_text(json.dumps(report, indent=2) + "\n")
    (REPORT / "optout.md").write_text(markdown(report))
    print(markdown(report))
    return 0 if all(v["passed"] for v in report["verdicts"]) else 1


def port_of(container: str) -> str:
    return subprocess.run(
        ["docker", "port", container, "7687"], capture_output=True, text=True, check=True
    ).stdout.split()[0]


if __name__ == "__main__":
    sys.exit(main())
