# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""scripts/select-e2e-specs.sh on a small repository of its own (#1578).

The selection may be too wide but never too narrow (ADR-079). These tests fail
when a change to the published Markdown selects every spec again, when it
leaves out a spec that visits /docs or searches the site, or when an image the
start page shows, or any other shared file, no longer selects every spec.

    python3 -m unittest scripts/test_select_e2e_specs.py -v
"""

from __future__ import annotations

import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SPECS = "ui/__tests__/e2e"
FILES = {
    f"{SPECS}/docs.spec.ts": 'await page.goto("/docs/ehds");',
    f"{SPECS}/journeys/54-site-search.spec.ts": "await page.goto(`${BP}/docs`);",
    f"{SPECS}/journeys/05-negotiation.spec.ts": 'await page.goto("/negotiate");',
    "ui/src/lib/journey-steps.ts": 'screens: ["app-scan", "app-trend"]',
}
DOCS = "__tests__/e2e/docs.spec.ts __tests__/e2e/journeys/54-site-search.spec.ts"


class SelectE2eSpecs(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.repo)
        self.git("init", "-q", "-b", "main")
        (self.repo / "scripts").mkdir()
        shutil.copy(ROOT / "scripts/select-e2e-specs.sh", self.repo / "scripts")
        for path, text in FILES.items():
            self.write(path, text)
        self.commit()

    def git(self, *args: str) -> None:
        identity = ["-c", "user.name=t", "-c", "user.email=t@example.org"]
        subprocess.run(
            ["git", *identity, "-c", "core.hooksPath=/dev/null", *args],
            cwd=self.repo, check=True, capture_output=True,
        )

    def write(self, path: str, text: str) -> None:
        target = self.repo / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")

    def commit(self) -> None:
        self.git("add", "-A")
        self.git("commit", "-q", "-m", "x")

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


if __name__ == "__main__":
    unittest.main()
