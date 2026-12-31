# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for discharge_template.py and its mapping set. No network."""

from __future__ import annotations

import re
import sys
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import discharge_template as dt  # noqa: E402

NS = {"o": "http://schemas.openehr.org/v1"}
MAPPINGS = dt.ROOT / "services" / "openehr" / "fhirconnect"
ADL = '''archetype (adl_version=1.4)
\tX
definition
\tEVALUATION[at0000]
ontology
\tterm_definitions = <
\t\t["de"] = <
\t\t\titems = <
\t\t\t\t["at0000"] = <
\t\t\t\t\ttext = <"Zusammenfassung">
\t\t\t\t>
\t\t\t>
\t\t>
\t\t["en"] = <
\t\t\titems = <
\t\t\t\t["at0000"] = <
\t\t\t\t\ttext = <"A \\"quoted\\" name">
\t\t\t\t\tdescription = <"Two
\t\t\t\t\tlines">
\t\t\t\t>
\t\t\t>
\t\t>
\t\t["es-ar"] = <
\t\t\titems = <
\t\t\t\t["at0000"] = <
\t\t\t\t\ttext = <"Resumen">
\t\t\t\t>
\t\t\t>
\t\t>
'''


def names(pattern: str) -> list[str]:
    return [
        re.search(r"^  name: \"?([^\"\n]+)", p.read_text(), re.M).group(1)
        for p in sorted(MAPPINGS.rglob(pattern))
        if ".context." not in p.name
    ]


def shape(root, archetype: str) -> list:
    """Every tag, attribute and text of the first entry of this archetype."""
    for node in root.iter(f"{{{NS['o']}}}children"):
        if node.findtext("o:archetype_id/o:value", namespaces=NS) == archetype:
            return [(e.tag, sorted(e.attrib.items()), " ".join((e.text or "").split())) for e in node.iter()]
    raise AssertionError(f"no {archetype}")


class Terms(unittest.TestCase):
    def test_reads_the_english_terms_only(self):
        self.assertEqual(dt.terms(ADL), {"at0000": {"text": 'A "quoted" name', "description": "Two lines"}})


class Template(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = ET.parse(dt.OUT).getroot()

    def test_holds_the_stay_and_the_sections_in_order(self):
        content = next(
            a
            for a in self.root.findall("o:definition/o:attributes", NS)
            if a.findtext("o:rm_attribute_name", namespaces=NS) == "content"
        )
        self.assertEqual(
            [c.findtext("o:term_definitions/o:items", namespaces=NS) for c in content.findall("o:children", NS)],
            [
                "Admission",
                "Hospital discharge diagnoses",
                "Significant procedures",
                "Discharge medication",
                "Allergies and intolerances",
                "Hospital course",
            ],
        )

    def test_every_archetype_names_its_nodes(self):
        for node in self.root.iter(f"{{{NS['o']}}}children"):
            if node.find("o:archetype_id", NS) is not None:
                codes = {t.get("code") for t in node.findall("o:term_definitions", NS)}
                self.assertIn("at0000", codes, node.findtext("o:archetype_id/o:value", namespaces=NS))

    def test_an_order_needs_its_medicine(self):
        elements = {
            e.findtext("o:node_id", namespaces=NS): e
            for e in self.root.iter(f"{{{NS['o']}}}children")
            if e.findtext("o:rm_type_name", namespaces=NS) == "ELEMENT"
        }
        self.assertEqual(elements["at0070"].findtext("o:occurrences/o:lower", namespaces=NS), "1")
        self.assertEqual(elements["at0009"].findtext("o:occurrences/o:lower", namespaces=NS), "0")

    def test_diagnosis_procedure_and_allergies_are_the_eps_ones(self):
        eps = ET.parse(dt.EPS).getroot()
        for archetype in ("openEHR-EHR-EVALUATION.problem_diagnosis.v1", "openEHR-EHR-ACTION.procedure.v1", *dt.ALLERGIES):
            self.assertEqual(shape(self.root, archetype), shape(eps, archetype))


class Mappings(unittest.TestCase):
    def test_no_model_name_is_taken_twice(self):
        # openFHIR holds one model mapper per name; the second to load fails.
        found = names("*.yml") + names("*.yaml")
        self.assertEqual(sorted(found), sorted(set(found)))

    def test_the_context_lists_mappers_that_exist(self):
        listed = re.findall(r'^    - "([^"]+)"', (MAPPINGS / "hdr" / "hdr.context.yml").read_text(), re.M)
        self.assertEqual([n for n in listed if n not in names("*.yml")], [])
        self.assertEqual([n for n in names("hdr/*.yml") if n not in listed], [])

    def test_sections_in_the_mapping_are_the_templates(self):
        mapping = (MAPPINGS / "hdr" / "hdr.transfer_summary.v1.yml").read_text()
        for name in re.findall(r"name/value='([^']+)'", mapping):
            self.assertIn(f"<list>{name}</list>", dt.OUT.read_text())


if __name__ == "__main__":
    unittest.main()
