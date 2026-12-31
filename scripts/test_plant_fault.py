# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Tests for scripts/plant-fault.py: when a check has found the fault, and that
nothing stays behind (#1578). No network. Whether the faults still fit main is
not tested here, so that no other pull request has to keep them alive:
`scripts/plant-fault.py` without an argument says it.

    python3 -m unittest scripts/test_plant_fault.py -v
"""

import base64
import contextlib
import importlib.util
import io
import json
import unittest
from pathlib import Path
from unittest import mock

SPEC = importlib.util.spec_from_file_location(
    "plant_fault", Path(__file__).resolve().parent / "plant-fault.py")
pf = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pf)

UNIT = pf.FAULTS["unit"]
NAME = "Neo4j Proxy Tests (Vitest)"
# Lines as the four runners write them, colours included.
RED = {
    "unit": "\x1b[41m\x1b[1m FAIL \x1b[22m\x1b[49m __tests__/nlq-federated-k-anonymity.test.ts\x1b[2m > \x1b[22mPOST /nlq",
    "browser": "  1) [chromium] › __tests__/e2e/journeys/50-phone-width.spec.ts:35:3 › J1016 no page scrolls sideways at 375 px",
    "protocol": "DSP TCK 1.0.3 against controlplane-tck: 50 passed, 15 failed",
    "security": "   ❯❯❱ semgrep.cypher-built-from-request-input",
}
OTHER = {
    "unit": " \x1b[32m✓\x1b[39m __tests__/nlq-federated-k-anonymity.test.ts > POST /nlq\n FAIL  __tests__/ucum.test.ts > mg",
    "browser": "[17/21] [chromium] › __tests__/e2e/journeys/50-phone-width.spec.ts:35:3 › J1016 no page scrolls sideways",
    "protocol": "DSP TCK 1.0.3 against controlplane-tck: 64 passed, 1 failed",
    "security": "ruff.....Failed",
}


def check(conclusion, name=NAME, i=1):
    return {"id": i, "name": name, "status": "completed" if conclusion else "in_progress", "conclusion": conclusion}


def judge(checks, waited=10.0, log="", fault=UNIT):
    return pf.judge(fault, checks, waited, lambda _: log)


class Judge(unittest.TestCase):
    def test_red_with_the_fault_in_the_log_is_found(self):
        for name, fault in pf.FAULTS.items():
            with self.subTest(name):
                self.assertEqual(judge([check("failure", fault.check)], log=RED[name], fault=fault), "found")

    def test_red_for_another_reason_is_not_found(self):
        for name, fault in pf.FAULTS.items():
            with self.subTest(name):
                self.assertEqual(judge([check("failure", fault.check)], log=OTHER[name], fault=fault), "unclear")

    def test_green_is_missed(self):
        self.assertEqual(judge([check("success"), check("failure", "PR Gate")], log=RED["unit"]), "missed")

    def test_a_check_that_was_skipped_or_never_started_never_ran(self):
        self.assertEqual(judge([check("skipped")]), "never ran")
        self.assertEqual(judge([check("success", "PR Gate")]), "never ran")

    def test_it_waits_while_the_check_may_still_come(self):
        self.assertIsNone(judge([check(None)]))
        self.assertIsNone(judge([check(None, "Select specs")]))
        self.assertIsNone(judge([], waited=1))

    def test_one_of_several_parts_is_enough_but_all_must_be_green_to_miss(self):
        self.assertEqual(judge([check("failure"), check(None, i=2)], log=RED["unit"]), "found")
        self.assertIsNone(judge([check("success"), check(None, i=2)]))

    def test_cancelled_is_unclear(self):
        self.assertEqual(judge([check("cancelled")]), "unclear")


class Plant(unittest.TestCase):
    def test_the_text_must_be_there_once(self):
        self.assertEqual(pf.planted(UNIT, f"a {UNIT.old} b"), f"a {UNIT.new} b")
        for text in ("", UNIT.old * 2):
            with self.assertRaises(ValueError):
                pf.planted(UNIT, text)

    def run_with(self, checks, open_already=(), log=RED["unit"], interrupt=False):
        calls = []

        def gh(*args, stdin=None):
            line = " ".join(args)
            calls.append(line)
            if line.startswith("pr list"):
                return json.dumps(list(open_already))
            if line.startswith("pr create"):
                return "https://github.com/o/r/pull/7\n"
            if "/contents/" in line and "PUT" in line:
                return json.dumps({"commit": {"sha": "new"}})
            if "/contents/" in line:
                return json.dumps({"sha": "blob", "content": base64.b64encode(UNIT.old.encode()).decode()})
            if "/git/ref/heads/main" in line:
                return json.dumps({"object": {"sha": "main"}})
            if "/check-runs" in line:
                if interrupt:
                    raise KeyboardInterrupt
                return json.dumps({"check_runs": checks})
            if "/logs" in line:
                if "--allow-escape-sequences" not in args:
                    raise RuntimeError("the response contains terminal escape sequences")
                return log
            if "/actions/runs?" in line:
                return json.dumps({"workflow_runs": [
                    {"id": 1, "status": "in_progress", "head_branch": self.branch(calls)},
                    {"id": 2, "status": "completed", "head_branch": self.branch(calls)},
                    {"id": 3, "status": "in_progress", "head_branch": "somebody-else"}]})
            return ""

        who = {"name": "n", "email": "e"}  # a runner has no git identity
        with mock.patch.object(pf, "gh", gh), mock.patch.object(pf, "author", lambda: who), \
                contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(io.StringIO()):
            try:
                code = pf.run("o/r", "unit")
            except KeyboardInterrupt:
                code = None
        return code, calls, out.getvalue()

    @staticmethod
    def branch(calls):
        return next(c for c in calls if c.startswith("pr create")).split("--head ")[1].split()[0]

    def assert_cleaned_up(self, calls):
        self.assertIn("pr close 7 --repo o/r", calls)
        self.assertIn("api --method POST repos/o/r/actions/runs/1/cancel", calls)
        self.assertFalse([c for c in calls if "/runs/2/" in c or "/runs/3/" in c])
        self.assertIn(f"api --method DELETE repos/o/r/git/refs/heads/{self.branch(calls)}", calls)

    def test_a_found_fault_is_reported_and_nothing_stays(self):
        code, calls, out = self.run_with([check("failure")])
        self.assertEqual(code, 0)
        self.assertIn("unit: found", out)
        self.assertTrue(self.branch(calls).startswith(pf.BRANCH))
        self.assertLess(calls.index("pr ready 7 --undo --repo o/r"), calls.index("pr close 7 --repo o/r"))
        self.assertFalse([c for c in calls if "merge" in c.split()[:2]])
        self.assert_cleaned_up(calls)

    def test_a_missed_fault_fails(self):
        self.assertEqual(self.run_with([check("success")])[0], 1)

    def test_an_interrupted_run_cleans_up(self):
        code, calls, _ = self.run_with([], interrupt=True)
        self.assertIsNone(code)
        self.assert_cleaned_up(calls)

    def test_only_one_at_a_time(self):
        code, calls, _ = self.run_with([], open_already=[{"url": "u"}])
        self.assertEqual((code, len(calls)), (2, 1))


if __name__ == "__main__":
    unittest.main()
