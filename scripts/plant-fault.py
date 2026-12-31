#!/usr/bin/env python3
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Plant one known fault and see whether the right check turns red (#1578).

Why this exists
---------------
Semgrep and the Markdown link check were green in the PR Gate for weeks
because neither was installed there. A pipeline that gets faster can lose a
check the same way, and nothing else here would notice: a check that never
runs is never red.

What it does
------------
Opens a pull request that changes one line on a branch of its own, from the
newest main, so the path filters and the spec selection are tested as well.
It turns the pull request into a draft at once, which GitHub does not merge.
Then it waits for the one check that must notice, writes the result on the
pull request, closes it, stops what still runs and deletes the branch, also
when it is interrupted.

The commit is made through GitHub's API, not with git: the local hooks would
stop two of the four faults before a pull request exists, and here the checks
on GitHub are what is tested.

The result
----------
  found      the check is red, and its log names the fault
  missed     the check is green
  never ran  the check was skipped or did not start
  unclear    red for another reason, cancelled, or not done in time

Red alone is not enough: a failed download is red too. Nor is a test's name in
the log, since the runners print the tests that pass as well: the pattern is
that of a failure. The planted pull requests carry the label planted-fault; measure-ci.py leaves them out of the
time to green.

Usage:
  ./scripts/plant-fault.py                # the four faults, and whether each still fits main
  ./scripts/plant-fault.py unit           # or browser, protocol, security

Exit code: 0 found (or all four fit), 1 missed or never ran (or one does not
fit), 2 unclear. Needs `gh` with a token of a person: GitHub starts no checks
for a pull request opened with a workflow's own token.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime, timezone
from typing import NamedTuple

BRANCH = "planted-fault/"
LABEL = "planted-fault"
POLL_SECONDS = 30
# A check that has not started after this long, with nothing else running, never will.
START_MINUTES = 5
LIMIT_MINUTES = 45
COLOUR = re.compile(r"\x1b\[[0-9;]*m")


class Fault(NamedTuple):
    what: str    # what goes wrong for people
    path: str
    old: str     # must be in the file exactly once
    new: str
    check: str   # start of the name of the check that must turn red
    proof: str   # pattern of the line in its log that says it is red for this reason


FAULTS = {
    "unit": Fault(
        "A count one below the privacy limit is shown instead of masked.",
        "packages/query-rules/src/k-anonymity.ts",
        "v > 0 && v < k;",
        "v > 0 && v < k - 1;",
        "Neo4j Proxy Tests",
        r"FAIL +__tests__/nlq-federated-k-anonymity\.test\.ts"),
    "browser": Fault(
        "Long links make the page of the national profiles scroll sideways on a phone.",
        "ui/src/app/jurisdictions/page.tsx",
        '<li key={s} className="text-xs break-all">',
        '<li key={s} className="text-xs whitespace-nowrap">',
        "Playwright (",
        r"\d+\) \[chromium\] › \S*50-phone-width\.spec\.ts\S* › J1016"),
    "protocol": Fault(
        "A policy rule refuses every contract negotiation.",
        "runtimes/edc/controlplane/src/main/java/eu/mvhd/edc/controlplane/policy/EhdsPolicyVocabularyExtension.java",
        "        policyEngine.registerScope(DECLARED_SCOPE, DeclaredContext.class);\n",
        "        policyEngine.registerScope(DECLARED_SCOPE, DeclaredContext.class);\n"
        "        policyEngine.registerPostValidator(org.eclipse.edc.connector.controlplane.contract.spi.policy"
        ".ContractNegotiationPolicyContext.class, (policy, ctx) -> false);\n",
        "Eclipse DSP TCK",
        r"DSP TCK \S+ against controlplane-tck: \d+ passed, \d{2,} failed"),
    "security": Fault(
        "What a request sends becomes part of the text of a database query.",
        "ui/src/app/api/patient/insights/route.ts",
        "elementId(p)) = $patientId",
        "elementId(p)) = '${patientId}'",
        "PR Gate",
        r"semgrep\.cypher-built-from-request-input"),
}


def gh(*args: str, stdin: str | None = None) -> str:
    done = subprocess.run(["gh", *args], capture_output=True, text=True, input=stdin)
    if done.returncode:
        raise RuntimeError(f"gh {' '.join(args[:3])} failed: {done.stderr.strip()[:300]}")
    return done.stdout


def api(path: str, method: str = "GET", body: dict | None = None) -> dict:
    args = ["api", path, "--method", method]
    out = gh(*args, "--input", "-", stdin=json.dumps(body)) if body else gh(*args)
    return json.loads(out) if out.strip() else {}


def author() -> dict:
    """The committer this checkout is set up for."""
    return {key: subprocess.run(["git", "config", f"user.{key}"], capture_output=True, text=True,
                                check=True).stdout.strip() for key in ("name", "email")}


def planted(fault: Fault, text: str) -> str:
    found = text.count(fault.old)
    if found != 1:
        raise ValueError(f"{fault.path} has the text to change {found} times, not once: choose the fault anew")
    return text.replace(fault.old, fault.new)


def read_main(repo: str, fault: Fault, sha: str) -> tuple[str, str]:
    """The file's text on main and its blob id, which the update needs."""
    answer = api(f"repos/{repo}/contents/{fault.path}?ref={sha}")
    return base64.b64decode(answer["content"]).decode(), answer["sha"]


def judge(fault: Fault, checks: list[dict], waited: float, log_of) -> str | None:
    """The result, or None while it is still open. `log_of` reads a check's log."""
    ours = [c for c in checks if c["name"].startswith(fault.check)]
    done = [c for c in ours if c["status"] == "completed"]
    red = [c for c in done if c["conclusion"] in ("failure", "timed_out")]
    if any(re.search(fault.proof, COLOUR.sub("", log_of(c))) for c in red):
        return "found"
    if len(done) < len(ours):
        return None
    if not ours:
        running = any(c["status"] != "completed" for c in checks)
        return "never ran" if waited >= START_MINUTES and not running else None
    if red:
        return "unclear"
    ends = {c["conclusion"] for c in ours}
    if ends == {"success"}:
        return "missed"
    return "never ran" if ends == {"skipped"} else "unclear"


def watch(repo: str, fault: Fault, sha: str) -> tuple[str, float]:
    logs: dict[int, str] = {}

    def log_of(check: dict) -> str:
        if check["id"] not in logs:
            # The logs hold colours, which gh refuses to print without the flag.
            logs[check["id"]] = gh("api", "--allow-escape-sequences",
                                   f"repos/{repo}/actions/jobs/{check['id']}/logs")
        return logs[check["id"]]

    start = time.monotonic()
    while True:
        waited = (time.monotonic() - start) / 60
        try:
            checks = api(f"repos/{repo}/commits/{sha}/check-runs?per_page=100")["check_runs"]
            result = judge(fault, checks, waited, log_of)
        except RuntimeError as problem:  # one lost answer is no result
            print(problem, file=sys.stderr)
            result = None
        if result:
            return result, waited
        if waited >= LIMIT_MINUTES:
            return "unclear", waited
        time.sleep(POLL_SECONDS)


def clean_up(repo: str, branch: str, sha: str | None, number: str | None) -> None:
    """Every step on its own, so one that fails does not keep the others from running."""
    def attempt(*args: str) -> None:
        try:
            gh(*args)
        except RuntimeError as problem:
            print(f"Clean up by hand: {problem}", file=sys.stderr)

    if number:
        attempt("pr", "close", number, "--repo", repo)
    if sha:
        try:
            runs = api(f"repos/{repo}/actions/runs?head_sha={sha}&per_page=100")["workflow_runs"]
        except RuntimeError as problem:
            print(f"Clean up by hand: {problem}", file=sys.stderr)
            runs = []
        for run in runs:
            if run["status"] != "completed" and run["head_branch"] == branch:
                attempt("api", "--method", "POST", f"repos/{repo}/actions/runs/{run['id']}/cancel")
    attempt("api", "--method", "DELETE", f"repos/{repo}/git/refs/heads/{branch}")


def run(repo: str, name: str) -> int:
    fault = FAULTS[name]
    still_open = json.loads(gh("pr", "list", "--repo", repo, "--label", LABEL, "--json", "url"))
    if still_open:
        print(f"Another planted fault is still open: {still_open[0]['url']}", file=sys.stderr)
        return 2
    main_sha = api(f"repos/{repo}/git/ref/heads/main")["object"]["sha"]
    text, blob = read_main(repo, fault, main_sha)
    changed = planted(fault, text)
    who = author()

    gh("label", "create", LABEL, "--repo", repo, "--force", "--color", "FBCA04",
       "--description", "A fault on purpose, to see a check turn red. Never merge")
    branch = f"{BRANCH}{name}-{datetime.now(timezone.utc):%Y-%m-%d-%H%M}"
    sha = number = None
    result = "unclear"
    api(f"repos/{repo}/git/refs", "POST", {"ref": f"refs/heads/{branch}", "sha": main_sha})
    try:
        sha = api(f"repos/{repo}/contents/{fault.path}", "PUT", {
            "message": f"test: a planted {name} fault, never merged (#1578)", "branch": branch, "sha": blob,
            "content": base64.b64encode(changed.encode()).decode(), "author": who, "committer": who,
        })["commit"]["sha"]
        url = gh("pr", "create", "--repo", repo, "--head", branch, "--base", "main", "--label", LABEL,
                 "--title", f"Planted fault, do not merge: {name}", "--body-file", "-",
                 stdin=f"**A fault on purpose. Never merge this.**\n\n{fault.what}\n\n"
                       f"The check `{fault.check.rstrip(' (')}` must turn red. `scripts/plant-fault.py` "
                       "writes the result here and closes this pull request (#1578).\n").strip()
        number = url.rsplit("/", 1)[1]
        # The checks have started for a pull request that is ready; as a draft it cannot be merged.
        gh("pr", "ready", number, "--undo", "--repo", repo)
        print(f"{url}\nWaiting for {fault.check.rstrip(' (')}", file=sys.stderr)
        result, waited = watch(repo, fault, sha)
        line = f"{name}: {result} after {waited:.0f} min"
        gh("pr", "comment", number, "--repo", repo, "--body",
           f"**{line}.** Expected: `{fault.check.rstrip(' (')}` red, and `{fault.proof}` in its log.")
        print(f"{line}, {url}")
    finally:
        clean_up(repo, branch, sha, number)
    return {"found": 0, "missed": 1, "never ran": 1}.get(result, 2)


def fits(repo: str) -> int:
    main_sha = api(f"repos/{repo}/git/ref/heads/main")["object"]["sha"]
    bad = 0
    for name, fault in FAULTS.items():
        try:
            planted(fault, read_main(repo, fault, main_sha)[0])
            state = "fits"
        except (RuntimeError, ValueError) as problem:
            state, bad = f"does not fit: {problem}", 1
        print(f"{name:9} {state}. {fault.what}")
    return bad


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("fault", nargs="?", choices=FAULTS, help="without it, only look whether each fault fits main")
    args = parser.parse_args()
    repo = os.environ.get("GITHUB_REPOSITORY") or json.loads(
        gh("repo", "view", "--json", "nameWithOwner"))["nameWithOwner"]
    return run(repo, args.fault) if args.fault else fits(repo)


if __name__ == "__main__":
    sys.exit(main())
