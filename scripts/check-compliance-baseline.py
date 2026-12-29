#!/usr/bin/env python3
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Fail the Protocol Compliance workflow when a suite regresses.

Phase 0 of #338 (discussion #110). Every suite step in compliance.yml carries
`continue-on-error: true`, so a green run has only ever meant the workflow
finished. This is the step that can say no.

It is a baseline gate, not a 100% gate. The suites do not pass today: gating
on green would block every merge until an unbounded remediation project
finishes, and gating on nothing is where we came in. So each suite records
what it scored, and the build fails when it scores worse.

  passed < min_passed   -> a check that used to pass no longer does
  failed > max_failed   -> a new failure

A suite with no recorded baseline is BOOTSTRAPPED: reported loudly, not
failed, with the line to paste into the baseline. That is deliberate. Writing
guessed numbers into the baseline would either block main on a wrong floor or
enshrine a bad run as "correct", and both are worse than one advisory run.

A suite with no report is not a regression: one workflow runs only some of
them. A workflow names the suites it ran with --require, and a required suite
with no report fails, because the run measured nothing. On 2026-12-28 bru
could not be installed, Demo Smoke ran no request, and this check printed "no
report produced" for every suite and then "no regression" (run 52325964684).

`review_by` is the answer to the objection in discussion #110 that "a ratchet
nobody raises is just a slower way of not fixing it". Past that date the check
fails until someone either tightens the numbers or moves the date on purpose.

Usage:
    python3 scripts/check-compliance-baseline.py --results test-results
    python3 scripts/check-compliance-baseline.py --results test-results \\
        --require bruno-api-azure-results
    python3 scripts/check-compliance-baseline.py --results test-results --update
"""

import argparse
import datetime as dt
import glob
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASELINE = os.path.join(ROOT, "scripts", "compliance-baseline.json")

# artifact directory -> human name
SUITES = {
    "dataspace-checks-results": "EHDS dataspace checks",
    "dcp-compliance-results": "EHDS identity checks",
    "ehds-compliance-results": "EHDS domain checks",
    "bruno-api-results": "EHDS API collection (Bruno)",
    # The live demo, measured by demo-smoke.yml. A separate floor from the
    # CI stack's: the two environments hold different data and cannot score
    # the same, and until #349 the live site had no ratchet at all.
    "bruno-api-azure-results": "EHDS API collection (Bruno, Azure demo)",
    # The three suites as the mvhd-compliance-runner job measures them inside
    # the Azure environment (compliance.yml, target azure). The job's
    # container is gone when it ends, so the workflow writes these from the
    # runner's SUITE log lines. Their own floors: Azure holds different data
    # and skips the checks that inspect containers.
    "dsp-azure-results": "EHDS dataspace checks (Azure)",
    "dcp-azure-results": "EHDS identity checks (Azure)",
    "ehds-azure-results": "EHDS domain checks (Azure)",
}


# Where each suite writes when it is run locally rather than downloaded as a
# CI artifact. Explicit, because a substring match cannot separate the two
# Bruno suites.
LOCAL_DIRS = {
    "dataspace-checks-results": "dataspace-checks",
    "dcp-compliance-results": "dcp",
    "ehds-compliance-results": "ehds",
    "bruno-api-results": "bruno",
    "bruno-api-azure-results": "bruno-api-azure-results",
    "dsp-azure-results": "dsp-azure-results",
    "dcp-azure-results": "dcp-azure-results",
    "ehds-azure-results": "ehds-azure-results",
}


def latest_report(results_dir, artifact):
    files = sorted(
        glob.glob(os.path.join(results_dir, artifact, "*.json")),
        key=os.path.getmtime,
        reverse=True,
    )
    if not files:
        # The workflow also writes straight into test-results/<suite>/ locally.
        # Fall back to the directory the workflow writes into locally. This used
        # to match on artifact.split("-")[0], which put every file containing
        # "bruno" in front of BOTH bruno suites: adding the Azure one made the
        # CI suite read the Azure result and call it a regression (#349). The
        # alias is explicit so two suites can never claim the same file.
        local_dir = LOCAL_DIRS.get(artifact)
        if not local_dir:
            return None
        files = sorted(
            glob.glob(os.path.join(results_dir, local_dir, "*.json")),
            key=os.path.getmtime,
            reverse=True,
        )
    if not files:
        return None
    # Newest first, but skip anything that is not a summary document: a suite
    # directory can also hold a raw runner report, and bru's is a bare array.
    for path in files:
        try:
            with open(path, encoding="utf-8") as fh:
                doc = json.load(fh)
        except (OSError, json.JSONDecodeError) as exc:
            print(f"  could not read {path}: {exc}")
            continue
        if isinstance(doc, dict) and isinstance(doc.get("summary"), dict):
            return doc
    return None


def load_baseline(path):
    if not os.path.exists(path):
        return {"review_by": None, "suites": {}}
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--results", default="test-results")
    ap.add_argument("--update", action="store_true")
    ap.add_argument(
        "--require",
        action="append",
        default=[],
        metavar="SUITE",
        help="a suite this run must have measured; no report for it fails (repeatable)",
    )
    ap.add_argument(
        "--baseline",
        default=BASELINE,
        help="the floors to hold the suites to (default scripts/compliance-baseline.json)",
    )
    args = ap.parse_args()

    unknown = [s for s in args.require if s not in SUITES]
    if unknown:
        print(f"--require names no known suite: {', '.join(unknown)}")
        print(f"known suites: {', '.join(SUITES)}")
        return 2

    baseline = load_baseline(args.baseline)
    recorded = baseline.get("suites", {})
    failed = False
    missing = []
    bootstrapped = {}

    print("Compliance baseline\n")

    for artifact, name in SUITES.items():
        report = latest_report(args.results, artifact)
        if report is None:
            if artifact in args.require:
                missing.append(name)
                print(f"{name}: no report produced   MISSING, this run measured nothing")
                continue
            print(f"{name}: no report produced")
            # A suite that did not run cannot regress, but it also cannot
            # reassure. Say so; do not fail, because this workflow may not run
            # it. The workflow that does names it with --require.
            continue

        summary = report.get("summary", {})
        passed = int(summary.get("passed", 0))
        fails = int(summary.get("failed", 0))
        skipped = int(summary.get("skipped", 0))
        base = recorded.get(artifact)

        if base is None:
            bootstrapped[artifact] = {
                "min_passed": passed,
                "max_failed": fails,
                "note": f"recorded from an actual run on {dt.date.today()}",
            }
            print(
                f"{name}: {passed} passed, {fails} failed, {skipped} skipped"
                "   NO BASELINE, recorded below"
            )
            continue

        ok = passed >= base["min_passed"] and fails <= base["max_failed"]
        mark = "ok" if ok else "REGRESSION"
        print(
            f"{name}: {passed} passed, {fails} failed, {skipped} skipped"
            f"   (floor {base['min_passed']} passed / {base['max_failed']} failed)   {mark}"
        )
        if not ok:
            failed = True
            if passed < base["min_passed"]:
                print(
                    f"    passed fell from {base['min_passed']} to {passed}:"
                    " a check that used to pass no longer does"
                )
            if fails > base["max_failed"]:
                print(
                    f"    failed rose from {base['max_failed']} to {fails}:"
                    " something that used to hold no longer does"
                )

    if args.update or bootstrapped:
        recorded.update(bootstrapped)
        if args.update:
            baseline["suites"] = recorded
            with open(args.baseline, "w", encoding="utf-8") as fh:
                json.dump(baseline, fh, indent=2)
                fh.write("\n")
            print(f"\nbaseline written to {os.path.relpath(args.baseline, ROOT)}")
        else:
            print("\nAdd these to scripts/compliance-baseline.json under \"suites\":")
            print(json.dumps(bootstrapped, indent=2))

    # A floor that records a known-bad state needs a shorter fuse than one
    # recording a healthy suite, so a suite may carry its own review_by and it
    # wins over the global one.
    deadlines = [("baseline", baseline.get("review_by"))]
    for artifact, base in recorded.items():
        if base.get("review_by"):
            deadlines.append((SUITES.get(artifact, artifact), base["review_by"]))

    for what, when in deadlines:
        if not when:
            continue
        try:
            due = dt.date.fromisoformat(when)
        except ValueError:
            print(f"\nreview_by for {what} is not a date: {when!r}")
            failed = True
            continue
        if dt.date.today() > due:
            failed = True
            print(
                f"\nFAIL: the {what} floor was due for review on {due}."
                "\n      Tighten it to what the suite now scores, or move review_by"
                "\n      on purpose. A ratchet nobody raises is just a slower way of"
                "\n      not fixing it."
            )

    if failed:
        print("\nREGRESSION")
    elif missing:
        print(f"\nNO REPORT from {', '.join(missing)}: this run measured nothing there")
    else:
        print("\nno regression against the recorded baseline")
    return 1 if failed or missing else 0


if __name__ == "__main__":
    sys.exit(main())
