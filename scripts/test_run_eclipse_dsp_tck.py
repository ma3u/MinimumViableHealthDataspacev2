# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""When scripts/run-eclipse-dsp-tck.sh runs the kit a second time, with a
stand-in for Docker.

Only the known fault in EDC, a step dropped before its state was saved, earns a
second run, and that run decides. Every other failure is red at once (ADR-031,
#1578).

    python3 -m unittest scripts/test_run_eclipse_dsp_tck.py -v
"""

from __future__ import annotations

import os
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "run-eclipse-dsp-tck.sh"

PASSED = "[t] SUCCESSFUL: CN:01-01\n[t] SUCCESSFUL: CN:01-03\n[t] Test run complete\n"
FAILED = "[t] SUCCESSFUL: CN:01-01\n[t] FAILED: CN:01-03\n[t] Test run complete\n"
# as the nightly of 2026-12-19 logged it
LOST = (
    "WARNING 2026-12-19T06:26:03 Skipping contract negotiation with id 'efac0d72' "
    "is in state 'REQUESTED', expected 'OFFERING'\n"
)
FINAL = "DEBUG Skipping contract negotiation with id 'efac0d72' is in final state 'TERMINATED'\n"

# `docker compose -f <file> <command> ...`: counts the runs of the kit, and
# answers `logs` with that run's file.
DOCKER = """#!/bin/sh
shift 3
echo "$*" >> "$STUB/calls"
case "$*" in
  *--exit-code-from*) echo x >> "$STUB/runs" ;;
  logs*dsp-tck) cat "$STUB/tck.$(wc -l < "$STUB/runs" | tr -d ' ')" ;;
  logs*controlplane-tck) cat "$STUB/cp.$(wc -l < "$STUB/runs" | tr -d ' ')" ;;
esac
"""


class SecondRun(unittest.TestCase):
    def run_kit(self, *runs: tuple[str, str]) -> tuple[int, int, str, list[str]]:
        """Each run is (the kit's log, the control plane's log)."""
        with tempfile.TemporaryDirectory() as tmp:
            stub = Path(tmp)
            (stub / "docker").write_text(DOCKER)
            (stub / "docker").chmod(0o755)
            for n, (tck, cp) in enumerate(runs, 1):
                (stub / f"tck.{n}").write_text(tck)
                (stub / f"cp.{n}").write_text(cp)
            env = {k: v for k, v in os.environ.items() if k not in ("KEEP", "DSP_TCK_SECOND_RUN")}
            env |= {"PATH": f"{stub}:{env['PATH']}", "STUB": tmp, "REPORT_DIR": f"{tmp}/report"}
            r = subprocess.run(["bash", str(SCRIPT)], env=env, capture_output=True, text=True)
            count = len((stub / "runs").read_text().splitlines())
            kept = sorted(p.name for p in (stub / "report").glob("first-run/*"))
            return r.returncode, count, r.stdout, kept

    def test_a_green_run_is_not_repeated(self) -> None:
        # a dropped step that broke no test is no reason to run again
        self.assertEqual((0, 1), self.run_kit((PASSED, LOST))[:2])

    def test_a_dropped_step_gets_one_more_run_and_says_so(self) -> None:
        code, count, out, kept = self.run_kit((FAILED, LOST), (PASSED, ""))
        self.assertEqual((0, 2), (code, count))
        self.assertIn("::warning title=DSP TCK repeated::", out)
        self.assertIn("1 passed, 1 failed", out)
        self.assertEqual(["controlplane-tck.log", "failures.txt", "summary.txt", "tck.log"], kept)

    def test_any_other_failure_is_red_at_once(self) -> None:
        for log in ("", FINAL, "SEVERE something else\n"):
            with self.subTest(log):
                self.assertEqual((1, 1), self.run_kit((FAILED, log), (PASSED, ""))[:2])

    def test_the_second_run_decides(self) -> None:
        self.assertEqual((1, 2), self.run_kit((FAILED, LOST), (FAILED, ""), (PASSED, ""))[:2])

    def test_there_is_no_third_run(self) -> None:
        self.assertEqual((1, 2), self.run_kit((FAILED, LOST), (FAILED, LOST), (PASSED, ""))[:2])

    def test_a_kit_that_never_finished_is_red(self) -> None:
        self.assertEqual((2, 1), self.run_kit(("[t] Started: CN:01-01\n", LOST), (PASSED, ""))[:2])


if __name__ == "__main__":
    unittest.main()
