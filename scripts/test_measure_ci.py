# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Tests for scripts/measure-ci.py: what counts as time and what does not,
and what the weekly comment says (#1578).

    python3 -m unittest scripts/test_measure_ci.py -v
"""

import importlib.util
import json
import unittest
from pathlib import Path
from unittest import mock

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


# Three pull request heads: green after 10 and 20 minutes, and a cancelled
# one, whose job still cost 4 minutes. A skipped job costs nothing.
WEEK = {
    "from": "2026-12-22", "to": "2026-12-28",
    "runs": [run(1, sha="a"), run(2, sha="b"), run(3, sha="c", conclusion="cancelled")],
    "jobs": [job(1, 1, 10), job(2, 1, 20), job(3, 1, 5), job(2, 1, 59, conclusion="skipped", runner="")],
}
QUIET = {**WEEK, "runs": [run(1, event="push")], "jobs": [job(1, 1, 10)]}
OLDER = ci.MARK.format(first="2026-12-08", last="2026-12-14", green=12.0, cost=11000)
LAST = ci.MARK.format(first="2026-12-15", last="2026-12-21", green=10.9, cost=9323)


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

    def test_a_planted_fault_is_no_wait_but_costs(self):
        planted = {**run(2, sha="b", conclusion="failure"), "head_branch": f"{ci.PLANTED}unit-2027-01-06-0900"}
        waits, _ = ci.time_to_green([run(1, sha="a"), planted], {1: [job(1, 0, 5)], 2: [job(2, 0, 50)]})
        self.assertEqual(waits, [5])
        self.assertIn("| Job-minutes a week | 55 |", report([run(1, sha="a"), planted], [job(1, 0, 5), job(2, 0, 50)]))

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


class Numbers(unittest.TestCase):
    def test_median_of_the_heads_that_ran_through_and_minutes_of_every_job(self):
        self.assertEqual(ci.headline(WEEK), (15.0, 9 + 19 + 4))

    def test_no_pull_request_is_not_zero_minutes(self):
        self.assertIsNone(ci.headline(QUIET)[0])


class Comment(unittest.TestCase):
    def test_the_first_week_has_no_week_before(self):
        body = ci.comment(WEEK, ["a person wrote this"])
        self.assertIn("| | 2026-12-22 to 2026-12-28 | Goal (#1578) |", body)
        self.assertIn("| Time to green, median | **15.0 min** | under 8 min |", body)

    def test_the_newest_earlier_week_stands_beside_it(self):
        for earlier in ([OLDER, LAST], [LAST, OLDER]):
            body = ci.comment(WEEK, earlier)
            self.assertIn("| Time to green, median | **15.0 min** | 10.9 min | under 8 min |", body)
            self.assertIn("| Job-minutes a week | **32** | 9,323 | about 7,500 |", body)

    def test_a_week_is_posted_once(self):
        self.assertIsNone(ci.comment(WEEK, [LAST, ci.comment(WEEK, [LAST])]))

    def test_a_week_without_pull_requests_can_be_read_back(self):
        after = {**WEEK, "from": "2026-12-29", "to": "2027-01-04"}
        body = ci.comment(after, [ci.comment(QUIET, [])])
        self.assertIn("**15.0 min** | none measured |", body)


class Post(unittest.TestCase):
    """Which issue and which comments count, with `gh` answered from here."""

    def post(self, issues: list[dict], comments: list[dict]) -> list[tuple]:
        calls = []

        def gh_run(*args: str, stdin: str | None = None) -> str:
            calls.append((args[1], args[2], stdin))
            return {"list": json.dumps(issues), "view": json.dumps({"comments": comments}),
                    "create": "https://github.com/o/r/issues/9\n", "comment": "posted\n"}[args[1]]

        with mock.patch.object(ci, "gh_run", gh_run):
            ci.post("o/r", WEEK)
        return calls

    def by(self, login: str, **more) -> dict:
        return {"author": {"login": login}, **more}

    def test_opens_the_issue_when_there_is_none_of_ours(self):
        stranger = self.by("someone", number=5, title=ci.ISSUE_TITLE)
        calls = self.post([stranger], [])
        self.assertEqual([c[0] for c in calls], ["list", "create", "comment"])
        self.assertEqual(calls[-1][1], "9")

    def test_reads_only_our_own_numbers(self):
        issue = self.by("app/github-actions", number=7, title=ci.ISSUE_TITLE)
        fake = ci.MARK.format(first="2026-12-16", last="2026-12-22", green="x", cost="y")
        calls = self.post([issue], [self.by("github-actions", body=LAST), self.by("someone", body=fake)])
        self.assertEqual(calls[-1][:2], ("comment", "7"))
        self.assertIn("| 9,323 |", calls[-1][2])

    def test_says_nothing_twice(self):
        issue = self.by("o", number=7, title=ci.ISSUE_TITLE)
        calls = self.post([issue], [self.by("github-actions", body=ci.comment(WEEK, []))])
        self.assertEqual([c[0] for c in calls], ["list", "view"])


class Pause(unittest.TestCase):
    def limits(self, *left: int):
        return mock.patch.object(ci, "gh", side_effect=[
            {"resources": {"core": {"remaining": n, "reset": 1000}}} for n in left])

    def test_goes_on_while_the_reserve_is_untouched(self):
        with self.limits(ci.RESERVE + 100), mock.patch.object(ci.time, "sleep") as sleep:
            ci.wait_for_calls(100)
        sleep.assert_not_called()

    def test_waits_for_the_next_hour_before_it_uses_the_reserve(self):
        with (self.limits(ci.RESERVE + 99, 1000), mock.patch.object(ci.time, "sleep") as sleep,
              mock.patch.object(ci.time, "time", return_value=400), mock.patch("sys.stderr")):
            ci.wait_for_calls(100)
        sleep.assert_called_once_with(605)


if __name__ == "__main__":
    unittest.main()
