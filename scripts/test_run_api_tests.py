# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Tests for scripts/run-api-tests.sh and the summary it writes
(scripts/summarise-bruno-report.py): a loud skip counts as skipped, not passed.

    python3 -m unittest scripts/test_run_api_tests.py -v

No network and no bru: the reports are written here, and the runner runs a
stand-in for bru that writes one.
"""

import json
import os
import re
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent
SUMMARISE = SCRIPTS / "summarise-bruno-report.py"
RUNNER = SCRIPTS / "run-api-tests.sh"

# What every request reports, from bruno/MVHDv2/collection.bru.
NOT_5XX = "response is not a server error"


def test_entry(description, passed=True, error=None):
    entry = {"description": description, "status": "pass" if passed else "fail"}
    if error:
        entry["error"] = error
    return entry


def assert_entry(lhs, rhs, passed=True, error=None):
    entry = {"lhsExpr": lhs, "rhsExpr": rhs, "status": "pass" if passed else "fail"}
    if error:
        entry["error"] = error
    return entry


def result(name, status=200, tests=(), asserts=(), bru_status="pass", **extra):
    """One request as bru 4.4.0 writes it into its JSON report. `status` is the
    HTTP status; `bru_status` is bru's own: pass, error or skipped."""
    return {
        "test": {"filename": name},
        "request": {"method": "GET", "url": "http://hub.test/api/x", "headers": {"Cookie": "********"}},
        "response": {"status": status},
        "error": None,
        "status": bru_status,
        "assertionResults": list(asserts),
        "testResults": list(tests),
        "preRequestTestResults": [],
        "postResponseTestResults": [],
        **extra,
    }


def summarise(*results):
    """Run the script on a report holding these requests: (exit, stdout, summary or None)."""
    with tempfile.TemporaryDirectory() as d:
        raw, out = Path(d) / "raw.json", Path(d) / "summary.json"
        raw.write_text(json.dumps([{"iterationIndex": 0, "results": list(results)}]))
        r = subprocess.run(
            [sys.executable, str(SUMMARISE), str(raw), str(out), "Azure-Dev"],
            capture_output=True,
            text=True,
        )
        doc = json.loads(out.read_text()) if out.exists() else None
        return r.returncode, r.stdout + r.stderr, doc


def verdict_of(doc, name):
    return next(row for row in doc["requests"] if row["request"] == name)


class LoudSkips(unittest.TestCase):
    def test_a_skip_beside_the_collections_own_test_counts_as_skipped(self):
        # What every one of the 40 requests with a SKIPPED branch reported, and
        # what the runner counted as passed until 2026-12-29.
        code, out, doc = summarise(
            result(
                "01 Patient/23 I join a bonus program.bru",
                status=404,
                tests=[test_entry("SKIPPED: no bonus program on this stack to join (#934)"), test_entry(NOT_5XX)],
            )
        )
        self.assertEqual(code, 0, out)
        self.assertEqual(doc["summary"], {"passed": 0, "failed": 0, "skipped": 1, "total": 1})
        row = verdict_of(doc, "01 Patient/23 I join a bonus program.bru")
        self.assertEqual(row["verdict"], "skipped")
        self.assertEqual(row["reason"], "no bonus program on this stack to join (#934)")

    def test_a_skip_whose_asserts_passed_is_still_a_skip(self):
        # 16 of the 40 assert the status and the shape before they skip.
        _, out, doc = summarise(
            result(
                "04 Access Body/10 Policies across participants.bru",
                asserts=[assert_entry("res.status", "eq 200"), assert_entry("res.body.participants", "isArray")],
                tests=[test_entry("SKIPPED: no participant on this stack has a policy definition"), test_entry(NOT_5XX)],
            )
        )
        self.assertEqual(doc["summary"]["skipped"], 1, out)
        self.assertEqual(doc["summary"]["passed"], 0, out)

    def test_a_check_that_ran_beside_the_skip_does_not_make_it_a_pass(self):
        # 03 Data User/30 on a stack with no cohort: two tests loop over an
        # empty list and pass, the subject is skipped.
        _, out, doc = summarise(
            result(
                "03 Data User/30 Medications of the patients with a condition.bru",
                tests=[
                    test_entry("SKIPPED: no patient with rheumatoid arthritis on this stack (#1167)"),
                    test_entry("no medication counts more patients than the cohort"),
                    test_entry("names no patient"),
                    test_entry(NOT_5XX),
                ],
            )
        )
        self.assertEqual(doc["summary"]["skipped"], 1, out)

    def test_a_live_check_skip_keeps_its_wording(self):
        _, _, doc = summarise(
            result(
                "03 Data User/19 I start a transfer (DSP).bru",
                tests=[test_entry("SKIPPED live check: this environment does not run the DSP flow end to end (#542)")],
            )
        )
        row = verdict_of(doc, "03 Data User/19 I start a transfer (DSP).bru")
        self.assertEqual(row["reason"], "live check: this environment does not run the DSP flow end to end (#542)")

    def test_a_skip_in_a_post_response_script_counts(self):
        _, out, doc = summarise(
            result("x/01 a.bru", postResponseTestResults=[test_entry("SKIPPED: nothing to read here")])
        )
        self.assertEqual(doc["summary"]["skipped"], 1, out)

    def test_a_request_bru_skipped_counts_as_skipped(self):
        _, out, doc = summarise(
            result(
                "x/02 b.bru",
                bru_status="skipped",
                skipped=True,
                response={"status": "skipped", "statusText": "bail-halted"},
            )
        )
        self.assertEqual(doc["summary"]["skipped"], 1, out)
        self.assertIn("bru skipped the request (bail-halted)", verdict_of(doc, "x/02 b.bru")["reason"])


class Failures(unittest.TestCase):
    def test_a_server_error_fails_a_request_that_skips(self):
        # The collection's own test is out of the skip decision, not out of
        # the count: a 5xx still fails the request.
        _, out, doc = summarise(
            result(
                "03 Data User/23 I import my transfer into an SPE (DSP).bru",
                status=502,
                tests=[test_entry("SKIPPED: the data plane serves no FHIR asset yet"),
                       test_entry(NOT_5XX, passed=False, error="expected 502 to be below 500")],
            )
        )
        self.assertEqual(doc["summary"], {"passed": 0, "failed": 1, "skipped": 0, "total": 1})
        self.assertIn(f"{NOT_5XX}: expected 502 to be below 500", out)

    def test_a_failed_assert_fails_a_request_that_skips(self):
        _, _, doc = summarise(
            result(
                "09 Access control/52 x (403).bru",
                status=200,
                asserts=[assert_entry("res.status", "eq 403", passed=False, error="expected 200 to equal 403")],
                tests=[test_entry("SKIPPED: the participant list names no alpha-klinik context on this stack")],
            )
        )
        self.assertEqual(doc["summary"]["failed"], 1)
        self.assertEqual(
            verdict_of(doc, "09 Access control/52 x (403).bru")["errors"],
            ["res.status eq 403: expected 200 to equal 403"],
        )

    def test_a_request_error_fails(self):
        _, _, doc = summarise(result("x/03 c.bru", status=None, error="connect ECONNREFUSED 10.0.0.1:443"))
        self.assertEqual(doc["summary"]["failed"], 1)

    def test_a_script_error_fails(self):
        _, _, doc = summarise(
            result("x/04 d.bru", postResponseTestResults=[
                test_entry("Post-Response Script Error", passed=False, error="x is not defined")])
        )
        self.assertEqual(doc["summary"]["failed"], 1)


class TheSummary(unittest.TestCase):
    def test_it_counts_each_request_once(self):
        _, out, doc = summarise(
            result("00 Public/01 Is the hub up.bru", tests=[test_entry("the hub answers"), test_entry(NOT_5XX)]),
            result("05 Dataspace Operator/35 Credential actions.bru",
                   tests=[test_entry("SKIPPED: no action on a credential on this stack yet (#1344)"), test_entry(NOT_5XX)]),
            result("00 Public/05 Activity report (Art. 59).bru", status=504,
                   asserts=[assert_entry("res.status", "eq 200", passed=False, error="expected 504 to equal 200")]),
        )
        self.assertEqual(doc["summary"], {"passed": 1, "failed": 1, "skipped": 1, "total": 3})
        self.assertIn("[bruno] Azure-Dev: 1 passed, 1 failed, 1 skipped / 3 requests", out)

    def test_it_lists_every_skipped_request_with_its_reason(self):
        _, out, _ = summarise(
            result("05 Dataspace Operator/33 Participants with their CFM state.bru",
                   tests=[test_entry("the participant list answers"),
                          test_entry("SKIPPED: this hub does not provision through CFM"), test_entry(NOT_5XX)]),
            result("05 Dataspace Operator/35 Credential actions.bru",
                   tests=[test_entry("SKIPPED: no action on a credential on this stack yet (#1344)")]),
        )
        self.assertIn("   SKIP [200] 05 Dataspace Operator/33 Participants with their CFM state.bru\n"
                      "        this hub does not provision through CFM\n", out)
        self.assertIn("   SKIP [200] 05 Dataspace Operator/35 Credential actions.bru\n"
                      "        no action on a credential on this stack yet (#1344)\n", out)

    def test_no_report_writes_no_summary(self):
        # What happened on 2026-12-28: bru never started, so there was nothing
        # to summarise, and the baseline gate must see no report.
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "summary.json"
            r = subprocess.run(
                [sys.executable, str(SUMMARISE), str(Path(d) / "absent.json"), str(out), "Azure-Dev"],
                capture_output=True,
                text=True,
            )
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("this run measured nothing", r.stdout)
            self.assertFalse(out.exists())


FAKE_BRU = """#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
report = args[args.index("--reporter-json") + 1]
with open(os.environ["FAKE_BRU_REPORT"]) as fh:
    data = fh.read()
with open(report, "w") as fh:
    fh.write(data)
print("fake bru ran", " ".join(a for a in args if a.startswith("--env")))
sys.exit(int(os.environ.get("FAKE_BRU_EXIT", "0")))
"""


class TheRunner(unittest.TestCase):
    """run-api-tests.sh end to end, with a stand-in for bru (BRUNO_BIN)."""

    def run_runner(self, results, bru_exit):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            fake = d / "fake-bru"
            fake.write_text(FAKE_BRU)
            fake.chmod(fake.stat().st_mode | stat.S_IXUSR)
            canned = d / "canned.json"
            canned.write_text(json.dumps([{"iterationIndex": 0, "results": results}]))
            env = {
                **os.environ,
                "BRUNO_BIN": str(fake),
                "BRUNO_REPORT_DIR": str(d / "reports"),
                "FAKE_BRU_REPORT": str(canned),
                "FAKE_BRU_EXIT": str(bru_exit),
            }
            # Static-mock forges no session and needs no secret.
            r = subprocess.run(["bash", str(RUNNER), "Static-mock"], capture_output=True, text=True, env=env)
            summaries = sorted((d / "reports").glob("bruno-api-Static-mock-*.json"))
            doc = json.loads(summaries[0].read_text()) if summaries else None
            return r, doc

    def test_the_runner_counts_a_loud_skip_as_skipped(self):
        r, doc = self.run_runner(
            [result("13 Static export/09 catalog.bru",
                    tests=[test_entry("SKIPPED: the deployed site does not serve the national sources yet (#1123)"),
                           test_entry(NOT_5XX)])],
            bru_exit=0,
        )
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("[bruno] bru from BRUNO_BIN", r.stdout)
        self.assertEqual(doc["summary"], {"passed": 0, "failed": 0, "skipped": 1, "total": 1})
        self.assertIn("   SKIP [200] 13 Static export/09 catalog.bru", r.stdout)

    def test_the_runner_exits_with_brus_status(self):
        r, doc = self.run_runner(
            [result("13 Static export/01 information.bru", status=500,
                    tests=[test_entry(NOT_5XX, passed=False, error="expected 500 to be below 500")])],
            bru_exit=1,
        )
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertEqual(doc["summary"]["failed"], 1)


class BruIsPinned(unittest.TestCase):
    """bru and its whole tree come from bruno/package-lock.json, never from
    whatever npm resolves on the day (2026-12-28, run 52325964684)."""

    def test_the_cli_is_pinned_to_an_exact_version_the_lockfile_carries(self):
        pkg = json.loads((ROOT / "bruno/package.json").read_text())
        lock = json.loads((ROOT / "bruno/package-lock.json").read_text())
        want = pkg["dependencies"]["@usebruno/cli"]
        self.assertRegex(want, r"^\d+\.\d+\.\d+$", "an exact version, no range")
        self.assertEqual(lock["packages"][""]["dependencies"]["@usebruno/cli"], want)
        self.assertEqual(lock["packages"]["node_modules/@usebruno/cli"]["version"], want)

    def test_the_runner_takes_bru_from_the_lockfile(self):
        text = RUNNER.read_text()
        code = "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))
        self.assertNotRegex(code, r"npx[^\n]*@usebruno/cli", "bru is never fetched unpinned")
        self.assertIn('npm ci --prefix "$BRU_DIR"', code)
        self.assertTrue(re.search(r'BRU_CMD=\("\$BRU_DIR/node_modules/\.bin/bru"\)', code))


if __name__ == "__main__":
    unittest.main()
