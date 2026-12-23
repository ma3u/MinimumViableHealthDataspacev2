# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""freshEHR's template annotations rewritten to Xt-EHR 1.0.0 (#1386).

    python3 -m unittest scripts/openehr/test_xtehr_rewrite.py
"""

from __future__ import annotations

import json
import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import xtehr_rewrite as r  # noqa: E402

REPORT = HERE / "report"

# 0.2.1 and 1.0.0 in miniature: EHDSProcedure.code tightened, date[x]
# renamed, typeOfPropensity gone (EHDSAllergyIntolerance has a curated
# successor list in xtehr_drift), EHDSDosaging renamed as a model.
OLD = {
    "EHDSProcedure": {
        "EHDSProcedure": {"cardinality": "0..*", "binding": "", "types": []},
        "EHDSProcedure.code": {"cardinality": "0..1", "binding": "", "types": ["CodeableConcept"]},
        "EHDSProcedure.date[x]": {"cardinality": "0..1", "binding": "", "types": ["dateTime"]},
    },
    "EHDSAllergyIntolerance": {
        "EHDSAllergyIntolerance.typeOfPropensity": {"cardinality": "0..1", "binding": "", "types": []},
    },
    "EHDSDosaging": {
        "EHDSDosaging.sequence": {"cardinality": "0..1", "binding": "", "types": ["integer"]},
    },
}
NEW = {
    "EHDSProcedure": {
        "EHDSProcedure": {"cardinality": "0..*", "binding": "", "types": []},
        "EHDSProcedure.code": {"cardinality": "1..1", "binding": "", "types": ["CodeableConcept"]},
        "EHDSProcedure.procedureDate[x]": {"cardinality": "0..1", "binding": "", "types": ["dateTime"]},
    },
    "EHDSAllergyIntolerance": {},
    "EHDSDosage": {
        "EHDSDosage.dosageDetails.sequence": {"cardinality": "0..1", "binding": "", "types": ["integer"]},
    },
}
OLD_TEXT = {
    "EHDSProcedure.code": {"short": "Code", "definition": "Code identifying the procedure"},
    "EHDSProcedure.date[x]": {"short": "Date", "definition": "Date of the procedure"},
    "EHDSDosaging.sequence": {"short": "Order", "definition": "Order of the step"},
}
NEW_TEXT = {
    "EHDSProcedure.code": {"short": "Code", "definition": "Concept code identifying the procedure"},
    "EHDSProcedure.procedureDate[x]": {"short": "Date", "definition": "Date or period of the procedure"},
    "EHDSDosage.dosageDetails.sequence": {"short": "Step order", "definition": "Order of the step"},
}


def plan(annotation):
    return r.plan(annotation, OLD, NEW, OLD_TEXT, NEW_TEXT)


# Written the way freshEHR's tooling writes JSON: `"key" : value`, two
# spaces, no newline at the end.
TEMPLATE = """{
  "@type" : "TEMPLATE",
  "annotations" : {
    "documentation" : {
      "en" : {
        "/content[at0001]" : {
          "mapTargetFhirPath" : "EHDSProcedure.date[x]",
          "mapTargetDefinition" : "Date of the procedure",
          "mapTargetCardinality" : "0..1",
          "mapTargetName" : "date"
        },
        "/content[at0002]" : {
          "mapTargetFhirPath" : "EHDSProcedure.code",
          "mapTargetDefinition" : "Kodierung der Prozedur, \\"wie geschrieben\\"",
          "mapTargetCardinality" : "0..1",
          "mapTargetName" : "code",
          "rank" : 2,
          "flags" : [ true, null, -1.5e3 ]
        },
        "/content[at0003]" : {
          "mapTargetFhirPath" : "Procedure.status",
          "mapTargetName" : "status"
        }
      }
    }
  }
}"""


class Scanner(unittest.TestCase):
    def test_each_string_member_points_at_its_literal(self):
        text = '{ "a" : "x\\"y", "b" : [ 1, { "c" : "ä" } ], "d" : false }'
        objects = r.string_members(text)
        self.assertEqual(len(objects), 2)
        for members in objects:
            for start, end, value in members.values():
                self.assertEqual(json.loads(text[start:end]), value)
        self.assertEqual(objects[0]["a"][2], 'x"y')
        self.assertNotIn("b", objects[0])
        self.assertEqual(objects[1]["c"][2], "ä")

    def test_refuses_trailing_text(self):
        with self.assertRaises(ValueError):
            r.string_members('{ "a" : "b" } x')


class Name(unittest.TestCase):
    def test_the_old_element_name_follows_the_path(self):
        self.assertEqual(r.new_name("M.date[x]", "M.procedureDate[x]", "date[x]"), "procedureDate[x]")
        self.assertEqual(r.new_name("M.date[x]", "M.procedureDate[x]", "date"), "procedureDate")

    def test_a_name_written_by_hand_stays(self):
        self.assertIsNone(r.new_name("M.date[x]", "M.procedureDate[x]", "Datum"))


class Plan(unittest.TestCase):
    def test_a_moved_path_takes_its_successors_name_and_copied_text(self):
        changes, record = plan(
            {
                "mapTargetFhirPath": "EHDSProcedure.date[x]",
                "mapTargetName": "date",
                "mapTargetCardinality": "0..1",
                "mapTargetDefinition": "Date of the procedure",
            }
        )
        self.assertEqual(record["status"], "moved")
        self.assertEqual(
            changes,
            {
                "mapTargetFhirPath": "EHDSProcedure.procedureDate[x]",
                "mapTargetName": "procedureDate",
                "mapTargetDefinition": "Date or period of the procedure",
            },
        )

    def test_a_valid_path_takes_the_cardinality_it_had_copied(self):
        changes, record = plan(
            {"mapTargetFhirPath": "EHDSProcedure.code", "mapTargetCardinality": "0..1", "mapTargetName": "code"}
        )
        self.assertEqual(record["status"], "valid")
        self.assertEqual(changes, {"mapTargetCardinality": "1..1"})

    def test_values_written_by_hand_stay(self):
        changes, _ = plan(
            {
                "mapTargetFhirPath": "EHDSProcedure.code",
                "mapTargetCardinality": "1..*",
                "mapTargetDefinition": "Our own words",
            }
        )
        self.assertEqual(changes, {})

    def test_a_copied_short_text_is_replaced_by_the_new_short(self):
        changes, _ = plan({"mapTargetFhirPath": "EHDSDosaging.sequence", "mapTargetDefinition": "Order"})
        self.assertEqual(changes["mapTargetDefinition"], "Step order")
        self.assertEqual(changes["mapTargetFhirPath"], "EHDSDosage.dosageDetails.sequence")

    def test_surrounding_whitespace_is_cleaned_on_a_valid_path(self):
        changes, _ = plan({"mapTargetFhirPath": " EHDSProcedure.code "})
        self.assertEqual(changes, {"mapTargetFhirPath": "EHDSProcedure.code"})

    def test_a_removed_path_is_left_for_freshehr(self):
        changes, record = plan({"mapTargetFhirPath": "EHDSAllergyIntolerance.typeOfPropensity"})
        self.assertEqual((changes, record["status"]), ({}, "removed"))
        self.assertTrue(record["note"])

    def test_fhir_paths_are_not_ours_to_touch(self):
        changes, record = plan({"mapTargetFhirPath": "Procedure.status"})
        self.assertEqual((changes, record["status"]), ({}, "not EHDS"))


class Rewrite(unittest.TestCase):
    def setUp(self):
        self.text, self.records = r.rewrite(TEMPLATE, OLD, NEW, OLD_TEXT, NEW_TEXT)

    def test_only_annotation_values_change(self):
        before, after = TEMPLATE.splitlines(), self.text.splitlines()
        self.assertEqual(len(before), len(after))
        changed = [(a, b) for a, b in zip(before, after) if a != b]
        self.assertEqual(len(changed), 4)
        for a, b in changed:
            key = re.match(r'\s*"(\w+)" : ', a).group(1)
            self.assertIn(key, r.KEYS)
            self.assertEqual(a.split(" : ")[0], b.split(" : ")[0])
        self.assertFalse(self.text.endswith("\n"))

    def test_the_result_parses_and_keeps_what_it_did_not_change(self):
        doc = json.loads(self.text)["annotations"]["documentation"]["en"]
        self.assertEqual(doc["/content[at0001]"]["mapTargetFhirPath"], "EHDSProcedure.procedureDate[x]")
        self.assertEqual(doc["/content[at0002]"]["mapTargetDefinition"], 'Kodierung der Prozedur, "wie geschrieben"')
        self.assertEqual(doc["/content[at0002]"]["flags"], [True, None, -1500.0])
        self.assertEqual(doc["/content[at0003]"]["mapTargetFhirPath"], "Procedure.status")

    def test_records_one_per_ehds_annotation(self):
        self.assertEqual([x["status"] for x in self.records], ["moved", "valid"])
        self.assertEqual(self.records[1]["changes"], {"mapTargetCardinality": ["0..1", "1..1"]})

    def test_a_second_run_changes_nothing(self):
        again, records = r.rewrite(self.text, OLD, NEW, OLD_TEXT, NEW_TEXT)
        self.assertEqual(again, self.text)
        self.assertTrue(all(not x["changes"] for x in records))


class Check(unittest.TestCase):
    def test_lists_paths_not_in_the_model_and_cardinalities_that_differ(self):
        mapped = {
            "EHDSProcedure.code": {"templates": ["P"], "cardinality": ["0..1"]},
            "EHDSProcedure.procedureDate[x]": {"templates": ["P"], "cardinality": ["0..1"]},
            "EHDSAllergyIntolerance.typeOfPropensity": {"templates": ["A"], "cardinality": []},
        }
        result, left, differs = r.check(mapped, NEW)
        self.assertEqual(
            result, {"mapped": 3, "in 1.0.0": 2, "not in 1.0.0": 1, "cardinality differs": 1}
        )
        self.assertEqual(left[0]["path"], "EHDSAllergyIntolerance.typeOfPropensity")
        self.assertEqual((differs[0]["written"], differs[0]["model"]), (["0..1"], "1..1"))


class Report(unittest.TestCase):
    def setUp(self):
        self.report = json.loads((REPORT / "xtehr-rewrite.json").read_text())
        self.patch = (REPORT / "freshehr-xtehr-1.0.0.patch").read_text()
        self.drift = json.loads((REPORT / "xtehr-drift.json").read_text())

    def test_pins_match_the_drift_report(self):
        self.assertEqual(self.report["freshehr"], self.drift["freshehr"])
        self.assertEqual(self.report["xtehr"]["current"], self.drift["xtehr"]["current"])

    def test_the_patch_changes_annotation_values_and_nothing_else(self):
        removed = [l for l in self.patch.splitlines() if l.startswith("-") and not l.startswith("---")]
        added = [l for l in self.patch.splitlines() if l.startswith("+") and not l.startswith("+++")]
        self.assertEqual(len(removed), len(added))
        self.assertEqual(len(added), sum(self.report["summary"]["values changed"].values()))
        for line in removed + added:
            self.assertRegex(line, r'^[-+]\s*"mapTarget(FhirPath|Name|Cardinality|Definition)" : ')

    def test_what_is_left_is_what_the_drift_check_found_removed(self):
        removed = {x["path"] for x in self.drift["paths"] if x["status"] == "removed"}
        self.assertEqual({x["path"] for x in self.report["left"]}, removed)
        self.assertEqual(self.report["after"]["not in 1.0.0"], len(removed))
        self.assertEqual(self.report["after"]["cardinality differs"], len(self.report["cardinality differs"]))

    def test_moved_paths_follow_the_drift_reports_successors(self):
        successors = {x["path"]: x["successor"] for x in self.drift["paths"] if "successor" in x}
        for records in self.report["templates"].values():
            for x in records:
                if x["status"] == "moved":
                    self.assertEqual(x["successor"], successors[x["path"]], x["path"])

    def test_markdown_has_its_sections_and_no_em_dash(self):
        md = (REPORT / "xtehr-rewrite.md").read_text()
        for heading in ("## Summary", "## Left for freshEHR", "## Moved paths"):
            self.assertIn(heading, md)
        self.assertNotIn("\u2014", md)
        for row in self.report["left"]:
            self.assertIn(row["path"], md)


if __name__ == "__main__":
    unittest.main()
