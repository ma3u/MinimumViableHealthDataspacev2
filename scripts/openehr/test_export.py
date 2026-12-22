# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for export.py's helpers (no network, no Neo4j, no validator)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import export  # noqa: E402


class Helpers(unittest.TestCase):
    def test_demographics_come_from_identified_samples_only(self):
        samples = {
            "samples": [
                {"identity": {"kind": "identified"}, "patient": {"id": "P1", "name": "Maria Schmidt", "gender": "female", "birthDate": "1979-03-15"}},
                {"identity": {"kind": "pseudonymous"}, "patient": {"id": "P1", "name": "Patient 0a1b2c3d"}},
                {"identity": {"kind": "identified"}, "patient": {}},
            ]
        }
        self.assertEqual(
            export.demographics(samples),
            {"P1": {"name": "Maria Schmidt", "gender": "female", "birthDate": "1979-03-15"}},
        )

    def test_missing_lists_imported_ids_the_document_lacks(self):
        imported = {"Condition": ["openehr-a", "openehr-b"], "Procedure": ["openehr-c"]}
        document = {"entry": [{"resource": {"id": "x", "identifier": [{"value": "openehr-a"}]}}, {"fullUrl": "openehr-c"}]}
        self.assertEqual(export.missing(imported, document), {"Condition": ["openehr-b"]})

    def test_left_out_names_refusals_and_types_the_loader_skips(self):
        results = [
            {"subject": "P2", "templateId": export.SUMMARY_TEMPLATE, "refused": ["84114007 2 times, the composition holds it 1"], "notLoaded": {}},
            {"subject": "sandbox-demo", "templateId": export.SUMMARY_TEMPLATE, "refused": [], "notLoaded": {"AllergyIntolerance": 1}},
            {"subject": "P1", "templateId": export.SUMMARY_TEMPLATE, "refused": [], "notLoaded": {}},
            {"subject": "P1", "templateId": "KDS_Laborbericht", "refused": [], "notLoaded": {"DiagnosticReport": 1}},
        ]
        self.assertEqual(
            export.left_out(results),
            {
                "P2": ["composition refused: openFHIR repeats 84114007 2 times, the composition holds it 1"],
                "sandbox-demo": ["1 AllergyIntolerance not loaded"],
            },
        )

    def test_tally_counts_passes_and_groups_errors(self):
        index = {"a.json": ("bundle-eps-eu", "export", "P1.json"), "b.json": ("bundle-eps-eu", "export", "P2.json")}
        issue = {"severity": "error", "details": {"text": "If a date has a time, it must have a timezone"}, "expression": ["Condition.onset"]}
        result = export.tally(index, {"a.json": [issue, issue]})
        self.assertEqual(result["bundle-eps-eu"]["tested"], 2)
        self.assertEqual(result["bundle-eps-eu"]["passed"], 1)
        self.assertEqual(sum(result["bundle-eps-eu"]["errors"].values()), 2)


REPORT = {
    "people": {"P1": {"Condition": 7}, "P2": {"Condition": 0}},
    "importedRecords": 7,
    "missing": {"P1": {}, "P2": {}},
    "leftOut": {"P2": ["composition refused: openFHIR repeats 84114007"]},
    "profiles": {"bundle-eps-eu": {"tested": 2, "passed": 2, "errors": {}}, "condition-eu-core": {"tested": 7, "passed": 7, "errors": {}}},
}


class Verdicts(unittest.TestCase):
    def failing(self, report: dict) -> list[str]:
        return [v["check"] for v in export.verdicts(report) if not v["passed"]]

    def test_a_complete_valid_export_passes(self):
        self.assertEqual(self.failing(REPORT), [])

    def test_a_record_missing_from_its_document_fails(self):
        bad = {**REPORT, "missing": {"P1": {"Condition": ["openehr-a"]}, "P2": {}}}
        self.assertEqual(self.failing(bad), ["Every record path 1 imported is in the person's Patient Summary"])

    def test_a_document_not_tested_as_a_bundle_fails(self):
        bad = {**REPORT, "profiles": {**REPORT["profiles"], "bundle-eps-eu": {"tested": 1, "passed": 1, "errors": {}}}}
        self.assertEqual(self.failing(bad), ["Each document is tested as an EPS Bundle"])

    def test_a_failing_profile_fails(self):
        bad = {**REPORT, "profiles": {**REPORT["profiles"], "condition-eu-core": {"tested": 7, "passed": 1, "errors": {"x": 6}}}}
        self.assertEqual(self.failing(bad), ["Every document and entry passes its EEHRxF profile"])

    def test_the_report_shows_what_was_left_out(self):
        text = export.markdown({**REPORT, "verdicts": export.verdicts(REPORT)})
        self.assertIn("| `P2` | 0 (none) | 0 | composition refused: openFHIR repeats 84114007 |", text)
        self.assertNotIn("FAIL", text)


if __name__ == "__main__":
    unittest.main()
