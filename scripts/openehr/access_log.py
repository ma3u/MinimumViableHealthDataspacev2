# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""The Art. 9 access log for a record kept in an openEHR CDR (#1386 A5).

A person has the right to know who accessed their electronic health data
(EHDS Art. 9). For a record the hub takes from an openEHR CDR, two kinds of
access reach the person's hash-chained audit trail (the neo4j-proxy's
"record" chain, ADR-045 plane 2):

- Writes at the holder. EHRbase keeps an AUDIT_DETAILS per composition
  version: who committed it, when, at which system, and whether it created,
  changed or deleted it. `copy` reads the revision history of every
  composition and appends each version as a `cdr-commit` AuditEvent, keyed on
  the version uid, so copying again appends nothing.
- The hub's reads. EHRbase 2.40.0 records no read, so the hub records its
  own: path 1 appends a `cdr-read` AuditEvent before it reads each
  composition (path1.py load --audit-proxy), and reads nothing more when the
  record cannot be written (fail closed, as ADR-045 decides for queries).

No health data reaches the chain: the person is the hub's record id, the
document the composition's version uid and template id, the committer the
CDR's user id.

    python3 scripts/openehr/access_log.py copy --proxy http://localhost:9090
    python3 scripts/openehr/access_log.py check     # throwaway Neo4j + proxy

`check` runs both on the throwaway Neo4j openehr-path1* (it wipes it, as
path1.py compare does) through a neo4j-proxy started against it, copies
twice, verifies the chain and writes scripts/openehr/report/access-log.{json,md}.
The proxy takes AUDIT_CALLBACK_TOKEN when it was started with one.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(HERE))

import path1  # noqa: E402
import roundtrip  # noqa: E402

REPORT = HERE / "report"
VERSION_SYSTEM = "https://ehds.mabu.red/fhir/sid/openehr-version"
READER = "mvhd-openehr-path1"


# ── pure helpers (unit-tested) ─────────────────────────────────────────────


def committer_of(audit: dict) -> str:
    """The CDR's id for whoever committed: an identifier, else the party ref."""
    committer = audit.get("committer") or {}
    for identifier in committer.get("identifiers") or []:
        if identifier.get("id"):
            return identifier["id"]
    ref = ((committer.get("external_ref") or {}).get("id") or {}).get("value")
    return ref or committer.get("name") or "unknown"


def commit_events(composition: dict, history: dict) -> list[dict]:
    """One cdr-commit per version in a REVISION_HISTORY. The first audit of
    a version is its commit; further ones are attestations."""
    events = []
    for item in history.get("items", []):
        audits = item.get("audits") or []
        if not audits:
            continue
        audit = audits[0]
        events.append(
            {
                "event": "cdr-commit",
                "outcome": "success",
                "patientId": composition["subject"],
                "actorId": committer_of(audit),
                "actorRole": "DATA_HOLDER",
                "documentId": f"{VERSION_SYSTEM}|{item['version_id']['value']}",
                "documentType": composition["templateId"],
                "occurred": audit["time_committed"]["value"],
                "changeType": audit["change_type"]["defining_code"]["code_string"],
                "sourceSystem": audit.get("system_id") or path1.system_of(item["version_id"]["value"]),
            }
        )
    return events


def read_event(composition: dict, at: str) -> dict:
    """The hub reading one composition, as path 1 does."""
    return {
        "event": "cdr-read",
        "outcome": "success",
        "patientId": composition["subject"],
        "actorId": READER,
        "actorRole": "SYSTEM",
        "documentId": f"{VERSION_SYSTEM}|{composition['uid']}",
        "documentType": composition["templateId"],
        "occurred": at,
        "sourceSystem": path1.system_of(composition["uid"]),
    }


def per_person(events: list[dict]) -> dict[str, Counter]:
    """How many events of each kind each person's chain received."""
    out: dict[str, Counter] = {}
    for e in events:
        out.setdefault(e["patientId"], Counter())[e["event"]] += 1
    return {k: out[k] for k in sorted(out)}


def markdown(report: dict) -> str:
    lines = [
        "# Art. 9 access log from an openEHR CDR",
        "",
        "Written by `scripts/openehr/access_log.py check` (#1386 A5, EHDS Art. 9, ADR-045).",
        "",
        "| Person | Writes copied from the CDR | Reads by the hub |",
        "| ------ | -------------------------- | ---------------- |",
    ]
    for person, kinds in report["perPerson"].items():
        lines.append(f"| `{person}` | {kinds.get('cdr-commit', 0)} | {kinds.get('cdr-read', 0)} |")
    lines += [
        "",
        "| Check | Result | Observed |",
        "| ----- | ------ | -------- |",
    ]
    for v in report["verdicts"]:
        lines.append(f"| {v['check']} | {'pass' if v['passed'] else 'FAIL'} | {v['observed']} |")
    lines += [
        "",
        "EHRbase 2.40.0 records commits (AUDIT_DETAILS per version) and no reads: a",
        "client that reads a composition over the REST API or AQL leaves no trace in",
        "the CDR. The hub's own reads are on the chain because path 1 records them;",
        "anyone else's are not, and cannot be derived.",
    ]
    return "\n".join(lines) + "\n"


def verdicts(observed: dict) -> list[dict]:
    checks = [
        (
            "Every version in the CDR is on the chain as a cdr-commit",
            observed["commitsAppended"] == observed["versionsInCdr"],
            f"{observed['commitsAppended']} appended, {observed['versionsInCdr']} versions in the CDR",
        ),
        (
            "Copying again appends nothing",
            observed["secondCopyAppended"] == 0,
            f"{observed['secondCopyAppended']} appended by the second copy",
        ),
        (
            "Every read of path 1 is on the chain as a cdr-read",
            observed["readsAppended"] == observed["compositionsRead"],
            f"{observed['readsAppended']} appended, {observed['compositionsRead']} compositions read",
        ),
        (
            "The record chain verifies",
            observed["chainVerified"],
            observed["chainCheck"],
        ),
        (
            "No name or clinical value is on the chain",
            observed["probes"] > 0 and not observed["leaks"],
            ", ".join(observed["leaks"]) or f"none of {observed['probes']} names and values found",
        ),
    ]
    return [{"check": name, "passed": bool(ok), "observed": seen} for name, ok, seen in checks]


# ── the CDR and the proxy ─────────────────────────────────────────────────


def history(composition: dict) -> dict:
    versioned = composition["uid"].split("::")[0]
    status, raw, _ = roundtrip.http(
        "GET",
        f"{roundtrip.EHRBASE}/ehr/{composition['ehrId']}/versioned_composition/{versioned}/revision_history",
        auth=True,
        headers={"Accept": "application/json"},
    )
    if status != 200:
        raise roundtrip.StepError(f"revision history {versioned}: HTTP {status}")
    return json.loads(raw)


def post(proxy: str, event: dict) -> dict:
    headers = {"Content-Type": "application/json"}
    token = os.environ.get("AUDIT_CALLBACK_TOKEN", "")
    if token:
        headers["X-Audit-Token"] = token
    request = urllib.request.Request(
        f"{proxy}/audit/record", data=json.dumps(event).encode(), method="POST", headers=headers
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.loads(response.read())
    except urllib.error.HTTPError as error:
        raise roundtrip.StepError(f"/audit/record: HTTP {error.code} {error.read()[:200]!r}") from error


def copy(proxy: str) -> list[dict]:
    """Append every commit of every composition; returns the events sent."""
    sent = []
    for composition in path1.compositions():
        for event in commit_events(composition, history(composition)):
            post(proxy, event)
            sent.append(event)
    return sent


def recorder(proxy: str, log: list | None = None):
    """A before_read for path1.load: records the read, or raises."""

    def before_read(composition: dict) -> None:
        at = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        event = read_event(composition, at)
        post(proxy, event)
        if log is not None:
            log.append(event)

    return before_read


def chain_head(proxy: str) -> int:
    url = f"{proxy}/audit/chains/record/events?limit=1"
    token = os.environ.get("AUDIT_CALLBACK_TOKEN", "")
    request = urllib.request.Request(url, headers={"X-Audit-Token": token} if token else {})
    with urllib.request.urlopen(request, timeout=30) as response:
        body = json.loads(response.read())
    return max((e["seq"] for e in body), default=0)


def verify(container: str) -> tuple[bool, str]:
    """verify-audit-chain.ts against the throwaway Neo4j."""
    port = subprocess.run(["docker", "port", container, "7687"], capture_output=True, text=True, check=True)
    env = {**os.environ, "NEO4J_URI": f"bolt://{port.stdout.split()[0]}", "NEO4J_USER": "neo4j", "NEO4J_PASSWORD": "unused"}
    run = subprocess.run(
        ["npx", "tsx", "src/cli/verify-audit-chain.ts", "record"],
        cwd=ROOT / "services" / "neo4j-proxy",
        capture_output=True,
        text=True,
        env=env,
    )
    last = (run.stdout.strip().splitlines() or run.stderr.strip().splitlines() or [""])[-1]
    return run.returncode == 0, last[:200]


def leaks(container: str) -> tuple[int, list[str]]:
    """Names and values of the imported records, searched for on the chain:
    how many were searched, and which were found."""
    probe = path1.cypher_shell(
        container,
        "MATCH (p:Patient) UNWIND [p.name, p.birthDate] AS v WITH v WHERE v IS NOT NULL RETURN toString(v) AS v "
        "UNION MATCH (n) WHERE n.sourceSystem = 'openEHR' "
        "UNWIND [n.display, n.code, toString(n.valueQuantity)] AS v WITH v WHERE v IS NOT NULL RETURN v;",
    )
    values = {v.strip().strip('"') for v in probe.splitlines()[1:] if len(v.strip().strip('"')) > 3}
    chain = path1.cypher_shell(container, "MATCH (a:AuditEvent) RETURN a.resource;")
    return len(values), sorted(v for v in values if v in chain)


def check(container: str, proxy: str) -> dict:
    path1.guard(container)
    port = subprocess.run(["docker", "port", container, "7687"], capture_output=True, text=True, check=True)
    uri = f"bolt://{port.stdout.split()[0]}"
    path1.fresh_graph(container)
    path1.patients_only(uri, "patient-2000")
    start = chain_head(proxy)
    first = copy(proxy)
    after_first = chain_head(proxy)
    copy(proxy)
    after_second = chain_head(proxy)
    reads: list[dict] = []
    imports = path1.load(uri, "neo4j", "unused", recorder(proxy, reads))
    after_reads = chain_head(proxy)
    ok, line = verify(container)
    probes, found = leaks(container)
    observed = {
        "versionsInCdr": len(first),
        "commitsAppended": after_first - start,
        "secondCopyAppended": after_second - after_first,
        "compositionsRead": len(imports),
        "readsAppended": after_reads - after_second,
        "chainVerified": ok,
        "chainCheck": line.split(", head ")[0],
        "probes": probes,
        "leaks": found,
    }
    return {
        "observed": observed,
        "perPerson": {k: dict(v) for k, v in per_person(first + reads).items()},
        "verdicts": verdicts(observed),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    one = sub.add_parser("copy", help="append the CDR's commits to the record chain")
    one.add_argument("--proxy", default="http://localhost:9090")
    many = sub.add_parser("check", help="copy twice and import with reads recorded, on a throwaway Neo4j")
    many.add_argument("--container", default="openehr-path1-neo4j")
    many.add_argument("--proxy", default="http://127.0.0.1:9190")
    args = parser.parse_args()
    if args.command == "copy":
        sent = copy(args.proxy)
        print(json.dumps({k: dict(v) for k, v in per_person(sent).items()}, indent=2))
        return 0
    report = check(args.container, args.proxy)
    REPORT.mkdir(parents=True, exist_ok=True)
    (REPORT / "access-log.json").write_text(json.dumps(report, indent=2) + "\n")
    (REPORT / "access-log.md").write_text(markdown(report))
    print(markdown(report))
    return 0 if all(v["passed"] for v in report["verdicts"]) else 1


if __name__ == "__main__":
    sys.exit(main())
