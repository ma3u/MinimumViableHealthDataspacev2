# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Can this openEHR CDR feed the hub? One report per CDR (#1386 A10).

Runs what Levels 1 and 2 of #1386 need from a clinical data repository
against any CDR, through the openEHR REST API (ITS-REST) and AQL only, never
a product's internals:

1. system: the CDR describes itself (`OPTIONS` on the REST base).
2. templates: the hub's template set is uploaded, or already there, and can
   be read back.
3. round trip: every EEHRxF document the hub builds goes through openFHIR
   into an EHR held by AlphaKlinik Berlin, is committed, read back and
   mapped to FHIR again (roundtrip.py). Fields lost on the way are findings.
4. AQL: the queries path 1 and the Eos loader run find exactly what step 3
   committed, with its template and a queryable EHR.
5. EEHRxF: the FHIR openFHIR makes of the stored compositions is validated
   against the HL7 Europe profiles (scripts/eehrxf/validate.py). Failures are
   findings: they come from the mapping as much as from the CDR.

Steps 1 to 4 decide the exit code: 1 when any fails. The report goes to
scripts/openehr/report/conformance/<cdr>.{json,md}, named after what the CDR
says it is, with times and uids masked, so a rerun gives the same file.

    scripts/openehr/run-cdr-conformance.sh http://localhost:8101/ehrbase/rest/openehr/v1

openFHIR (OPENFHIR_URL, default the overlay's) does the mapping for every
CDR. OPENEHR_USER and OPENEHR_PASSWORD are sent as basic auth.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import tempfile
import urllib.parse
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "eehrxf"))

import roundtrip  # noqa: E402

OUT = HERE / "report" / "conformance"

# What path 1 reads (path1.compositions) and what the Eos loader reads
# (eos.EHRS_AQL), as they send them.
COMPOSITIONS_AQL = (
    "SELECT e/ehr_id/value, e/ehr_status/subject/external_ref/id/value,"
    " e/ehr_status/subject/external_ref/namespace, c/uid/value,"
    " c/archetype_details/template_id/value FROM EHR e CONTAINS COMPOSITION c"
)
EHRS_AQL = (
    "SELECT e/ehr_id/value, e/ehr_status/subject/external_ref/id/value,"
    " e/ehr_status/subject/external_ref/namespace, e/ehr_status/is_queryable FROM EHR e"
)

# The profiles a CDR's FHIR can claim are the EEHRxF ones; the German ones
# describe the hub's national record, not the CDR.
SOURCE = "cdr"


# ── pure helpers (unit-tested) ─────────────────────────────────────────────


def slug(info: dict, base_url: str) -> str:
    """A file name for the CDR: what it says it is, else its host."""
    name = " ".join(str(info.get(k, "")) for k in ("solution", "solution_version")).strip()
    if not name:
        name = urllib.parse.urlparse(base_url).netloc or base_url
    return re.sub(r"[^a-z0-9.]+", "-", name.lower()).strip("-.") or "cdr"


def expected_compositions(results: list[dict]) -> dict[str, list[str]]:
    """Subject -> the templates the round trip committed for it, sorted."""
    found: dict[str, list[str]] = {}
    for r in results:
        if "error" in r or "subject" not in r:
            continue
        found.setdefault(r["subject"].split("::", 1)[-1], []).append(r["template"])
    return {s: sorted(t) for s, t in sorted(found.items())}


def compositions_check(rows: list, expected: dict[str, list[str]], namespace: str) -> dict:
    """Path 1's query finds every committed composition, and only those, per subject."""
    seen: dict[str, list[str]] = {}
    for _ehr, subject, ns, _uid, template in rows:
        if ns == namespace and subject in expected:
            seen.setdefault(subject, []).append(template)
    seen = {s: sorted(t) for s, t in sorted(seen.items())}
    wrong = [
        f"{s}: committed {', '.join(t) or 'none'}, AQL found {', '.join(seen.get(s, [])) or 'none'}"
        for s, t in expected.items()
        if seen.get(s, []) != t
    ]
    found = sum(len(t) for t in seen.values())
    return {
        "check": "aql: path 1's compositions",
        "passed": not wrong and bool(expected),
        "detail": "; ".join(wrong)
        or (f"{found} compositions of {len(expected)} subjects, each with its template" if expected else "nothing was committed"),
    }


def ehrs_check(rows: list, expected: dict[str, list[str]], namespace: str) -> dict:
    """The Eos loader's query finds one queryable EHR per committed subject."""
    ehrs: dict[str, list] = {}
    for _ehr, subject, ns, queryable in rows:
        if ns == namespace and subject in expected:
            ehrs.setdefault(subject, []).append(queryable)
    wrong = []
    for subject in expected:
        flags = ehrs.get(subject, [])
        if len(flags) != 1:
            wrong.append(f"{subject}: {len(flags)} EHRs")
        elif flags[0] not in (True, "true"):
            wrong.append(f"{subject}: is_queryable {flags[0]!r}")
    return {
        "check": "aql: the Eos loader's EHRs",
        "passed": not wrong and bool(expected),
        "detail": "; ".join(wrong) or f"one queryable EHR for each of {len(expected)} subjects",
    }


TIMESTAMP = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?")


def short(text: str, limit: int = 200) -> str:
    """An error as the report keeps it: no timestamp, at most `limit` characters."""
    text = TIMESTAMP.sub("<time>", text)
    return text if len(text) <= limit else text[: limit - 3] + "..."


def grouped(errors: list[str]) -> str:
    """Identical errors once, with how many times they occurred."""
    counts: dict[str, int] = {}
    for e in errors:
        counts[short(e)] = counts.get(short(e), 0) + 1
    return "; ".join(f"{e} ({n}x)" if n > 1 else e for e, n in counts.items())


def round_trip_check(results: list[dict]) -> dict:
    failed = [r["error"] for r in results if "error" in r]
    committed = len(results) - len(failed)
    return {
        "check": "round trip: commit and read back",
        "passed": not failed and committed > 0,
        "detail": f"{len(failed)} of {len(results)} documents failed: {grouped(failed)}"
        if failed
        else f"{committed} documents committed and read back",
    }


def field_totals(results: list[dict]) -> dict[str, int]:
    totals = {"kept": 0, "changed": 0, "lost": 0, "added": 0}
    for r in results:
        for k, v in r.get("totals", {}).items():
            totals[k] = totals.get(k, 0) + v
    return totals


def document(result: dict) -> dict:
    """One document as the report keeps it: what happened and its field totals.

    The field-by-field detail is roundtrip.py's report; run it with
    OPENEHR_REST_URL set for any CDR.
    """
    kept = {k: result[k] for k in ("document", "template", "subject", "as_received", "adapted", "totals") if k in result}
    if "error" in result:
        kept["error"] = short(result["error"])
    return kept


def eehrxf_findings(profiles: dict) -> list[dict]:
    """Per EEHRxF profile the CDR's FHIR was tested against: passed of tested."""
    out = []
    for pid, p in sorted(profiles.items()):
        s = p["bySource"].get(SOURCE, {"tested": 0, "passed": 0})
        if not s["tested"]:
            continue
        out.append(
            {
                "profile": pid,
                "ig": p["ig"],
                "tested": s["tested"],
                "passed": s["passed"],
                "topIssues": [i["issue"] for i in p["topIssues"][:3]],
            }
        )
    return out


def markdown(report: dict) -> str:
    info = report["system"]
    lines = [
        f"# openEHR CDR conformance: {info.get('solution') or report['cdr']}",
        "",
        "Written by `scripts/openehr/conformance.py` (#1386 A10). What Levels 1 and 2",
        "of #1386 need from a clinical data repository, checked through the openEHR",
        "REST API and AQL only. Steps 1 to 4 decide the result; the EEHRxF profile",
        "results are findings, because they measure openFHIR's mapping as much as the CDR.",
        "",
        "| | |",
        "| --- | --- |",
    ]
    for key in ("solution", "solution_version", "vendor", "restapi_specs_version", "conformance_profile"):
        if key in info:
            lines.append(f"| {key} | {info[key]} |")
    lines += ["", "## Checks", "", "| Check | Result | Detail |", "| --- | --- | --- |"]
    for c in report["checks"]:
        lines.append(f"| {c['check']} | {'pass' if c['passed'] else 'FAIL'} | {c['detail']} |")
    t = report["fields"]
    lines += [
        "",
        "## Round trip fields",
        "",
        f"Kept {t['kept']}, changed {t['changed']}, lost {t['lost']}, added {t['added']}"
        " (fields counted once per resource). Totals per document are in the JSON; the"
        " field-by-field detail is `roundtrip.py`'s report, with `OPENEHR_REST_URL` set to this CDR.",
        "",
        "## EEHRxF profiles (findings)",
        "",
    ]
    if report["eehrxf"] is None:
        lines.append("Not run (`--no-validate`).")
    elif not report["eehrxf"]:
        lines.append("No resource matched an EEHRxF profile.")
    else:
        lines += ["| Profile | Passed | Most frequent issues |", "| --- | --- | --- |"]
        for f in report["eehrxf"]:
            issues = "<br>".join(i.replace("|", "\\|") for i in f["topIssues"]) or ""
            lines.append(f"| {f['profile']} | {f['passed']} of {f['tested']} | {issues} |")
    lines += ["", f"Result: **{'conformant' if report['conformant'] else 'not conformant'}** for Levels 1 and 2.", ""]
    return "\n".join(lines)


# ── the CDR ───────────────────────────────────────────────────────────────


def system_info() -> dict:
    status, raw, _ = roundtrip.http("OPTIONS", roundtrip.EHRBASE, headers={"Accept": "application/json"}, auth=True)
    if status != 200:
        return {}
    try:
        info = json.loads(raw)
    except ValueError:
        return {}
    return info if isinstance(info, dict) else {}


def templates_check() -> dict:
    states, wrong = [], []
    for template_id, file_name in sorted(set(roundtrip.TEMPLATES.values())):
        try:
            roundtrip.ensure_template(template_id, file_name)
        except roundtrip.StepError as error:
            wrong.append(str(error))
            continue
        status, _, _ = roundtrip.http(
            "GET",
            f"{roundtrip.EHRBASE}/definition/template/adl1.4/{urllib.parse.quote(template_id)}",
            headers={"Accept": "application/xml"},
            auth=True,
        )
        (states if status == 200 else wrong).append(
            template_id if status == 200 else f"{template_id}: read back HTTP {status}"
        )
    return {
        "check": "templates: upload and read back",
        "passed": not wrong,
        "detail": grouped(wrong) or ", ".join(states),
    }


def aql(query: str) -> tuple[list, str | None]:
    status, raw, _ = roundtrip.http(
        "POST", f"{roundtrip.EHRBASE}/query/aql", body={"q": query}, headers={"Accept": "application/json"}, auth=True
    )
    if status != 200:
        return [], short(f"HTTP {status} {raw[:300]!r}")
    return json.loads(raw).get("rows", []), None


def validate(samples: Path) -> dict:
    """The EEHRxF profiles against the FHIR openFHIR made of the stored compositions."""
    import validate as eehrxf

    cfg = eehrxf.load_config()
    paths = sorted(samples.glob("*.json"))
    sources = {
        SOURCE: {
            "description": "FHIR openFHIR makes of the CDR's compositions",
            "files": [p.name for p in paths],
            "resources": [r for p in paths for r in eehrxf.with_entries(p.name, json.loads(p.read_text()))],
        }
    }
    jar = eehrxf.ensure_validator(cfg)
    work = Path(tempfile.mkdtemp(prefix="cdr-eehrxf-"))
    try:
        inputs = work / "in"
        inputs.mkdir()
        index = eehrxf.write_inputs(cfg, sources, inputs, cfg["profiles"])
        if not index:
            return {}
        out = work / "outcome.json"
        eehrxf.run_validator(cfg, jar, inputs, out, list(cfg["igs"].values()))
        outcomes = eehrxf.parse_outcomes(out)
        return eehrxf.profile_results(cfg, cfg["igs"], cfg["profiles"], sources, index, outcomes)
    finally:
        shutil.rmtree(work, ignore_errors=True)


def run(check_fhir: bool) -> dict:
    info = system_info()
    checks = [
        {
            "check": "system: OPTIONS on the REST base",
            "passed": bool(info),
            "detail": f"{info.get('solution', '?')} {info.get('solution_version', '')}, REST {info.get('restapi_specs_version', '?')}".strip()
            if info
            else "no system description (ITS-REST OPTIONS /)",
        },
        templates_check(),
    ]
    work = Path(tempfile.mkdtemp(prefix="cdr-conformance-"))
    try:
        results, _failed = roundtrip.round_trip(work / "compositions", work / "samples")
        checks.append(round_trip_check(results))
        expected = expected_compositions(results)
        rows, error = aql(COMPOSITIONS_AQL)
        checks.append(
            {"check": "aql: path 1's compositions", "passed": False, "detail": error}
            if error
            else compositions_check(rows, expected, roundtrip.SUBJECT_NAMESPACE)
        )
        rows, error = aql(EHRS_AQL)
        checks.append(
            {"check": "aql: the Eos loader's EHRs", "passed": False, "detail": error}
            if error
            else ehrs_check(rows, expected, roundtrip.SUBJECT_NAMESPACE)
        )
        profiles = validate(work / "samples") if check_fhir else None
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return {
        "cdr": slug(info, roundtrip.EHRBASE),
        "system": {k: info[k] for k in sorted(info)},
        "conformant": all(c["passed"] for c in checks),
        "checks": checks,
        "fields": field_totals(results),
        "documents": [document(r) for r in results],
        "eehrxf": None if profiles is None else eehrxf_findings(profiles),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--no-validate", action="store_true", help="skip the EEHRxF validation (no Java needed)")
    parser.add_argument("--out", default=str(OUT), help="where the report goes")
    args = parser.parse_args()
    print(f"CDR: {roundtrip.EHRBASE}", file=sys.stderr)
    report = run(not args.no_validate)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{report['cdr']}.json").write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n")
    (out / f"{report['cdr']}.md").write_text(markdown(report))
    for c in report["checks"]:
        print(f"{'pass' if c['passed'] else 'FAIL'}  {c['check']}: {c['detail']}")
    print(f"report: {out / (report['cdr'] + '.md')}")
    return 0 if report["conformant"] else 1


if __name__ == "__main__":
    sys.exit(main())
