# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Tests for scripts/measure-ci.py: what counts as time and what does not (#1578).

    python3 -m unittest scripts/test_measure_ci.py -v
"""

import importlib.util
import unittest
from pathlib import Path

SPEC = importlib.util.spec_from_file_location(
    "measure_ci", Path(__file__).resolve().parent / "measure-ci.py")
ci = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ci)


def t(minute: int) -> str:
    return f"2026-12-22T10:{minute:02d}:00Z"


def run(i, name="Test Suite", event="pull_request", conclusion="success", sha="a", created=0, attempt=1):
    return {"id": i, "name": name, "event": event, "conclusion": conclusion, "created_at": t(created),
            "head_branch": "b", "head_sha": sha, "run_attempt": attempt}


def job(i, start, end, name="Tests", conclusion="success", runner="GitHub Actions 1", labels=("ubuntu-latest",), created=None):
    return {"run": i, "name": name, "conclusion": conclusion, "created_at": t(start if created is None else created),
            "started_at": t(start), "completed_at": t(end), "labels": list(labels), "runner_name": runner}


def report(runs, jobs, last="2026-12-28"):
    return ci.report({"from": "2026-12-22", "to": last, "runs": runs, "jobs": jobs})


class MeasureCi(unittest.TestCase):
    def test_a_skipped_job_or_one_without_a_runner_costs_nothing(self):
        self.assertEqual(ci.minutes(job(1, 0, 5)), 5)
        self.assertEqual(ci.minutes(job(1, 0, 5, conclusion="skipped")), 0)
        self.assertEqual(ci.minutes(job(1, 0, 5, runner="")), 0)
        self.assertEqual(ci.minutes(job(1, 0, 5, conclusion=None)), 0)

    def test_time_to_green_runs_from_the_first_run_to_the_last_job(self):
        runs = [run(1, "PR Gate", created=0), run(2, "E2E", created=1)]
        jobs = {1: [job(1, 1, 3, "PR Gate")], 2: [job(2, 2, 9, "Playwright (1/3)"), job(2, 2, 12, "Playwright (3/3)")]}
        waits, last = ci.time_to_green(runs, jobs)
        self.assertEqual(waits, [12])
        self.assertEqual(dict(last), {"E2E / Playwright": 1})

    def test_a_cancelled_or_rerun_head_is_left_out(self):
        runs = [run(1, sha="a"), run(2, sha="a", conclusion="cancelled"), run(3, sha="b", attempt=2),
                run(4, sha="c", event="push"), run(5, sha="d", conclusion=None)]
        waits, _ = ci.time_to_green(runs, {i: [job(i, 0, 5)] for i in range(1, 6)})
        self.assertEqual(waits, [])

    def test_the_cost_is_scaled_to_a_week(self):
        runs, jobs = [run(1)], [job(1, 0, 14)]
        self.assertIn("| Job-minutes a week | 14 |", report(runs, jobs))
        self.assertIn("| Job-minutes a week | 98 |", report(runs, jobs, last="2026-12-22"))

    def test_macos_queue_and_red_nights_are_reported(self):
        runs = [run(1), run(2, "Nightly", "schedule", "failure", sha="m"), run(3, "Nightly", "schedule", sha="m")]
        jobs = [job(1, 6, 8, labels=("macos-latest",), created=0), job(2, 0, 1), job(3, 0, 1)]
        text = report(runs, jobs)
        self.assertIn("| of these on macOS | 2 |", text)
        self.assertIn("| Queue wait on macOS, p99 | 6.0 min |", text)
        self.assertIn("| Nightly | 1 | 2 |", text)

    def test_merge_to_live_counts_deploys_from_main_only(self):
        runs = [run(1, ci.DEPLOY, "push"), run(2, ci.DEPLOY, "workflow_dispatch", sha="b")]
        jobs = [job(1, 2, 10, ci.DEPLOY_JOB), job(2, 0, 50, ci.DEPLOY_JOB)]
        self.assertIn("| Merge to live, median (1 deploys) | 10.0 min |", report(runs, jobs))


if __name__ == "__main__":
    unittest.main()
