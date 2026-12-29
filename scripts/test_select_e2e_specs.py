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

    python3 -m unittest scripts/test_select_e2e_specs.py -v
"""

from __future__ import annotations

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


if __name__ == "__main__":
    unittest.main()
