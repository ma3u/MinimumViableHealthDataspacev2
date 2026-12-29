# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""neo4j/seed.sh with SEED_ONE_SESSION=1 still names what failed (#1578).

A seed that loads only in part must fail (ADR-031). With one session for all
files that depends on load_queued(), so these tests run seed.sh with a stand-in
for cypher-shell. They fail when a broken or a missing file, or a session that
ends early, lets the run succeed, or when the order of the files changes.

    python3 -m unittest scripts/test_seed_one_session.py -v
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

# Answers like cypher-shell: runs what :source names or what it reads, goes on
# after an error, exits 1 at the end. A file with BROKEN in it fails always,
# one with FLAKY only inside the session. STOP ends the session with exit 0.
STAND_IN = """#!/usr/bin/env bash
case "${*: -1}" in --fail-at-end) ;; *) echo 0; exit 0 ;; esac
rc=0
while IFS= read -r line; do
  case "$line" in
    RETURN*) line="${line#RETURN }"; echo "${line%% AS*}" ;;
    :source*)
      echo "session ${line##*/}" >> "$CALLS"
      if grep -q STOP "${line#:source }"; then exit 0; fi
      if grep -qE "BROKEN|FLAKY" "${line#:source }"; then echo "Invalid input"; rc=1; fi ;;
    *) echo "alone $line" >> "$CALLS"
      case "$line" in *BROKEN*) echo "Invalid input"; rc=1 ;; esac ;;
  esac
done
exit "$rc"
"""


class SeedOneSession(unittest.TestCase):
    def setUp(self) -> None:
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir)
        shell = self.dir / "cypher-shell"
        shell.write_text(STAND_IN, encoding="utf-8")
        shell.chmod(0o755)
        self.seed = self.dir / "seed"
        self.seed.mkdir()
        # The two files of the shortest phase, omop-only.
        text = (ROOT / "neo4j/seed.sh").read_text(encoding="utf-8")
        phase = text[text.index('= "omop-only"') : text.index('= "phase26-only"')]
        self.files = re.findall(r'run_file "\$SEED_DIR"/(\S+\.cypher)', phase)
        self.assertEqual(2, len(self.files))
        for name in self.files:
            self.put(name, "fine")

    def put(self, name: str, text: str) -> None:
        (self.seed / name).write_text(f"{text} {name}\n", encoding="utf-8")

    def run_seed(self, one_session: str = "1") -> tuple[int, str, list[str]]:
        calls = self.dir / "calls"
        calls.write_text("", encoding="utf-8")
        env = {
            **os.environ,
            "PATH": f"{self.dir}:{os.environ['PATH']}",
            "CALLS": str(calls),
            "SEED_DIR": str(self.seed),
            "SEED_PHASE": "omop-only",
            "SEED_ONE_SESSION": one_session,
        }
        done = subprocess.run(
            ["bash", str(ROOT / "neo4j/seed.sh")], env=env, capture_output=True, text=True
        )
        return done.returncode, done.stdout, calls.read_text(encoding="utf-8").splitlines()

    def test_loads_every_file_once_and_in_order(self) -> None:
        code, out, calls = self.run_seed()
        self.assertEqual(0, code, out)
        self.assertEqual([f"session {name}" for name in self.files], calls)
        self.assertIn("SEED_COMPLETE", out)

    def test_without_the_switch_each_file_has_its_own_session(self) -> None:
        code, out, calls = self.run_seed(one_session="0")
        self.assertEqual(0, code, out)
        self.assertEqual([f"alone fine {name}" for name in self.files], calls)

    def test_a_broken_file_fails_the_run_and_is_named(self) -> None:
        self.put(self.files[1], "BROKEN")
        code, out, _ = self.run_seed()
        self.assertEqual(1, code, out)
        self.assertIn("SEED_FAILED: 1 file(s)", out)
        self.assertIn("  - OMOP standard concept ids", out)

    def test_an_error_the_second_pass_does_not_repeat_still_fails(self) -> None:
        self.put(self.files[0], "FLAKY")
        code, out, _ = self.run_seed()
        self.assertEqual(1, code, out)
        self.assertIn("one session for all files", out)

    def test_a_session_that_ends_early_fails(self) -> None:
        self.put(self.files[0], "STOP")
        code, out, _ = self.run_seed()
        self.assertEqual(1, code, out)
        self.assertIn("after starting 1 of 2 files", out)

    def test_a_missing_file_fails(self) -> None:
        (self.seed / self.files[0]).unlink()
        code, out, _ = self.run_seed()
        self.assertEqual(1, code, out)
        self.assertIn("file not found", out)

    def test_every_phase_loads_its_queue_before_it_verifies(self) -> None:
        text = (ROOT / "neo4j/seed.sh").read_text(encoding="utf-8")
        verifying = text.count('echo "=== Verifying ==="')
        loaded = re.findall(r'load_queued\n *echo ""\n *echo "=== Verifying ==="', text)
        self.assertGreater(verifying, 0)
        self.assertEqual(verifying, len(loaded))


if __name__ == "__main__":
    unittest.main()
