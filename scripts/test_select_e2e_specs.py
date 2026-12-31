# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""scripts/select-e2e-specs.sh on small repositories of its own.

The selection may be too wide but never too narrow (ADR-079). These tests fail
when a change to a page leaves out a spec that names the page, however the
spec writes it, or picks one that only calls its API (#1584); when a change to
the published Markdown selects every spec again, or leaves out a spec that
visits /docs or searches the site (#1578); and when an image the start page
shows, or any other shared file, no longer selects every spec.

They also fail when the gate of e2e.yml gives a draft's commit a check named
E2E, which main requires, or ends green for a run whose specs did not pass.

    python3 -m unittest scripts/test_select_e2e_specs.py -v
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts/select-e2e-specs.sh"
SPECS = "ui/__tests__/e2e"
FILES = {
    f"{SPECS}/docs.spec.ts": 'await page.goto("/docs/ehds");',
    f"{SPECS}/journeys/54-site-search.spec.ts": "await page.goto(`${BP}/docs`);",
    f"{SPECS}/journeys/05-negotiation.spec.ts": 'await page.goto("/negotiate");',
    "ui/src/lib/journey-steps.ts": 'screens: ["app-scan", "app-trend"]',
}
DOCS = "__tests__/e2e/docs.spec.ts __tests__/e2e/journeys/54-site-search.spec.ts"

# One spec per way of writing a route, each naming the page /admin/audit,
# its API, or neither.
PAGE = {
    "double-quote": 'await page.goto("/admin/audit");',
    "single-quote": "await page.goto('/admin/audit');",
    "template": "await page.goto(`/admin/audit?lang=${lang}`);",
    "base-url": "await page.goto(`${BASE}/admin/audit`);",
    "url-regex": "await expect(page).toHaveURL(/\\/admin\\/audit/);",
    "wildcard-regex": "await expect(page).toHaveURL(/.*\\/admin\\/audit/);",
}
API = {
    "api-double-quote": 'await apiGet(page, "/api/admin/audit");',
    "api-template": "await apiGet(page, `/api/admin/audit?type=${type}`);",
    "api-base-url": "await fetch(`${BASE}/api/admin/audit`);",
    # const API = `${BASE}/api`, as in journeys 24, 31 and 33
    "api-constant": "await fetch(`${API}/admin/audit`);",
    "api-regex": "await page.waitForResponse(/\\/api\\/admin\\/audit/);",
}
OTHER = {
    "text-regex": "await expect(page.getByText(/admin/i)).toBeVisible();",
    "sign-in-regex": "await expect(page).toHaveURL(/\\/auth\\/signin/);",
    # Keycloak's authorize endpoint, not the hub's /auth pages
    "keycloak": "await expect(page).toHaveURL(/openid-connect\\/auth/);",
}


def git(repo: Path, *args: str) -> None:
    subprocess.run(
        ["git", "-c", "user.name=test", "-c", "user.email=test@example.invalid",
         "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", *args],
        cwd=repo, check=True, capture_output=True,
    )


def select(*args: str, repo: Path = ROOT) -> list[str]:
    r = subprocess.run(["bash", str(SCRIPT), *args], cwd=repo, capture_output=True, text=True)
    if r.returncode != 0:
        raise AssertionError(f"select-e2e-specs.sh exited {r.returncode}: {r.stderr}")
    return r.stdout.split()


def names(selection: list[str]) -> set[str]:
    return {Path(s).name.removesuffix(".spec.ts") for s in selection}


class SelectE2eSpecs(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.repo)
        git(self.repo, "init", "-q", "-b", "main")
        (self.repo / "scripts").mkdir()
        shutil.copy(SCRIPT, self.repo / "scripts")
        for path, text in FILES.items():
            self.write(path, text)
        self.commit()

    def write(self, path: str, text: str) -> None:
        target = self.repo / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")

    def commit(self) -> None:
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-q", "-m", "x")

    def selected(self, *changed: str) -> str:
        for path in changed:
            self.write(path, "changed")
        self.commit()
        return subprocess.run(
            ["bash", "scripts/select-e2e-specs.sh", "HEAD~1"],
            cwd=self.repo, check=True, capture_output=True, text=True,
        ).stdout.strip()

    def test_published_markdown_selects_the_docs_and_search_specs(self) -> None:
        self.assertEqual(
            DOCS,
            self.selected(
                "ui/src/content/published-docs.json",
                "ui/src/content/published-docs-i18n.json",
                "ui/public/published-docs/deployment.de.svg",
            ),
        )

    def test_an_image_of_the_start_page_selects_every_spec(self) -> None:
        self.assertEqual("all", self.selected("ui/public/published-docs/app-scan.png"))

    def test_its_translation_does_too(self) -> None:
        self.assertEqual("all", self.selected("ui/public/published-docs/app-scan.de.png"))

    def test_other_content_selects_every_spec(self) -> None:
        for path in ("site-pages.json", "trusted-issuers.json", "catalogues/x.json"):
            with self.subTest(path):
                self.assertEqual("all", self.selected(f"ui/src/content/{path}"))

    def test_shared_code_next_to_the_docs_selects_every_spec(self) -> None:
        self.assertEqual(
            "all", self.selected("ui/src/content/published-docs.json", "ui/src/lib/api.ts")
        )

    def test_a_route_selects_the_specs_that_visit_it(self) -> None:
        self.assertEqual(
            "__tests__/e2e/journeys/05-negotiation.spec.ts",
            self.selected("ui/src/app/negotiate/page.tsx"),
        )

    def test_markdown_alone_selects_none(self) -> None:
        self.assertEqual("none", self.selected("docs/gotchas.md"))


class EveryWayOfNamingARoute(unittest.TestCase):
    """Against invented specs, one line each."""

    @classmethod
    def setUpClass(cls):
        cls._dir = tempfile.TemporaryDirectory()
        cls.repo = Path(cls._dir.name)
        e2e = cls.repo / SPECS
        e2e.mkdir(parents=True)
        for name, line in {**PAGE, **API, **OTHER}.items():
            (e2e / f"{name}.spec.ts").write_text(line + "\n")
        git(cls.repo, "init", "-q")
        git(cls.repo, "add", "-A")
        git(cls.repo, "commit", "-q", "--no-verify", "-m", "specs")

    @classmethod
    def tearDownClass(cls):
        cls._dir.cleanup()

    def test_a_page_change_selects_each_spec_that_names_the_page(self):
        got = names(select("--paths", "ui/src/app/admin/audit/page.tsx", repo=self.repo))
        self.assertEqual(got, set(PAGE))

    def test_an_api_change_selects_each_spec_that_calls_the_api(self):
        got = names(select("--paths", "ui/src/app/api/admin/audit/route.ts", repo=self.repo))
        self.assertEqual(got, set(API))

    def test_keycloak_is_not_the_sign_in_page(self):
        got = names(select("--paths", "ui/src/app/auth/signin/page.tsx", repo=self.repo))
        self.assertEqual(got, {"sign-in-regex"})

    def test_the_git_diff_form_selects_the_same(self):
        # What e2e.yml runs: the change read from git, not given as paths.
        page = self.repo / "ui/src/app/admin/audit/page.tsx"
        page.parent.mkdir(parents=True, exist_ok=True)
        page.write_text("export default function Page() {}\n")
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-q", "--no-verify", "-m", "page")
        try:
            self.assertEqual(names(select("HEAD~1", repo=self.repo)), set(PAGE))
        finally:
            git(self.repo, "reset", "-q", "--hard", "HEAD~1")


class TheRepositorysSpecs(unittest.TestCase):
    def test_the_audit_page_selects_the_specs_that_open_it(self):
        # PR #1580 changed this page, and its selection left out the three
        # specs that open it through a template literal.
        got = select("--paths", "ui/src/app/admin/audit/page.tsx")
        for spec in (
            "__tests__/e2e/journeys/24-query-odrl-graphrag.spec.ts",  # `${BASE}/admin/audit`
            "__tests__/e2e/journeys/26-authenticated-role-menus.spec.ts",  # `${BASE}/admin`
            "__tests__/e2e/journeys/52-audit-criticality.spec.ts",  # `/admin/audit?lang=${lang}`
        ):
            self.assertIn(spec, got)


WORKFLOW = ROOT / ".github/workflows/e2e.yml"
REQUIRED = "E2E"  # the check the ruleset of main requires, beside PR Gate and Unit Tests
EXPRESSION = re.compile(r"\$\{\{\s*(.*?)\s*\}\}")
DRAFT_OR = re.compile(r"github\.event\.pull_request\.draft && '([^']+)' \|\| '([^']+)'")


def evaluate(expression: str, draft: bool | None, needs: dict[str, str]) -> str:
    """The few expressions the gate uses, as GitHub evaluates them.

    `draft` is None for a manual run, which has no pull request."""
    if m := DRAFT_OR.fullmatch(expression):
        return m.group(1) if draft else m.group(2)
    if expression == "github.event.pull_request.draft == true":
        return "true" if draft is True else "false"
    if expression in needs:
        return needs[expression]
    raise AssertionError(f"the gate uses an expression this test cannot read: {expression}")


class TheGate(unittest.TestCase):
    """The job of e2e.yml that reports the check E2E.

    A green E2E from a draft's run stayed on the commit once it was marked
    ready: #1122 and #1124 were merged on it in the seconds before the new
    run existed, before any browser test had run, and gh pr checks showed it
    as passed until the new run's gate reported. A skipped job reports success
    under its name, so the gate must run whatever the jobs before it did."""

    @classmethod
    def setUpClass(cls):
        try:
            import yaml
        except ImportError:
            if os.environ.get("CI"):
                raise
            raise unittest.SkipTest("PyYAML is not installed here (pip install pyyaml); CI has it")
        cls.gate = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))["jobs"]["gate"]
        cls.step = next(s for s in cls.gate["steps"] if "run" in s)

    def report(self, draft: bool | None, select: str = "skipped", playwright: str = "skipped",
               specs: str = "") -> tuple[str, int]:
        """The name of the check the gate reports, and how its step ends."""
        needs = {"needs.select.result": select, "needs.e2e.result": playwright,
                 "needs.select.outputs.specs": specs}
        render = lambda value: EXPRESSION.sub(lambda m: evaluate(m[1], draft, needs), str(value))
        env = {key: render(value) for key, value in self.step["env"].items()}
        done = subprocess.run(["bash", "-c", self.step["run"]], capture_output=True, text=True,
                              env={"PATH": os.environ["PATH"], **env})
        return render(self.gate["name"]), done.returncode

    def test_a_draft_gives_its_commit_no_check_named_e2e(self):
        name, code = self.report(draft=True)
        self.assertNotEqual(name, REQUIRED)
        self.assertFalse(name.startswith(REQUIRED), name)
        self.assertEqual(code, 0)

    def test_a_pull_request_that_is_ready_and_a_manual_run_report_e2e(self):
        for draft in (False, None):
            with self.subTest(draft=draft):
                self.assertEqual(self.report(draft, "success", "success", "all")[0], REQUIRED)

    def test_e2e_is_green_only_when_the_specs_passed_or_none_were_needed(self):
        spec = "__tests__/e2e/journeys/05-negotiation.spec.ts"
        for select, playwright, specs, code in (
            ("success", "success", "all", 0),
            ("success", "success", spec, 0),
            ("success", "skipped", "none", 0),
            ("success", "skipped", spec, 1),
            ("success", "failure", "all", 1),
            ("success", "cancelled", "all", 1),
            ("failure", "skipped", "", 1),
            ("cancelled", "skipped", "", 1),
            # Only a draft skips the selection; ready, nothing would have run.
            ("skipped", "skipped", "", 1),
        ):
            with self.subTest(select=select, playwright=playwright, specs=specs):
                self.assertEqual(self.report(False, select, playwright, specs), (REQUIRED, code))

    def test_the_gate_runs_whatever_the_jobs_before_it_did(self):
        # `!cancelled()` or no `if` would skip it, and a skipped E2E is green.
        self.assertEqual(self.gate["if"], "always()")
        self.assertEqual(set(self.gate["needs"]), {"select", "e2e"})


if __name__ == "__main__":
    unittest.main()
