#!/usr/bin/env python3
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Measure the pipeline: how long a pull request waits, and what it costs (#1578).

Why this exists
---------------
#847 planned to cut the job-minutes by three quarters and to measure again a
week later. The issue was closed without that, because the measurement was a
command someone had to rebuild. The week of 2026-12-22 showed what it would
have found: every unit test run started its suite twice.

What it reports, as Markdown
----------------------------
- Job-minutes, in total and per workflow, scaled to seven days. A job counts
  from its start to its end when a runner took it, re-runs included.
- Time to green: per pull request head, from its first run's creation to the
  end of its last job. Heads with a cancelled, unfinished or re-run run are
  left out, since their clock says something else.
- Which check finished last, because only that one shortens the wait.
- Queue wait, merge to live, and how scheduled runs ended.

Days are UTC. One API call per run, so a week of 1,300 runs takes about 1,400
of the 5,000 calls an hour a token has.

Usage:
  ./scripts/measure-ci.py                               # the last 7 full days
  ./scripts/measure-ci.py --from 2026-12-22 --to 2026-12-28
  ./scripts/measure-ci.py --save week.json              # keep the raw data
  ./scripts/measure-ci.py --load week.json              # report on it again

Needs `gh` with a token that may read Actions. GITHUB_REPOSITORY picks the
repository, default the one `gh` sees in the current directory.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from statistics import median

DEPLOY = "Deploy to Azure Container Apps"
DEPLOY_JOB = "build-and-deploy"
WORKERS = 12
PER_PAGE = 100
# GitHub returns at most 1,000 runs for one filter; a day stays below that.
MAX_RUNS_PER_DAY = 1000

RUN_KEYS = ("id", "name", "event", "conclusion", "created_at", "head_branch",
            "head_sha", "run_attempt")
JOB_KEYS = ("name", "conclusion", "created_at", "started_at", "completed_at",
            "labels", "runner_name")


def gh(path: str) -> dict:
    for attempt in range(3):
        done = subprocess.run(["gh", "api", path], capture_output=True, text=True)
        if done.returncode == 0:
            return json.loads(done.stdout)
    raise SystemExit(f"gh api {path} failed: {done.stderr.strip()[:300]}")


def repo() -> str:
    if os.environ.get("GITHUB_REPOSITORY"):
        return os.environ["GITHUB_REPOSITORY"]
    done = subprocess.run(["gh", "repo", "view", "--json", "nameWithOwner"],
                          check=True, capture_output=True, text=True)
    return json.loads(done.stdout)["nameWithOwner"]


def pages(path: str, key: str, limit: int | None = None) -> list[dict]:
    found: list[dict] = []
    page = 1
    while True:
        answer = gh(f"{path}&per_page={PER_PAGE}&page={page}")
        if limit and answer["total_count"] > limit:
            raise SystemExit(f"{path}: {answer['total_count']} results, GitHub returns only {limit}")
        found += answer[key]
        if not answer[key] or len(found) >= answer["total_count"]:
            return found
        page += 1


def collect(name: str, first: date, last: date) -> dict:
    base = f"repos/{name}/actions/runs"
    days = [first + timedelta(n) for n in range((last - first).days + 1)]
    with ThreadPoolExecutor(WORKERS) as pool:
        by_day = pool.map(
            lambda d: pages(f"{base}?created={d}", "workflow_runs", MAX_RUNS_PER_DAY), days)
        runs = {r["id"]: {k: r[k] for k in RUN_KEYS} for day in by_day for r in day}
        by_run = pool.map(lambda i: (i, pages(f"{base}/{i}/jobs?filter=all", "jobs")), runs)
        jobs = [{"run": i, **{k: j[k] for k in JOB_KEYS}} for i, found in by_run for j in found]
    return {"from": str(first), "to": str(last), "runs": list(runs.values()), "jobs": jobs}


def at(stamp: str) -> datetime:
    return datetime.fromisoformat(stamp.replace("Z", "+00:00"))


def between(start: str, end: str) -> float:
    return (at(end) - at(start)).total_seconds() / 60


def minutes(job: dict) -> float:
    """What the job took on a runner; 0 for one that never got a runner."""
    if job["conclusion"] in (None, "skipped") or not job["runner_name"]:
        return 0.0
    if not job["started_at"] or not job["completed_at"]:
        return 0.0
    return max(0.0, between(job["started_at"], job["completed_at"]))


def quantile(values: list[float], share: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(share * len(ordered)))]


def is_mac(job: dict) -> bool:
    return any("macos" in label for label in job["labels"])


def time_to_green(runs: list[dict], jobs_of: dict[int, list[dict]]) -> tuple[list[float], Counter]:
    heads: dict[str, list[dict]] = defaultdict(list)
    for r in runs:
        if r["event"] == "pull_request":
            heads[r["head_sha"]].append(r)
    waits: list[float] = []
    last: Counter = Counter()
    for found in heads.values():
        if any(r["conclusion"] in (None, "cancelled") or r["run_attempt"] > 1 for r in found):
            continue
        ran = [(j, r["name"]) for r in found for j in jobs_of[r["id"]] if minutes(j)]
        if not ran:
            continue
        job, workflow = max(ran, key=lambda pair: at(pair[0]["completed_at"]))
        waits.append(between(min(r["created_at"] for r in found), job["completed_at"]))
        last[f"{workflow} / {job['name'].split(' (')[0]}"] += 1
    return waits, last


def report(data: dict) -> str:
    runs, jobs = data["runs"], data["jobs"]
    by_id = {r["id"]: r for r in runs}
    jobs_of: dict[int, list[dict]] = defaultdict(list)
    for j in jobs:
        jobs_of[j["run"]].append(j)
    days = (date.fromisoformat(data["to"]) - date.fromisoformat(data["from"])).days + 1
    week = 7 / days

    cost: Counter = Counter()
    count: Counter = Counter(r["name"] for r in runs)
    for j in jobs:
        cost[by_id[j["run"]]["name"]] += minutes(j)
    total = sum(cost.values())
    mac = sum(minutes(j) for j in jobs if is_mac(j))

    out = [f"## CI from {data['from']} to {data['to']} ({days} days)", "",
           f"{len(runs)} runs, {len(jobs)} jobs.", "",
           "| Number | Value |", "| --- | ---: |",
           f"| Job-minutes a week | {total * week:,.0f} |",
           f"| of these on macOS | {mac * week:,.0f} |"]

    waits, last = time_to_green(runs, jobs_of)
    if waits:
        out += [f"| Time to green, median ({len(waits)} pull request heads) | {median(waits):.1f} min |",
                f"| Time to green, p95 | {quantile(waits, 0.95):.1f} min |"]
    live = [between(by_id[j["run"]]["created_at"], j["completed_at"]) for j in jobs
            if j["name"] == DEPLOY_JOB and j["conclusion"] == "success"
            and by_id[j["run"]]["name"] == DEPLOY and by_id[j["run"]]["event"] == "push"]
    if live:
        out += [f"| Merge to live, median ({len(live)} deploys) | {median(live):.1f} min |",
                f"| Merge to live, p95 | {quantile(live, 0.95):.1f} min |"]
    for label, on_mac in (("Linux", False), ("macOS", True)):
        queue = [between(j["created_at"], j["started_at"]) for j in jobs
                 if minutes(j) and is_mac(j) == on_mac]
        if queue:
            out.append(f"| Queue wait on {label}, p99 | {quantile(queue, 0.99):.1f} min |")

    if last:
        out += ["", "| Finished last | Pull request heads |", "| --- | ---: |"]
        out += [f"| {name} | {n} |" for name, n in last.most_common(5)]

    out += ["", "| Workflow | Runs | Job-minutes a week | Share |", "| --- | ---: | ---: | ---: |"]
    out += [f"| {name} | {count[name]} | {spent * week:,.0f} | {100 * spent / total:.0f}% |"
            for name, spent in cost.most_common(12) if spent]

    nights: dict[str, Counter] = defaultdict(Counter)
    for r in runs:
        if r["event"] == "schedule" and r["conclusion"]:
            nights[r["name"]][r["conclusion"]] += 1
    red = {name: c for name, c in nights.items() if c["failure"]}
    if red:
        out += ["", "| Scheduled workflow | Failed | Runs |", "| --- | ---: | ---: |"]
        out += [f"| {name} | {c['failure']} | {sum(c.values())} |"
                for name, c in sorted(red.items(), key=lambda item: -item[1]["failure"])]
    return "\n".join(out)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    yesterday = datetime.now(timezone.utc).date() - timedelta(1)
    parser.add_argument("--from", dest="first", type=date.fromisoformat, help="first day, default 7 days up to --to")
    parser.add_argument("--to", dest="last", type=date.fromisoformat, default=yesterday, help="last day, default yesterday")
    parser.add_argument("--save", help="write the raw data to this file")
    parser.add_argument("--load", help="report on a file written by --save, without GitHub")
    args = parser.parse_args()

    if args.load:
        with open(args.load, encoding="utf-8") as f:
            data = json.load(f)
    else:
        first = args.first or args.last - timedelta(6)
        if first > args.last:
            parser.error("--from is after --to")
        data = collect(repo(), first, args.last)
    if args.save:
        with open(args.save, "w", encoding="utf-8") as f:
            json.dump(data, f)
    if not data["runs"]:
        print(f"No runs from {data['from']} to {data['to']}.", file=sys.stderr)
        return 1
    print(report(data))
    return 0


if __name__ == "__main__":
    sys.exit(main())
