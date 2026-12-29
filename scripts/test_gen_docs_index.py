# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Tests for scripts/gen-docs-index.py: the dates move when the text does, and
only then; every document is on the start page.

    python3 -m unittest scripts/test_gen_docs_index.py -v
"""

import contextlib
import datetime
import importlib.util
import io
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPT = Path(__file__).resolve().parent / "gen-docs-index.py"
spec = importlib.util.spec_from_file_location("gen_docs_index", SCRIPT)
gen = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gen)

SECTIONS = [("Guides", "How to.", [("a.md", "First", "one"), ("sub/b.md", "Second", "two"),
                                   ("submissions/sent.md", "Sent", "as sent")])]
OLD = "2026-01-02"
TODAY = datetime.date.today().isoformat()


class DocsIndex(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.addCleanup(setattr, gen, "ROOT", gen.ROOT)
        patch = mock.patch.object(gen, "SECTIONS", SECTIONS)
        patch.start()
        self.addCleanup(patch.stop)
        self.git("init", "-q", "-b", "main")
        self.put("docs/a.md", "# A\n\nText.\n\n## One\n\n```bash\n## not a heading\n```\n\n## One\n\n## `x_y` & [z](b.md)\n")
        self.put("docs/sub/b.md", "---\ntitle: B\n---\n\nNo title, no headings.\n")
        self.put("docs/submissions/sent.md", "# Sent\n")
        self.put("docs/ADRs/ADR-001-x.md", "# ADR-001: X\n\n**Status:** Accepted (by A)\n**Date:** 2026-01-01\n")
        self.put("docs/ADRs/ADR-002-y.md", "# ADR-002: Y\n\nDate: 2026-01-02\n\n## Status\n\nSuperseded by [ADR-001](ADR-001-x.md)\n")
        self.commit("docs: first", OLD)

    def git(self, *args, **env):
        subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.org", "-c", "commit.gpgsign=false",
                        "-c", "core.hooksPath=/dev/null", *args], cwd=self.root, check=True, capture_output=True,
                       env={"PATH": __import__("os").environ["PATH"], **env})

    def commit(self, message, day):
        self.git("add", "-A")
        when = f"{day}T12:00:00"
        self.git("commit", "-qm", message, GIT_AUTHOR_DATE=when, GIT_COMMITTER_DATE=when)

    def put(self, rel, text):
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def text(self, rel):
        return (self.root / rel).read_text(encoding="utf-8")

    def run_it(self, *args):
        err = io.StringIO()
        with mock.patch.object(sys, "argv", ["x", "--root", str(self.root), *args]), \
                contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
            return gen.main(), err.getvalue()

    def test_writes_date_order_and_contents(self):
        self.assertEqual(self.run_it()[0], 0)
        a, b = self.text("docs/a.md"), self.text("docs/sub/b.md")
        self.assertIn(f"**Last updated:** {OLD} · [All documents](README.md) · Next: [Second](sub/b.md)", a)
        self.assertIn("- [One](#one)\n- [One](#one-1)\n- [`x_y` & z](#x_y--z)\n", a)
        self.assertNotIn("not a heading](", a)
        self.assertTrue(b.startswith("---\ntitle: B\n---\n\n<!-- docs-index:start"))
        self.assertIn("[All documents](../README.md) · Previous: [First](../a.md)", b)
        self.assertNotIn("<details", b)
        self.assertEqual(self.text("docs/submissions/sent.md"), "# Sent\n")
        self.assertIn("- [Sent](submissions/sent.md): as sent", self.text("docs/README.md"))
        adrs = self.text("docs/ADRs/README.md")
        self.assertRegex(adrs, r"\[ADR-002\].*Superseded by \[ADR-001\]\(ADR-001-x\.md\) \| 2026-01-02")
        self.assertRegex(adrs, r"\[ADR-001\].*\| Accepted +\| 2026-01-01")
        self.assertEqual(self.run_it("--check"), (0, ""))

    def test_the_block_comes_off_byte_for_byte(self):
        before = self.text("docs/a.md"), self.text("docs/sub/b.md")
        self.run_it()
        self.assertEqual((gen.strip_block(self.text("docs/a.md")), gen.strip_block(self.text("docs/sub/b.md"))), before)

    def test_a_page_without_title_starts_with_the_block(self):
        self.put("docs/a.md", "> Archived.\n\n# A\n")
        self.run_it()
        self.assertTrue(self.text("docs/a.md").startswith("<!-- docs-index:start"))
        self.assertIn("docs-index:end -->\n\n> Archived.", self.text("docs/a.md"))
        self.assertEqual(gen.strip_block(self.text("docs/a.md")), "> Archived.\n\n# A\n")

    def test_the_date_moves_with_the_text_only(self):
        self.run_it()
        self.commit("docs: index", "2026-02-02")
        self.run_it()
        self.assertIn(OLD, self.text("docs/a.md"))
        self.put("docs/a.md", self.text("docs/a.md") + "\nMore.\n")
        self.run_it()
        self.assertIn(f"**Last updated:** {TODAY}", self.text("docs/a.md"))
        self.assertIn(OLD, self.text("docs/sub/b.md"))

    def test_check_refuses_a_page_changed_without_its_date(self):
        self.run_it()
        self.commit("docs: index", "2026-02-02")
        self.assertEqual(self.run_it("--check", "--base", "HEAD~1"), (0, ""))
        self.put("docs/a.md", self.text("docs/a.md") + "\nMore.\n")
        self.commit("docs: more", "2026-03-03")
        code, err = self.run_it("--check", "--base", "HEAD~1")
        self.assertEqual(code, 1)
        self.assertIn("docs/a.md changed on 2026-03-03 but is dated 2026-01-02", err)

        # A run with the same base writes the date the check asked for.
        self.assertEqual(self.run_it("--base", "HEAD~1")[0], 0)
        self.assertIn("**Last updated:** 2026-03-03", self.text("docs/a.md"))

    def test_the_check_does_not_count_a_chore_either(self):
        self.run_it()
        self.commit("docs: index", "2026-02-02")
        self.put("docs/a.md", self.text("docs/a.md") + "\nReworded.\n")
        self.commit("chore: reword", "2026-03-03")
        self.assertEqual(self.run_it("--check", "--base", "HEAD~1"), (0, ""))

    def test_a_base_without_history_blames_no_page_that_reads_the_same(self):
        self.run_it()
        self.commit("docs: index", "2026-02-02")
        self.put("docs/a.md", self.text("docs/a.md") + "\nFrom main.\n")
        self.commit("feat: on main", "2026-03-03")
        # The same files with no parent, as "git fetch --depth=1" leaves main.
        self.git("checkout", "-q", "--orphan", "shallow")
        self.commit("feat: on main", "2026-03-03")
        self.git("checkout", "-q", "main")
        self.assertEqual(self.run_it("--check", "--base", "shallow"), (0, ""))

    def test_text_from_a_merge_keeps_the_day_it_was_changed_on(self):
        self.git("branch", "other")
        self.run_it()
        self.commit("docs: index", "2026-02-02")
        self.git("checkout", "-q", "other")
        self.put("docs/a.md", self.text("docs/a.md") + "\nFrom the other side.\n")
        self.commit("feat: more", "2026-03-03")
        self.git("checkout", "-q", "main")
        self.git("merge", "-q", "--no-commit", "--no-ff", "other")
        self.assertEqual(self.run_it()[0], 0)
        self.assertIn("**Last updated:** 2026-03-03", self.text("docs/a.md"))

    def test_an_unlisted_document_fails(self):
        self.put("docs/new.md", "# New\n")
        self.git("add", "docs/new.md")
        code, err = self.run_it()
        self.assertEqual(code, 1)
        self.assertIn("docs/new.md is not in SECTIONS", err)

    def test_a_new_document_not_tracked_yet_is_ignored(self):
        self.put("docs/draft.md", "# Private draft\n")
        self.assertEqual(self.run_it()[0], 0)
        self.assertNotIn("draft", self.text("docs/README.md"))


if __name__ == "__main__":
    unittest.main()
