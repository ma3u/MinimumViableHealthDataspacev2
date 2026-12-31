# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for templates.py, on the committed templates and mappings."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import path1  # noqa: E402
import templates  # noqa: E402


class Reading(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.templates = {t["templateId"]: t for t in templates.templates()}
        cls.contexts = {c["templateId"]: c for c in templates.contexts()}

    def test_the_templates_with_their_versions(self):
        self.assertEqual(sorted(self.templates), ["EPS Patient Summary", "Hospital Discharge Report", "KDS_Laborbericht"])
        self.assertEqual(self.templates["EPS Patient Summary"]["version"], "1.1.0-alpha.5")
        self.assertEqual(self.templates["KDS_Laborbericht"]["version"], "1.1.0")
        self.assertEqual(self.templates["Hospital Discharge Report"]["version"], "0.2.0-alpha")
        self.assertEqual(self.templates["KDS_Laborbericht"]["language"], "de")

    def test_eps_binds_its_problem_qualifiers_to_snomed(self):
        bindings = self.templates["EPS Patient Summary"]["bindings"]
        self.assertEqual(len(bindings), 11)
        self.assertEqual({b["terminology"] for b in bindings}, {"SNOMED-CT"})
        established = [b for b in bindings if b["atCode"] == "at0018"][0]
        self.assertEqual((established["display"], established["code"]), ("Established", "14657009"))
        self.assertEqual(self.templates["KDS_Laborbericht"]["bindings"], [])

    def test_contexts_name_the_profile_each_mapping_writes(self):
        self.assertEqual(
            self.contexts["EPS Patient Summary"]["profileUrl"],
            "http://hl7.org/fhir/uv/ips/StructureDefinition/Composition-uv-ips",
        )
        self.assertTrue(self.contexts["KDS_Laborbericht"]["profileUrl"].startswith("https://www.medizininformatik-initiative.de/"))
        for context in self.contexts.values():
            self.assertIn(context["profileUrl"], templates.EEHRXF_TARGET)


class Helpers(unittest.TestCase):
    def test_bound_code(self):
        self.assertEqual(templates.bound_code("[SNOMED-CT::288526004]"), "288526004")
        self.assertEqual(templates.bound_code("288526004"), "288526004")
        self.assertEqual(templates.bound_code(" [LOINC::2339-0] "), "2339-0")

    def test_literals(self):
        self.assertEqual(templates.q("it's"), "'it\\'s'")
        self.assertEqual(templates.q(""), "null")
        self.assertEqual(templates.q(None), "null")
        self.assertEqual(templates.q(False), "false")
        self.assertEqual(templates.q(["a", "b"]), "['a', 'b']")

    def test_mapping_id_carries_the_template_version(self):
        template = {"templateId": "T", "version": "1.0"}
        binding = {"archetype": "openEHR-EHR-X.y.v1", "atCode": "at0001", "terminology": "SNOMED-CT", "code": "1"}
        self.assertEqual(templates.mapping_id(template, binding), "openehr:openEHR-EHR-X.y.v1::at0001->snomed:1@T 1.0")


class Generated(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = templates.cypher(templates.templates(), templates.contexts())

    def test_committed_cypher_is_current(self):
        self.assertEqual(templates.OUT.read_text(encoding="utf-8"), self.text, "run scripts/openehr/templates.py")

    def test_merge_only_and_never_validated(self):
        self.assertNotIn("CREATE ", self.text)
        self.assertNotIn("m.validated = true", self.text)
        self.assertEqual(self.text.count("MERGE (t)-[m:MAPS_TO]->(p)"), 3)

    def test_bindings_never_claim_the_record_source(self):
        self.assertIn("cm.sourceSystem = 'openehr-local'", self.text)
        self.assertNotIn("cm.sourceSystem = 'openEHR'", self.text)

    def test_bindings_of_an_earlier_version_go(self):
        # mapping_id names the version, so a new one would leave the old ones bound.
        delete = next(p for p in path1.statements(self.text) if p.endswith("DETACH DELETE cm"))
        for template in templates.templates():
            for binding in template["bindings"]:
                if binding["terminology"] in templates.TERMINOLOGY:
                    ending = templates.mapping_id(template, binding).rsplit("@", 1)[1]
                    self.assertIn(f"'@{ending}'", delete)

    def test_path1_splits_it_into_statements(self):
        parts = path1.statements(self.text)
        self.assertEqual(len(parts), 10)  # 2 deletes, 3 templates, 3 MAPS_TO, 2 binding blocks
        self.assertTrue(all(not p.endswith(";") for p in parts))
        # A semicolon inside a literal stays in its statement.
        self.assertTrue(any("IPS; the mapping" in p for p in parts))


class Statements(unittest.TestCase):
    def test_comments_and_empty_chunks_go(self):
        text = "// head\nMATCH (n) RETURN n;\n\n// only a comment;\nRETURN 'a;b';\n"
        self.assertEqual(path1.statements(text), ["MATCH (n) RETURN n", "RETURN 'a;b'"])


if __name__ == "__main__":
    unittest.main()
