# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Tests for scripts/check-compliance-baseline.py: a suite below its floor
fails, and so does a suite the workflow requires that produced no report.

    python3 -m unittest scripts/test_check_compliance_baseline.py -v
"""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
GATE = SCRIPTS / "check-compliance-baseline.py"
SUMMARISE = SCRIPTS / "summarise-bruno-report.py"
AZURE = "bruno-api-azure-results"


class Gate(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.results = self.dir / "test-results"
        self.results.mkdir()
        self.baseline = self.dir / "baseline.json"
        self.baseline.write_text(json.dumps({
            "review_by": "2999-12-31",
            "suites": {AZURE: {"min_passed": 10, "max_failed": 0, "note": "a test floor"}},
        }))

    def tearDown(self):
        self.tmp.cleanup()

    def report(self, suite, passed, failed=0, skipped=0):
        (self.results / suite).mkdir(parents=True, exist_ok=True)
        (self.results / suite / "summary.json").write_text(json.dumps({
            "summary": {"passed": passed, "failed": failed, "skipped": skipped,
                        "total": passed + failed + skipped},
        }))

    def gate(self, *extra):
        return subprocess.run(
            [sys.executable, str(GATE), "--results", str(self.results), "--baseline", str(self.baseline), *extra],
            capture_output=True,
            text=True,
        )

    def test_a_required_suite_with_no_report_fails(self):
        # Demo Smoke on 2026-12-28 (run 52325964684): bru never started, no
        # report, and the gate printed "no regression".
        r = self.gate("--require", AZURE)
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertIn("EHDS API collection (Bruno, Azure demo): no report produced   MISSING", r.stdout)
        self.assertIn("NO REPORT from EHDS API collection (Bruno, Azure demo)", r.stdout)
        self.assertNotIn("no regression", r.stdout)

    def test_a_suite_nobody_requires_may_be_missing(self):
        r = self.gate()
        self.assertEqual(r.returncode, 0, r.stdout)
        self.assertIn("EHDS API collection (Bruno, Azure demo): no report produced\n", r.stdout)

    def test_a_required_suite_at_its_floor_passes(self):
        self.report(AZURE, passed=10, skipped=2)
        r = self.gate("--require", AZURE)
        self.assertEqual(r.returncode, 0, r.stdout)
        self.assertIn("10 passed, 0 failed, 2 skipped   (floor 10 passed / 0 failed)   ok", r.stdout)

    def test_a_skip_does_not_hold_up_the_floor(self):
        # One request that used to pass now skips: passed falls below the floor.
        self.report(AZURE, passed=9, skipped=3)
        r = self.gate("--require", AZURE)
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertIn("passed fell from 10 to 9", r.stdout)

    def test_a_new_failure_fails(self):
        self.report(AZURE, passed=10, failed=1)
        r = self.gate()
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertIn("failed rose from 0 to 1", r.stdout)

    def test_requiring_an_unknown_suite_is_a_usage_error(self):
        # A typo must not quietly require nothing.
        r = self.gate("--require", "bruno-api-azuer-results")
        self.assertEqual(r.returncode, 2, r.stdout)
        self.assertIn("--require names no known suite: bruno-api-azuer-results", r.stdout)

    def test_the_gate_reads_what_the_runner_writes(self):
        # The summary run-api-tests.sh writes, from a bru report with one pass
        # and one loud skip, held to a floor of 2: one short.
        self.baseline.write_text(json.dumps({
            "review_by": "2999-12-31",
            "suites": {AZURE: {"min_passed": 2, "max_failed": 0, "note": "a test floor"}},
        }))
        raw = self.dir / "raw.json"
        raw.write_text(json.dumps([{"results": [
            {"test": {"filename": "a.bru"}, "response": {"status": 200}, "status": "pass",
             "assertionResults": [], "testResults": [{"description": "it answers", "status": "pass"}]},
            {"test": {"filename": "b.bru"}, "response": {"status": 200}, "status": "pass",
             "assertionResults": [], "testResults": [
                 {"description": "SKIPPED: nothing here", "status": "pass"},
                 {"description": "response is not a server error", "status": "pass"}]},
        ]}]))
        (self.results / AZURE).mkdir()
        s = subprocess.run(
            [sys.executable, str(SUMMARISE), str(raw), str(self.results / AZURE / "bruno-api-Azure-Dev-x.json"), "Azure-Dev"],
            capture_output=True,
            text=True,
        )
        self.assertEqual(s.returncode, 0, s.stdout + s.stderr)
        r = self.gate("--require", AZURE)
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertIn("1 passed, 0 failed, 1 skipped   (floor 2 passed / 0 failed)   REGRESSION", r.stdout)


if __name__ == "__main__":
    unittest.main()
