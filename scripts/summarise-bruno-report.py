#!/usr/bin/env python3
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Count the requests of one bru run as passed, failed or skipped.

scripts/run-api-tests.sh calls this on bru's JSON report and writes the
summary scripts/check-compliance-baseline.py holds to a floor:
{"summary": {"passed", "failed", "skipped", "total"}, "requests": [...]}.

    python3 scripts/summarise-bruno-report.py <bru report> <summary out> <environment>

Each request lands in exactly one count:

  failed   bru recorded an error, or an assertion or a test did not pass. The
           collection adds "response is not a server error" to every request
           (bruno/MVHDv2/collection.bru), so a 5xx fails a request whatever
           else it reports.
  skipped  nothing failed, and the request reported a test whose name starts
           with SKIPPED: its subject cannot exist on this stack, and it said
           so (ADR-031 point 4, ADR-032). Whatever passed beside it, the
           status assert, the shape of the body, the collection's 5xx test,
           is a precondition, not the subject. A request bru itself skipped
           counts here too.
  passed   everything else.

Until 2026-12-29 the runner counted a request as skipped only when every test
started with SKIPPED and it had no assert. Since 7d261237 every request also
carries the collection's test, so that never matched: every run recorded
0 skipped, and each loud skip counted as a pass (docs/gotchas.md, 2026-12-29).

The summary lists every failed and every skipped request with its reason.
"""

import datetime
import json
import re
import sys

SKIP_PREFIX = "SKIPPED"
# The test lists bru writes per request. Tests can run in a pre-request or a
# post-response script as well as in the tests block.
TEST_LISTS = ("preRequestTestResults", "testResults", "postResponseTestResults")


def request_name(result):
    return (result.get("test") or {}).get("filename") or (result.get("request") or {}).get("url") or "?"


def problem(entry):
    """One line that says what did not hold, for a test or an assertion."""
    if "lhsExpr" in entry:
        label = f"{entry.get('lhsExpr', '')} {entry.get('rhsExpr', '')}".strip()
    else:
        label = entry.get("description") or "a test"
    error = entry.get("error")
    return f"{label}: {error}" if error else label


def skip_reason(description):
    """'SKIPPED: no bonus program' -> 'no bonus program'; keeps 'live check: ...'."""
    return re.sub(rf"^{SKIP_PREFIX}\s*:?\s*", "", description).strip() or description


def verdict(result):
    """(verdict, details): details are the problems of a failed request, or the
    reasons of a skipped one."""
    tests = [t for key in TEST_LISTS for t in (result.get(key) or [])]
    asserts = result.get("assertionResults") or []

    problems = [problem(e) for e in asserts + tests if e.get("status") != "pass"]
    if result.get("error"):
        problems.insert(0, f"request error: {str(result['error'])[:200]}")
    elif result.get("status") == "error":
        problems.insert(0, "request error")
    if problems:
        return "failed", problems

    reasons = [
        skip_reason(t.get("description") or "")
        for t in tests
        if (t.get("description") or "").startswith(SKIP_PREFIX)
    ]
    if result.get("status") == "skipped" or result.get("skipped"):
        status_text = (result.get("response") or {}).get("statusText") or "no reason given"
        reasons.insert(0, f"bru skipped the request ({status_text})")
    if reasons:
        return "skipped", reasons
    return "passed", []


def summarise(report):
    counts = {"passed": 0, "failed": 0, "skipped": 0}
    rows = []
    for iteration in report:
        for result in iteration.get("results", []):
            outcome, details = verdict(result)
            counts[outcome] += 1
            row = {
                "request": request_name(result),
                "status": (result.get("response") or {}).get("status"),
                "verdict": outcome,
            }
            if outcome == "failed":
                row["errors"] = details[:3]
            elif outcome == "skipped":
                row["reason"] = "; ".join(details)
            rows.append(row)
    summary = {**counts, "total": sum(counts.values())}
    return summary, rows


def main(argv):
    if len(argv) != 4:
        print(__doc__.strip().splitlines()[0], file=sys.stderr)
        print("usage: summarise-bruno-report.py <bru report> <summary out> <environment>", file=sys.stderr)
        return 2
    raw, out, env = argv[1:4]
    try:
        with open(raw, encoding="utf-8") as fh:
            report = json.load(fh)
    except (OSError, ValueError) as exc:
        # bru never started (on 2026-12-28 npx could not install it) or died
        # before writing. No summary, so the baseline gate sees no report.
        print(f"[bruno] no JSON report to summarise ({exc}): this run measured nothing")
        return 0
    if not isinstance(report, list):
        print(f"[bruno] {raw} is not a bru JSON report (a list of iterations): this run measured nothing")
        return 0

    summary, rows = summarise(report)
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    doc = {
        "suite": "bruno-api",
        "environment": env,
        "timestamp": now.isoformat() + "Z",
        "summary": summary,
        "requests": rows,
    }
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, indent=2)
        fh.write("\n")

    print(
        f"[bruno] {env}: {summary['passed']} passed, {summary['failed']} failed, "
        f"{summary['skipped']} skipped / {summary['total']} requests"
    )
    for row in rows:
        if row["verdict"] == "failed":
            print(f"   FAIL [{row['status']}] {row['request']}")
            for error in row["errors"]:
                print(f"        {error}")
    for row in rows:
        if row["verdict"] == "skipped":
            print(f"   SKIP [{row['status']}] {row['request']}")
            print(f"        {row['reason']}")
    print(f"[bruno] report: {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
