# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""The committed code mapping seed and what it promises (#1219, ADR-103).

No network: these tests read neo4j/seed-code-mappings.cypher as committed and
check it against the builder's tables and the seeds it covers.

    python3 -m unittest discover -s scripts/terminology -p "test_*.py" -v
"""

from __future__ import annotations

import importlib.util
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SEED = (ROOT / "neo4j" / "seed-code-mappings.cypher").read_text()
SEED_SH = (ROOT / "neo4j" / "seed.sh").read_text()
SCHEMA = (ROOT / "neo4j" / "init-schema.cypher").read_text()

spec = importlib.util.spec_from_file_location(
    "build_code_mappings", Path(__file__).with_name("build_code_mappings.py")
)
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)

EQUIVALENCES = {"equivalent", "wider", "narrower", "inexact"}
ROW = re.compile(r"\{mappingId: '([^']+)', source: '([^']+)'.*?equivalence: '([a-z]+)'")


def statements() -> list[str]:
    body = "\n".join(l for l in SEED.splitlines() if not l.strip().startswith("//"))
    return [s.strip() for s in body.split(";\n") if s.strip()]


class SeedTest(unittest.TestCase):
    def test_mapping_ids_are_unique_and_carry_the_target_version(self):
        ids = [m.group(1) for m in ROW.finditer(SEED)]
        self.assertGreater(len(ids), 70)
        self.assertEqual(len(ids), len(set(ids)))
        for mid in ids:
            self.assertRegex(mid, r"^[a-z]+:[^-]+->[a-z]+:[^@]+@.+$")

    def test_every_equivalence_is_an_r4_conceptmap_value(self):
        for m in ROW.finditer(SEED):
            self.assertIn(m.group(3), EQUIVALENCES, m.group(1))

    def test_every_mapping_says_who_validated_it_and_that_nobody_reviewed_it(self):
        rows = [l for l in SEED.splitlines() if l.lstrip().startswith("{mappingId:")]
        for line in rows:
            self.assertIn("validatedBy: 'scripts/terminology/build_code_mappings.py", line)
            self.assertIn("reviewStatus: 'unreviewed'", line)
            self.assertIn("targetVersion: '", line)
            self.assertIn("sourceVersion: '", line)

    def test_every_hub_prescription_code_has_an_atc_code(self):
        atc = {m.group(2) for m in ROW.finditer(SEED) if "->atc:" in m.group(1)}
        # RxNav lists no active concept for these; nothing codes them. Two are
        # seeded, two are Synthea prescriptions on the hub.
        inactive = {"261222", "1598339", "749762", "757594"}
        # Left unmapped on purpose, each with its reason in the builder.
        unmapped = set(builder.ATC_NONE)
        self.assertEqual(set(builder.hub_rxcuis()) - inactive - unmapped, atc)

    def test_the_synthea_codes_on_the_hub_are_mapped_where_their_concept_is(self):
        synthea = set(builder.hub_rxcuis()) - set(
            re.findall(r"\{code: '(\d+)', omop", (ROOT / "neo4j" / "seed-omop-concept-ids.cypher").read_text())
        )
        self.assertGreaterEqual(len(synthea), 50)
        # Tramadol and Humulin 70/30, both seen unmapped on ehds.mabu.red.
        self.assertIn("rxnorm:835603->atc:", SEED)
        self.assertIn("rxnorm:106892->atc:A10AD01", SEED)
        # A mapping is written only where its RxNorm concept is in the graph,
        # so a freshly seeded graph gets no mapping that links to nothing.
        for block in SEED.split("] AS m")[1:]:
            stmt = block.split(";")[0]
            if "CodeMapping" in stmt and "RxNormConcept {rxcui: m.source}" in stmt:
                self.assertLess(
                    stmt.index("MATCH ("),
                    stmt.index("MERGE (cm:CodeMapping"),
                    stmt[:80],
                )

    def test_the_rare_diseases_get_their_orphacode(self):
        for sct, orpha in builder.ORPHA_MATCH.items():
            self.assertIn(f"sct:{sct}->orpha:{orpha}@", SEED)

    def test_a_rare_disease_brings_its_snomed_concept(self):
        # No patient on the hub has tuberculosis, so its concept came from
        # nowhere and the mapping had no FROM_CODE (2026-11-30).
        self.assertEqual(SEED.count(builder.ORPHA_CYPHER), 1)
        self.assertIn("MERGE (s:SnomedConcept {conceptId: m.source})", builder.ORPHA_CYPHER)
        self.assertNotIn("MATCH (s:SnomedConcept {conceptId: m.source})", builder.ORPHA_CYPHER)

    def test_every_hub_snomed_code_is_checked_against_the_gps(self):
        flagged = set()
        for s in statements():
            if "snomedGps" in s:
                flagged |= set(re.findall(r"'(\d+)'", s.split("AS code")[0]))
        self.assertEqual(flagged, set(builder.hub_snomed()))

    def test_every_statement_seeks_a_literal_label_on_its_key(self):
        # The Azure seed stalled on `label IN labels(n)` (#1288).
        for s in statements():
            self.assertNotIn("labels(", s)
            for m in re.finditer(r"MATCH \((\w*):(\w+)(.)", s):
                self.assertEqual(m.group(3), " ", f"MATCH without a key: {s[:80]}")

    def test_the_schema_constrains_every_new_label(self):
        for label, key in [
            ("CodeMapping", "mappingId"),
            ("AtcCode", "code"),
            ("EdqmDoseForm", "code"),
            ("OrphaCode", "code"),
        ]:
            self.assertRegex(
                SCHEMA,
                rf"CREATE CONSTRAINT \w+ IF NOT EXISTS FOR \(\w+:{label}\) REQUIRE \w+\.{key} IS UNIQUE;",
            )
        self.assertIn("ON (cm.sourceSystem, cm.sourceCode)", SCHEMA)

    def test_seed_sh_loads_it_after_the_terminology_keys_in_both_paths(self):
        runs = [l.strip() for l in SEED_SH.splitlines() if "run_file" in l]
        idx = [i for i, l in enumerate(runs) if "seed-code-mappings.cypher" in l]
        self.assertEqual(len(idx), 2)
        for i in idx:
            before = " ".join(runs[:i])
            self.assertIn("migrate-terminology-key-types.cypher", before)
            self.assertIn("seed-omop-concept-ids.cypher", before)


class BuilderTest(unittest.TestCase):
    def test_atc_choices_name_the_route(self):
        for ingredient, code in builder.ATC_CHOICE.items():
            self.assertRegex(code, r"^[A-Z]\d\d[A-Z]{2}\d\d$", ingredient)

    def test_cypher_literals_escape_quotes(self):
        self.assertEqual(builder.q("Crohn's"), "'Crohn\\'s'")
        self.assertEqual(builder.q(True), "true")
        self.assertEqual(builder.q(None), "null")

    def test_hub_icd10_reads_the_generator_table(self):
        codes = builder.hub_icd10()
        self.assertIn("I25.10", codes)
        self.assertIn("J45.9", codes)


if __name__ == "__main__":
    unittest.main()
