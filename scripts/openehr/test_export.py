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
            {"subject": "sandbox-demo", "templateId": export.SUMMARY_TEMPLATE, "refused": [], "notLoaded": {"Device": 1}},
            {"subject": "P1", "templateId": export.SUMMARY_TEMPLATE, "refused": [], "notLoaded": {}},
            {"subject": "P1", "templateId": "KDS_Laborbericht", "refused": [], "notLoaded": {"DiagnosticReport": 1}},
        ]
        self.assertEqual(
            export.left_out(results),
            {
                "P2": ["composition refused: openFHIR repeats 84114007 2 times, the composition holds it 1"],
                "sandbox-demo": ["1 Device not loaded"],
            },
        )

    def test_tally_counts_passes_and_groups_errors(self):
        index = {"a.json": ("bundle-eps-eu", "export", "P1.json"), "b.json": ("bundle-eps-eu", "export", "P2.json")}
        issue = {"severity": "error", "details": {"text": "If a date has a time, it must have a timezone"}, "expression": ["Condition.onset"]}
        result = export.tally(index, {"a.json": [issue, issue]})
        self.assertEqual(result["bundle-eps-eu"]["tested"], 2)
        self.assertEqual(result["bundle-eps-eu"]["passed"], 1)
        self.assertEqual(sum(result["bundle-eps-eu"]["errors"].values()), 2)


def lab_report(*results, laboratory="AlphaKlinik Berlin, Zentrallabor (fictional)", **extra) -> dict:
    """A laboratory report document with (code, value) results in mg/dL."""
    return {
        "entry": [{"resource": {"resourceType": "DiagnosticReport", "performer": [{"display": laboratory}]}}]
        + [
            {
                "resource": {
                    "resourceType": "Observation",
                    "status": "final",
                    "code": {"coding": [{"code": code}]},
                    "effectiveDateTime": "2026-08-21T08:30:00Z",
                    "valueQuantity": {"value": value, "unit": "mg/dL"},
                    **extra,
                }
            }
            for code, value in results
        ]
    }


class LabComparison(unittest.TestCase):
    def test_the_same_report_lost_nothing(self):
        report = lab_report(("2089-1", 132), referenceRange=[{"high": {"value": 115}}])
        self.assertEqual(export.lab_comparison(report, [report]), {"documents": 1, "results": 1, "different": [], "lost": []})

    def test_a_changed_an_absent_and_an_added_value_differ(self):
        before = lab_report(("2089-1", 132), ("2093-3", 205))
        after = lab_report(("2089-1", 133), ("4548-4", 7))
        self.assertEqual(export.lab_comparison(before, [after])["different"], ["2089-1", "2093-3", "4548-4"])

    def test_what_the_cdr_lost_is_named(self):
        before = lab_report(("2089-1", 132), referenceRange=[{}], extension=[{}])
        after = lab_report(("2089-1", 132), laboratory="Laboratory not named on the report")
        self.assertEqual(
            export.lab_comparison(before, [after])["lost"],
            ["the laboratory's name", "1 reference ranges", "1 sources on the paper"],
        )

    def test_the_originals_are_the_reports_the_round_trip_commits(self):
        self.assertEqual(sorted(export.lab_originals()), ["P1", "P2", "sandbox-demo"])

    def test_no_document_loses_every_value(self):
        result = export.lab_comparison(lab_report(("2089-1", 132)), [])
        self.assertEqual((result["documents"], result["different"]), (0, ["2089-1"]))


REPORT = {
    "people": {"P1": {"Condition": 7}, "P2": {"Condition": 0}},
    "importedRecords": 7,
    "missing": {"P1": {}, "P2": {}},
    "leftOut": {"P2": ["composition refused: openFHIR repeats 84114007"]},
    "profiles": {"bundle-eps-eu": {"tested": 2, "passed": 2, "errors": {}}, "condition-eu-core": {"tested": 7, "passed": 7, "errors": {}}, "bundle-lab-report-eu": {"tested": 1, "passed": 1, "errors": {}}, "bundle-hdr-eu": {"tested": 1, "passed": 1, "errors": {}}},
    "importedLabValues": 5,
    "labMissing": {"P1": {}},
    "dischargeReport": {"documents": 1, "facts": 7, "different": [], "lost": ["the author's name"]},
    "labReports": {"P1": {"documents": 1, "results": 5, "different": [], "lost": ["5 reference ranges"]}},
}


class Stay(unittest.TestCase):
    def document(self, reason="386661006", course=None):
        section = {"code": {"coding": [{"code": "8648-8"}]}, **(course or {"text": {"div": "seven days"}})}
        return {
            "entry": [
                {"resource": {"resourceType": "Composition", "section": [section]}},
                {"resource": {"resourceType": "Encounter", "period": {"end": "2026-03-09"}, "reasonCode": [{"coding": [{"code": reason}]}]}},
                {"resource": {"resourceType": "Condition", "code": {"coding": [{"code": "233604007"}]}, "onsetDateTime": "2026-03-01"}},
            ]
        }

    def test_names_what_differs_and_what_is_lost(self):
        same = export.stay_comparison(self.document(), [self.document()])
        self.assertEqual((same["different"], same["lost"]), ([], []))
        after = self.document(reason="1", course={"emptyReason": {"coding": [{"code": "unavailable"}]}})
        found = export.stay_comparison(self.document(), [after])
        self.assertEqual(found["different"], ["reason"])
        self.assertEqual(found["lost"], ["the hospital course (free text)"])

    def test_no_document_is_every_fact_different(self):
        found = export.stay_comparison(self.document(), [])
        self.assertEqual((found["documents"], len(found["different"])), (0, 8))

    def test_a_medicine_is_the_same_in_the_request_and_contained(self):
        medicine = {"coding": [{"code": "1650143"}]}
        rest = {"resourceType": "MedicationRequest", "authoredOn": "2026-03-09T10:00:00+01:00"}
        documents = []
        for request in (
            {**rest, "medicationCodeableConcept": medicine, "dosageInstruction": [{"text": "one a day"}]},
            {**rest, "contained": [{"resourceType": "Medication", "code": medicine}], "authoredOn": "2026-03-09"},
        ):
            documents.append(self.document())
            documents[-1]["entry"].append({"resource": request})
        found = export.stay_comparison(documents[0], [documents[1]])
        self.assertEqual((found["different"], found["lost"]), ([], ["the dosage (free text)"]))
        gone = export.stay_comparison(documents[0], [self.document()])
        self.assertEqual(gone["different"], ["discharge medication"])

    def test_an_allergy_is_compared_with_its_criticality(self):
        allergy = {"resourceType": "AllergyIntolerance", "code": {"coding": [{"code": "91936005"}]}, "criticality": "high"}
        original, same, weaker = self.document(), self.document(), self.document()
        original["entry"].append({"resource": allergy})
        same["entry"].append({"resource": allergy})
        weaker["entry"].append({"resource": {**allergy, "criticality": "low"}})
        self.assertEqual(export.stay_comparison(original, [same])["different"], [])
        self.assertEqual(export.stay_comparison(original, [weaker])["different"], ["allergies"])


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

    def test_a_lab_value_in_no_report_fails(self):
        # Before the results took their report's category, all 12 were missing.
        bad = {**REPORT, "labMissing": {"P1": {"Observation": ["openehr-a"]}}}
        self.assertEqual(self.failing(bad), ["Every lab value path 1 imported is in a laboratory report"])

    def test_no_lab_value_at_all_fails(self):
        bad = {**REPORT, "importedLabValues": 0, "labReports": {}}
        self.assertEqual(len(self.failing(bad)), 3)

    def test_a_lab_report_split_or_not_tested_fails(self):
        check = "Each laboratory report is one document, tested as an EU lab Bundle"
        split = {"P1": {**REPORT["labReports"]["P1"], "documents": 2}}
        self.assertEqual(self.failing({**REPORT, "labReports": split}), [check])
        untested = {k: v for k, v in REPORT["profiles"].items() if k != "bundle-lab-report-eu"}
        self.assertEqual(self.failing({**REPORT, "profiles": untested}), [check])

    def test_a_lab_value_that_changed_fails(self):
        changed = {"P1": {**REPORT["labReports"]["P1"], "different": ["2089-1"]}}
        self.assertEqual(self.failing({**REPORT, "labReports": changed}), ["Value, unit, day and status are the ones the CDR was given"])

    def test_a_stay_that_changed_or_was_not_tested_fails(self):
        changed = {**REPORT["dischargeReport"], "different": ["reason"]}
        self.assertEqual(
            self.failing({**REPORT, "dischargeReport": changed}),
            ["Dates, reason, origin, destination, diagnoses, procedures, discharge medication and allergies are the ones the CDR was given"],
        )
        untested = {k: v for k, v in REPORT["profiles"].items() if k != export.STAY_PROFILE}
        self.assertEqual(
            self.failing({**REPORT, "profiles": untested}),
            ["The stay is one discharge report, tested as an EU HDR Bundle"],
        )

    def test_the_report_shows_what_was_left_out(self):
        text = export.markdown({**REPORT, "verdicts": export.verdicts(REPORT)})
        self.assertIn("| `P2` | 0 (none) | 0 | composition refused: openFHIR repeats 84114007 |", text)
        self.assertIn("| `P1` | 5 | 5 | 5 reference ranges |", text)
        self.assertNotIn("FAIL", text)


if __name__ == "__main__":
    unittest.main()
