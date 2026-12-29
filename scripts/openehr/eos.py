# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Eos exports only the EHRs that may go to research (#1386 A6, Art. 71, ADR-062).

Eos converts what it is asked to. Its bare calls ask for everything: `POST
/person` reads every EHR id from the CDR (`SELECT e/ehr_id/value FROM EHR
e`), `POST /ehr` converts every EHR that has a person, and neither looks at
`EHR_STATUS.is_queryable` (A5 found that EHRbase does not either). So the
filter sits in front of Eos, and Eos is never called bare:

- the opted-out patients come from the hub's graph, the `OptedOut` label
  (ADR-062), matched on the EHR's subject;
- the Klarbefund app accounts come from the same graph (`sandbox` or
  `appAccount`): they never reach OMOP, on this path either (ADR-124);
- an EHR the CDR marks not queryable (`is_queryable` false) is left out too;
- Eos gets the rest as `{"ehrIds": [...]}` on `/person` and `/ehr`;
- `purge` takes a person who was exported before opting out back out of the
  OMOP database: every row with their person_id, their person row and their
  EHR mapping.

    python3 scripts/openehr/eos.py check     # on the overlay and a throwaway Neo4j

check wipes the Neo4j it is given (only a container named openehr-path1*),
sets `is_queryable` false on one EHR for the run and sets it back, and writes
scripts/openehr/report/eos.{json,md}.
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
import vocabulary  # noqa: E402

REPORT = HERE / "report"
OPTED_OUT = "patient-2000"
NOT_QUERYABLE = "fhir-pat-1002"
APP_ACCOUNT = path1.APP_ACCOUNT
OPTED_OUT_REASON = "opted out at the hub"
APP_ACCOUNT_REASON = "app account at the hub"

EHRS_AQL = (
    "SELECT e/ehr_id/value, e/ehr_status/subject/external_ref/id/value,"
    " e/ehr_status/subject/external_ref/namespace, e/ehr_status/is_queryable FROM EHR e"
)
# Tables Eos writes per person that have no person_id column of their own.
LAST = ["visit_detail", "visit_occurrence", "ehr_to_person", "person"]


# ── pure helpers (unit-tested) ─────────────────────────────────────────────


def eligible(ehrs: list[dict], barred: dict[str, str]) -> tuple[list[str], dict[str, str]]:
    """The EHR ids Eos may export, and why each other one is left out.
    `barred` is {subject: reason}, from the hub (barred_in)."""
    sent, left = [], {}
    for e in sorted(ehrs, key=lambda e: e["ehrId"]):
        if e["subject"] in barred:
            left[e["ehrId"]] = barred[e["subject"]]
        elif e.get("queryable") is False:
            left[e["ehrId"]] = "not queryable in the CDR"
        else:
            sent.append(e["ehrId"])
    return sent, left


def purge_sql(tables: list[str], ehr_ids: list[str]) -> str:
    """Delete every row of the persons these EHRs map to, children first."""
    if not ehr_ids:
        return ""
    quoted = ", ".join("'" + e.replace("'", "''") + "'" for e in ehr_ids)
    persons = f"(SELECT person_id FROM ehr_to_person WHERE ehr_id IN ({quoted}))"
    children = sorted(t for t in tables if t not in LAST)
    children += [t for t in ("visit_detail", "visit_occurrence") if t in tables]
    lines = ["BEGIN;", f"CREATE TEMP TABLE gone ON COMMIT DROP AS {persons};"]
    lines += [f"DELETE FROM {t} WHERE person_id IN (SELECT person_id FROM gone);" for t in children]
    lines += [f"DELETE FROM ehr_to_person WHERE ehr_id IN ({quoted});"]
    if "person" in tables:
        lines += ["DELETE FROM person WHERE person_id IN (SELECT person_id FROM gone);"]
    lines += ["COMMIT;"]
    return "\n".join(lines) + "\n"


def per_ehr(rows: list[dict]) -> dict[str, dict[str, int]]:
    """{ehr id: {table: rows}} from (ehr, tbl, n) rows, zero counts dropped."""
    out: dict[str, dict[str, int]] = {}
    for r in rows:
        if r["n"]:
            out.setdefault(r["ehr"], {})[r["tbl"]] = r["n"]
    return out


def verdicts(report: dict) -> list[dict]:
    left = report["export"]["leftOut"]
    base, after_purge, export = report["baseline"], report["afterPurge"], report["afterExport"]
    purged = report["purged"]
    kept = {e: c for e, c in base.items() if e not in purged}
    sent = report["export"]["sent"]
    checks = [
        ("Eos is sent no EHR of an opted-out patient",
         all(e not in sent for e, why in left.items() if why == OPTED_OUT_REASON) and
         OPTED_OUT_REASON in left.values(),
         f"{sum(1 for w in left.values() if w == OPTED_OUT_REASON)} left out, {len(sent)} sent"),
        ("Eos is sent no EHR of an app account",
         all(e not in sent for e, why in left.items() if why == APP_ACCOUNT_REASON) and
         APP_ACCOUNT_REASON in left.values(),
         f"{sum(1 for w in left.values() if w == APP_ACCOUNT_REASON)} left out"),
        ("Eos is sent no EHR the CDR marks not queryable",
         "not queryable in the CDR" in left.values() and all(e not in sent for e in left),
         f"{sum(1 for w in left.values() if w == 'not queryable in the CDR')} left out"),
        ("purge removes every row of a person who should not have been exported",
         all(e not in after_purge for e in purged) and report["orphansAfterPurge"] == 0,
         f"{sum(sum(base.get(e, {}).values()) for e in purged)} rows before, "
         f"{sum(sum(after_purge.get(e, {}).values()) for e in purged)} after, {report['orphansAfterPurge']} orphans"),
        ("purge leaves everyone else as they were", {e: c for e, c in after_purge.items()} == kept,
         f"{len(kept)} EHRs compared"),
        ("After the export, no row for a left-out EHR", all(e not in export for e in left),
         f"{len(left)} left out, {sum(sum(export.get(e, {}).values()) for e in left)} rows"),
        ("Every sent EHR converts as in a full run", {e: export.get(e, {}) for e in sent} == {e: base.get(e, {}) for e in sent},
         f"{sum(sum(export.get(e, {}).values()) for e in sent)} rows for {len(sent)} EHRs"),
        ("The CDR's flag is set back", report["queryableRestored"], "is_queryable true again"),
    ]
    return [{"check": n, "passed": bool(ok), "observed": o} for n, ok, o in checks]


def markdown(report: dict) -> str:
    lines = [
        "# Eos exports only the EHRs that may go to research",
        "",
        "Written by `scripts/openehr/eos.py check` (#1386 A6, Art. 71, ADR-062, ADR-124). At the hub",
        f"`{report['optedOutPatient']}` opted out and `{report['appAccountPatient']}` is an app account; the CDR",
        f"marked `{report['notQueryablePatient']}`'s EHR not queryable for the run. A full Eos run is the baseline.",
        "",
        "| Check | Result | Observed |",
        "| ----- | ------ | -------- |",
    ]
    lines += [f"| {v['check']} | {'pass' if v['passed'] else 'FAIL'} | {v['observed']} |" for v in report["verdicts"]]
    lines += ["", "| EHR of | Full run | After purge | Export |", "| ------ | -------- | ----------- | ------ |"]
    for ehr, who in sorted(report["subjects"].items(), key=lambda x: x[1]):
        def total(counts):
            return sum(counts.get(ehr, {}).values())
        lines.append(f"| `{who}` | {total(report['baseline'])} | {total(report['afterPurge'])} | {total(report['afterExport'])} |")
    return "\n".join(lines) + "\n"


# ── the CDR, Eos and omop-db ──────────────────────────────────────────────


def ehrs() -> list[dict]:
    status, raw, _ = roundtrip.http("POST", f"{roundtrip.EHRBASE}/query/aql", body={"q": EHRS_AQL},
                                    auth=True, headers={"Accept": "application/json"})
    if status != 200:
        raise SystemExit(f"AQL: HTTP {status} {raw[:300]!r}")
    return [{"ehrId": e, "subject": s, "queryable": q}
            for e, s, ns, q in json.loads(raw).get("rows", []) if ns == path1.SUBJECT_NAMESPACE]


def barred_in(uri: str) -> dict[str, str]:
    """{patient id: why} for everyone the hub keeps out of its research layer."""
    driver = path1.connect(uri)
    try:
        with driver.session() as s:
            out = {r["id"]: APP_ACCOUNT_REASON for r in s.run(
                "MATCH (p:Patient) WHERE p.sandbox = true OR p.appAccount IS NOT NULL RETURN p.id AS id")}
            out.update({r["id"]: OPTED_OUT_REASON for r in s.run("MATCH (p:Patient:OptedOut) RETURN p.id AS id")})
            return out
    finally:
        driver.close()


def tables(container: str = vocabulary.OMOP_DB) -> list[str]:
    out = vocabulary.psql("SELECT table_name FROM information_schema.columns WHERE table_schema = 'public'"
                          " AND column_name = 'person_id' ORDER BY 1;", container)
    return [t for t in out.split() if t]


def counts(container: str = vocabulary.OMOP_DB) -> dict[str, dict[str, int]]:
    parts = [f"SELECT m.ehr_id AS ehr, '{t}' AS tbl, count(x.*) AS n FROM ehr_to_person m"
             f" LEFT JOIN {t} x ON x.person_id = m.person_id GROUP BY m.ehr_id"
             for t in tables(container) if t != "ehr_to_person"]
    out = vocabulary.psql(f"SELECT coalesce(json_agg(r), '[]') FROM ({' UNION ALL '.join(parts)}) r;", container)
    return per_ehr(json.loads(out or "[]"))


def orphans(container: str = vocabulary.OMOP_DB) -> int:
    """Rows whose person has no EHR mapping any more."""
    parts = [f"SELECT count(*) FROM {t} WHERE person_id NOT IN (SELECT person_id FROM ehr_to_person)"
             for t in tables(container) if t != "ehr_to_person"]
    out = vocabulary.psql(f"SELECT {' + '.join('(' + p + ')' for p in parts)};", container)
    return int(out.strip() or 0)


def purge(ehr_ids: list[str], container: str = vocabulary.OMOP_DB) -> None:
    script = purge_sql(tables(container), ehr_ids)
    if script:
        vocabulary.psql("", container, stdin=script)


def post(path: str, ehr_ids: list[str], url: str = vocabulary.EOS_URL) -> int:
    request = urllib.request.Request(f"{url}{path}", data=json.dumps({"ehrIds": ehr_ids}).encode(),
                                     headers={"Content-Type": "application/json", "Accept": "application/json"},
                                     method="POST")
    try:
        with urllib.request.urlopen(request, timeout=600) as answer:  # noqa: S310 (localhost)
            return answer.status
    except urllib.error.HTTPError as e:
        return e.code


def export(uri: str, container: str = vocabulary.OMOP_DB) -> dict:
    """Empty omop-db's clinical tables, then convert only the eligible EHRs."""
    sent, left = eligible(ehrs(), barred_in(uri))
    vocabulary.reset(container)
    vocabulary.restart_eos()
    result = {"sent": sent, "leftOut": left, "person": None, "ehr": None}
    if sent:
        result["person"] = post("/person", sent)
        result["ehr"] = post("/ehr", sent)
        if result["person"] != 200 or result["ehr"] != 200:
            raise SystemExit(f"Eos: /person {result['person']}, /ehr {result['ehr']}")
    return result


def set_queryable(subject: str, queryable: bool) -> bool:
    """Set is_queryable on the subject's EHR; returns what it was."""
    found = [e for e in ehrs() if e["subject"] == subject]
    if not found:
        raise SystemExit(f"no EHR of {subject} in EHRbase: run scripts/openehr/roundtrip.py first")
    url = f"{roundtrip.EHRBASE}/ehr/{found[0]['ehrId']}/ehr_status"
    accept = {"Accept": "application/json"}
    status, raw, _ = roundtrip.http("GET", url, auth=True, headers=accept)
    if status != 200:
        raise SystemExit(f"ehr_status: HTTP {status}")
    current = json.loads(raw)
    code, answer, _ = roundtrip.http("PUT", url, body={**current, "is_queryable": queryable}, auth=True,
                                     headers={**accept, "Prefer": "return=representation",
                                              "If-Match": current["uid"]["value"]})
    if code >= 300:
        raise SystemExit(f"ehr_status update: HTTP {code} {answer[:200]!r}")
    return bool(current.get("is_queryable", True))


def check(container: str) -> dict:
    path1.guard(container)
    port = subprocess.run(["docker", "port", container, "7687"], capture_output=True, text=True, check=True)
    uri = f"bolt://{port.stdout.split()[0]}"
    path1.fresh_graph(container)
    path1.patients_only(uri, OPTED_OUT)
    path1.mark_app_account(uri)
    vocabulary.load(vocabulary.read_manifest())
    all_ehrs = ehrs()
    subjects = {e["ehrId"]: e["subject"] for e in all_ehrs}

    # The baseline: everything, the way the bare calls would do it.
    vocabulary.reset()
    vocabulary.restart_eos()
    every = sorted(subjects)
    if post("/person", every) != 200 or post("/ehr", every) != 200:
        raise SystemExit("Eos: the full run failed")
    baseline = counts()

    purged = sorted(e for e, s in subjects.items() if s in (OPTED_OUT, APP_ACCOUNT))
    purge(purged)
    after_purge, orphan_rows = counts(), orphans()

    was = set_queryable(NOT_QUERYABLE, False)
    try:
        result = export(uri)
        after_export = counts()
    finally:
        set_queryable(NOT_QUERYABLE, was)
    restored = all(e["queryable"] is not False for e in ehrs() if e["subject"] == NOT_QUERYABLE)

    report = {
        "optedOutPatient": OPTED_OUT,
        "notQueryablePatient": NOT_QUERYABLE,
        "appAccountPatient": APP_ACCOUNT,
        "subjects": subjects,
        "baseline": baseline,
        "purged": purged,
        "afterPurge": after_purge,
        "orphansAfterPurge": orphan_rows,
        "export": result,
        "afterExport": after_export,
        "queryableRestored": restored,
    }
    report["verdicts"] = verdicts(report)
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    one = sub.add_parser("check", help="opt-out, app accounts and is_queryable in front of Eos, on the overlay")
    one.add_argument("--container", default="openehr-path1-neo4j")
    args = parser.parse_args()
    report = check(args.container)
    REPORT.mkdir(parents=True, exist_ok=True)
    (REPORT / "eos.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    (REPORT / "eos.md").write_text(markdown(report))
    print(markdown(report))
    return 0 if all(v["passed"] for v in report["verdicts"]) else 1


if __name__ == "__main__":
    sys.exit(main())
