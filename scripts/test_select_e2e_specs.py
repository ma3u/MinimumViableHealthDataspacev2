# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Tests for scripts/select-e2e-specs.sh: a change to a page selects the specs
that name the page, however they write it, and not those that only call its
API.

    python3 -m unittest scripts/test_select_e2e_specs.py -v
"""

import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "select-e2e-specs.sh"
REPO = SCRIPT.parent.parent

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


def select(*args: str, repo: Path = REPO) -> list[str]:
    r = subprocess.run(["bash", str(SCRIPT), *args], cwd=repo, capture_output=True, text=True)
    if r.returncode != 0:
        raise AssertionError(f"select-e2e-specs.sh exited {r.returncode}: {r.stderr}")
    return r.stdout.split()


def names(selection: list[str]) -> set[str]:
    return {Path(s).name.removesuffix(".spec.ts") for s in selection}


class EveryWayOfNamingARoute(unittest.TestCase):
    """Against invented specs, one line each."""

    @classmethod
    def setUpClass(cls):
        cls._dir = tempfile.TemporaryDirectory()
        cls.repo = Path(cls._dir.name)
        e2e = cls.repo / "ui/__tests__/e2e"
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
