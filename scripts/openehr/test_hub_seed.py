# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""The openEHR records as a seed for the live hub (scripts/openehr/hub_seed.py, ADR-127)."""

from __future__ import annotations

import json
import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import hub_seed  # noqa: E402
import path1  # noqa: E402

ROOT = HERE.parents[1]
SEED = hub_seed.OUT.read_text(encoding="utf-8")
SEED_SH = (ROOT / "neo4j" / "seed.sh").read_text(encoding="utf-8")
FOUND = hub_seed.compositions()


class TheCommittedSeed(unittest.TestCase):
    def test_is_what_the_generator_writes(self):
        self.assertEqual(SEED, hub_seed.render(FOUND), "run python3 scripts/openehr/hub_seed.py")

    def test_holds_the_records_path_1_reported(self):
        report = json.loads((path1.REPORT / "path1.json").read_text(encoding="utf-8"))
        graph = report["openEHR alone"]["graph"]
        self.assertEqual(
            {label: n for label, n in hub_seed.records(FOUND).items()},
            {label: graph["L3"][label]["openEHR"] for label in path1.L3_LABELS},
        )
        self.assertEqual(len(set(re.findall(r"openehr-import-[0-9a-f-]+", SEED))), graph["provenance"]["provenance"])

    def test_leaves_out_what_path_1_refuses(self):
        refused = [c["file"] for c in FOUND if c["refused"]]
        self.assertEqual(refused, ["scripts/openehr/compositions/P2-patient-summary.json"])
        self.assertNotIn(f"seededFrom = '{refused[0]}'", SEED)

    def test_has_no_bare_create_no_delete_and_no_open_parameter(self):
        code = "\n".join(line for line in SEED.splitlines() if not line.startswith("//"))
        self.assertIsNone(re.search(r"(?m)^\s*(CREATE|DELETE|DETACH|REMOVE)\b", code))
        self.assertNotIn("$", code)

    def test_every_patient_match_leaves_out_app_and_sandbox_accounts(self):
        matches = re.findall(r"MATCH \(p:Patient \{resourceId: '[^']+'\}\)\n(.*)", SEED)
        self.assertGreater(len(matches), 0)
        self.assertEqual(set(matches), {"WHERE coalesce(p.sandbox, false) = false AND p.appAccount IS NULL"})

    def test_marks_a_written_record_of_a_person_who_opted_out(self):
        tags = SEED.count("SET n.sourceSystem = 'openEHR'")
        self.assertGreater(tags, 0)
        self.assertEqual(SEED.count("WHEN p:OptedOut THEN [1] ELSE [] END | SET n:OptedOut)"), tags)
        self.assertEqual(SEED.count("WHEN p:OwnUseOnly THEN [1] ELSE [] END | SET n:OwnUseOnly)"), tags)


class Literals(unittest.TestCase):
    def test_escapes_and_types(self):
        self.assertEqual(hub_seed.lit("O'Neil \\ x\n"), "'O\\'Neil \\\\ x\\n'")
        self.assertEqual(hub_seed.lit([1, 2.5, None, True]), "[1, 2.5, null, true]")
        self.assertEqual(hub_seed.lit({"a": "b"}), "{a: 'b'}")
        with self.assertRaises(TypeError):
            hub_seed.lit(object())

    def test_a_changed_importer_statement_stops_the_generator(self):
        with self.assertRaises(SystemExit):
            hub_seed.replaced("UNWIND $items AS row", "UNWIND $rows AS row", "")


class SeedSh(unittest.TestCase):
    """The order the seed depends on, in every phase that runs it."""

    def phase(self, name: str) -> str:
        return SEED_SH.split(f'if [ "${{SEED_PHASE:-}}" = "{name}" ]; then', 1)[1].split("\nfi\n", 1)[0]

    def test_the_records_come_after_the_records_they_confirm_and_before_release_9(self):
        full = SEED_SH.split('\nrun_file "$SEED_DIR"/init-schema.cypher "schema"\n', 1)[1]
        for text in (self.phase("demo-only"), full):
            self.assertLess(text.index("seed-persona-overview.cypher"), text.index("run_openehr_seed"))
            self.assertLess(text.index("run_openehr_seed"), text.index("/register-healthdcat-ap-r9.cypher"))

    def test_the_fast_path_runs_only_the_openehr_files(self):
        only = self.phase("openehr-only")
        self.assertIn("run_openehr_seed", only)
        self.assertLess(only.index("register-eehrxf-profiles.cypher"), only.index("run_openehr_seed"))
        self.assertNotIn("fhir-to-omop-transform", only)
        workflow = (ROOT / ".github" / "workflows" / "neo4j-seed.yml").read_text(encoding="utf-8")
        self.assertIn("          - openehr-only\n", workflow)


if __name__ == "__main__":
    unittest.main()
