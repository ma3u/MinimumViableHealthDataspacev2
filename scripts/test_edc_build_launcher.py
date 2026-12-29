# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""runtimes/edc/build-launcher.sh with a stand-in for Gradle, no network.

A 429 from Maven Central must move the build to the mirror at once, a failing
unit test must fail it on the first try (ADR-031), and a build that needs no
mirror must not ask one (#1578).

    python3 -m unittest scripts/test_edc_build_launcher.py -v
"""

from __future__ import annotations

import os
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "runtimes/edc/build-launcher.sh"
REFUSED = "Could not GET 'x'. Received status code 429 from server: Too Many Requests"

# Answers with the next line of $ANSWERS ("ok" or the error to print) and
# notes which mirror it was called with. `sleep` only notes how long.
GRADLE = """#!/bin/sh
echo "gradle $* mirror=${MAVEN_MIRROR:-none}" >> "$CALLS"
answer="$(head -n 1 "$ANSWERS")"
tail -n +2 "$ANSWERS" > "$ANSWERS.rest" && mv "$ANSWERS.rest" "$ANSWERS"
echo "$answer"
[ "$answer" = ok ]
"""
SLEEP = '#!/bin/sh\necho "sleep $1" >> "$CALLS"\n'


class BuildLauncher(unittest.TestCase):
    def build(self, *answers: str) -> tuple[int, list[str], str]:
        with tempfile.TemporaryDirectory() as tmp:
            here = Path(tmp)
            for name, text in (("gradle", GRADLE), ("sleep", SLEEP)):
                (here / name).write_text(text)
                (here / name).chmod(0o755)
            (here / "answers").write_text("\n".join(answers) + "\n")
            (here / "calls").touch()
            env = {k: v for k, v in os.environ.items() if k != "MAVEN_MIRROR"}
            env |= {
                "PATH": f"{here}:{env['PATH']}",
                "ANSWERS": str(here / "answers"),
                "CALLS": str(here / "calls"),
            }
            r = subprocess.run(
                ["sh", str(SCRIPT), "controlplane"], env=env, capture_output=True, text=True
            )
            return r.returncode, (here / "calls").read_text().splitlines(), r.stdout

    def test_a_build_that_works_asks_no_mirror(self) -> None:
        code, calls, _ = self.build("ok")
        self.assertEqual(0, code)
        self.assertEqual(
            ["gradle --no-daemon -q :controlplane:test :controlplane:shadowJar mirror=none"], calls
        )

    def test_a_429_goes_on_with_the_mirror_at_once(self) -> None:
        code, calls, out = self.build(REFUSED, "ok")
        self.assertEqual(0, code)
        self.assertEqual(2, len(calls), calls)
        self.assertIn("mirror=none", calls[0])
        self.assertIn("mirror=https://maven-central.storage-download.googleapis.com/", calls[1])
        self.assertIn("429", out)

    def test_a_failing_unit_test_fails_the_build_at_once(self) -> None:
        code, calls, out = self.build("There were failing tests", "ok")
        self.assertEqual(1, code)
        self.assertEqual(1, len(calls), calls)
        self.assertIn("There were failing tests", out)

    def test_a_failing_unit_test_after_the_mirror_fails_too(self) -> None:
        code, calls, _ = self.build(REFUSED, "There were failing tests", "ok")
        self.assertEqual(1, code)
        self.assertEqual(2, len(calls), calls)

    def test_a_mirror_that_refuses_is_waited_out_and_then_given_up(self) -> None:
        code, calls, _ = self.build(REFUSED, REFUSED, REFUSED, REFUSED, "ok")
        self.assertEqual(1, code)
        self.assertEqual(4, sum(c.startswith("gradle") for c in calls), calls)
        self.assertEqual(["sleep 60", "sleep 120"], [c for c in calls if c.startswith("sleep")])


if __name__ == "__main__":
    unittest.main()
