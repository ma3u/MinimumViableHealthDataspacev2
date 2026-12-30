# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for scripts/openehr/roundtrip.py (#1386 A2). No network.

    python3 -m unittest discover -s scripts/openehr -p "test_*.py" -v
"""

from __future__ import annotations

import json
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import roundtrip  # noqa: E402


def document(type_code: str, *resources: dict, sections: list | None = None) -> dict:
    composition = {
        "resourceType": "Composition",
        "type": {"coding": [{"system": "http://loinc.org", "code": type_code}]},
        "section": sections or [],
    }
    return {
        "resourceType": "Bundle",
        "type": "document",
        "entry": [{"resource": composition}] + [{"resource": r} for r in resources],
    }


PATIENT = {
    "resourceType": "Patient",
    "id": "9fcadfa3",
    "identifier": [{"system": roundtrip.PATIENT_RECORD_SYSTEM, "value": "P1"}],
}


def condition(code: str, **fields) -> dict:
    return {"resourceType": "Condition", "code": {"coding": [{"code": code}]}, **fields}


class Routing(unittest.TestCase):
    def test_patient_summary_goes_to_the_eps_template(self):
        self.assertEqual(roundtrip.template_for(document("60591-5"))[0], "EPS Patient Summary")

    def test_lab_report_goes_to_the_kds_template(self):
        self.assertEqual(roundtrip.template_for(document("11502-2"))[0], "KDS_Laborbericht")

    def test_discharge_report_goes_to_the_hubs_own_template(self):
        self.assertEqual(roundtrip.template_for(document("34105-7"))[0], "Hospital Discharge Report")

    def test_references_exist_and_are_not_the_hubs_documents(self):
        # Path 1, the export and the hub seed read documents(); none may take a reference example.
        for path in roundtrip.REFERENCES:
            self.assertTrue(path.is_file(), path)
            self.assertNotIn(path.name, [p.name for p in roundtrip.documents()])
        self.assertNotEqual(roundtrip.REFERENCE_NAMESPACE, roundtrip.SUBJECT_NAMESPACE)

    def test_other_documents_have_no_template(self):
        self.assertIsNone(roundtrip.template_for(document("57133-1")))
        self.assertIsNone(roundtrip.template_for({"resourceType": "Bundle", "entry": []}))

    def test_subject_is_the_hub_record_id_not_the_resource_id(self):
        self.assertEqual(roundtrip.subject_id(document("60591-5", PATIENT)), "P1")

    def test_subject_falls_back_to_the_resource_id(self):
        self.assertEqual(roundtrip.subject_id(document("60591-5", {"resourceType": "Patient", "id": "x"})), "x")

    def test_every_template_file_exists(self):
        for _, file_name in roundtrip.TEMPLATES.values():
            self.assertTrue((roundtrip.TEMPLATES_DIR / file_name).is_file(), file_name)


class Flatten(unittest.TestCase):
    def test_drops_ids_references_and_narrative(self):
        leaves = roundtrip.flatten(
            {"id": "a", "meta": {"x": 1}, "text": {"div": "<div/>"}, "subject": {"reference": "urn:uuid:1", "display": "P"}}
        )
        self.assertEqual(leaves, {("subject.display", "P")})

    def test_lists_lose_their_positions(self):
        leaves = roundtrip.flatten({"coding": [{"code": "a"}, {"code": "b"}]})
        self.assertEqual(leaves, {("coding.code", "a"), ("coding.code", "b")})

    def test_numbers_compare_by_value_and_booleans_stay_booleans(self):
        self.assertEqual(roundtrip.flatten({"value": 7.6, "ok": True}), {("value", "7.6"), ("ok", "true")})
        self.assertEqual(roundtrip.flatten({"value": 132}), roundtrip.flatten({"value": 132.0}))


class Compare(unittest.TestCase):
    def test_kept_changed_lost_added(self):
        before = document("60591-5", condition("1", onsetDateTime="2002-07-01", note=[{"text": "n"}]))
        after = document("60591-5", condition("1", onsetDateTime="2002-07-01T00:00:00", severity={"text": "mild"}))
        fields = roundtrip.compare(before, after)["Condition"]["fields"]
        self.assertEqual(fields["code.coding.code"]["kept"], 1)
        self.assertEqual(fields["onsetDateTime"]["changed"], 1)
        self.assertEqual(fields["onsetDateTime"]["example"], ["2002-07-01", "2002-07-01T00:00:00"])
        self.assertEqual(fields["note.text"]["lost"], 1)
        self.assertEqual(fields["severity.text"]["added"], 1)

    def test_resources_pair_by_code_not_by_position(self):
        before = document("60591-5", condition("1", note=[{"text": "one"}]), condition("2", note=[{"text": "two"}]))
        after = document("60591-5", condition("2", note=[{"text": "two"}]), condition("1", note=[{"text": "one"}]))
        fields = roundtrip.compare(before, after)["Condition"]["fields"]
        self.assertEqual(fields["note.text"], {"kept": 2, "example": None})

    def test_a_missing_resource_type_counts_every_field_lost(self):
        before = document("60591-5", {"resourceType": "Immunization", "status": "completed"})
        entry = roundtrip.compare(before, document("60591-5"))["Immunization"]
        self.assertEqual((entry["in"], entry["out"]), (1, 0))
        self.assertEqual(entry["fields"]["status"]["lost"], 1)

    def test_summarise_adds_up_every_type(self):
        before = document("60591-5", condition("1", note=[{"text": "n"}]))
        totals = roundtrip.summarise(roundtrip.compare(before, document("60591-5", condition("1"))))
        self.assertEqual(totals["lost"], 1)
        self.assertGreater(totals["kept"], 0)


class Adapt(unittest.TestCase):
    def empty_section(self, code: str, reason_code: str = "unavailable", text: str | None = None) -> dict:
        reason = {"coding": [{"system": "http://terminology.hl7.org/CodeSystem/list-empty-reason", "code": reason_code}]}
        if text:
            reason["text"] = text
        return {"title": "s", "code": {"coding": [{"system": "http://loinc.org", "code": code}]}, "emptyReason": reason}

    def test_no_information_gets_the_template_statement(self):
        bundle = document("60591-5", sections=[self.empty_section("48765-2")])
        adapted, notes = roundtrip.adapt(bundle)
        reason = roundtrip.composition_of(adapted)["section"][0]["emptyReason"]
        self.assertEqual(reason["text"], "No information about allergies")
        self.assertEqual(len(notes), 1)
        self.assertNotIn("text", roundtrip.composition_of(bundle)["section"][0]["emptyReason"], "input untouched")

    def test_a_reason_with_text_is_left_alone(self):
        _, notes = roundtrip.adapt(document("60591-5", sections=[self.empty_section("48765-2", text="none known")]))
        self.assertEqual(notes, [])

    def test_other_reasons_and_unknown_sections_are_left_alone(self):
        _, notes = roundtrip.adapt(document("60591-5", sections=[self.empty_section("48765-2", "nilknown")]))
        self.assertEqual(notes, [])
        _, notes = roundtrip.adapt(document("60591-5", sections=[self.empty_section("10160-0")]))
        self.assertEqual(notes, [], "medication summary has no statement in the EPS template")

    def test_a_section_with_entries_is_left_alone(self):
        section = self.empty_section("11450-4")
        section["entry"] = [{"reference": "urn:uuid:1"}]
        _, notes = roundtrip.adapt(document("60591-5", sections=[section]))
        self.assertEqual(notes, [])


class Mask(unittest.TestCase):
    SINCE = datetime(2026, 12, 22, 11, 0, tzinfo=timezone.utc)

    def test_version_uids_are_masked(self):
        uid = "f08a2ccc-6f02-43ed-94fb-0177c260cf9d::ehrbase.alpha-klinik.local::1"
        self.assertEqual(roundtrip.mask({"uid": {"value": uid}}, self.SINCE), {"uid": {"value": "<version uid>"}})

    def test_times_of_the_run_are_masked_and_earlier_ones_kept(self):
        masked = roundtrip.mask(
            ["2026-12-22T11:23:37.539545399Z", "2026-12-22T12:23:37+01:00", "2026-11-20T09:00:00Z", "2002-07-01"],
            self.SINCE,
        )
        self.assertEqual(masked, ["<time of the run>", "<time of the run>", "2026-11-20T09:00:00Z", "2002-07-01"])

    def test_report_is_plain_json_after_masking(self):
        json.dumps(roundtrip.mask({"a": [1, None, "x"]}, self.SINCE))



class Sample(unittest.TestCase):
    """What openFHIR returns is made the same on every run (as_sample)."""

    since = datetime(2026, 12, 22, 12, 0, tzinfo=timezone.utc)
    source = {
        "resourceType": "Bundle",
        "timestamp": "2026-03-01T09:00:00+01:00",
        "entry": [
            {"resource": {"resourceType": "Composition", "date": "2026-03-01T09:00:00+01:00"}},
            {"resource": {"resourceType": "Observation", "identifier": [{"value": "0f8fad5b-d9cb-469f-a165-70867728950e"}]}},
        ],
    }

    def result(self, a: str, b: str) -> dict:
        return {
            "resourceType": "Bundle",
            "timestamp": "2026-12-22T12:30:01Z",
            "entry": [
                {"fullUrl": f"urn:uuid:{a}", "resource": {"resourceType": "Composition", "date": "2026-12-22T12:30:01Z",
                 "section": [{"entry": [{"reference": f"urn:uuid:{b}"}]}]}},
                {"fullUrl": f"urn:uuid:{b}", "resource": {"resourceType": "Observation",
                 "identifier": [{"value": "0f8fad5b-d9cb-469f-a165-70867728950e"}], "effectiveDateTime": "2025-05-01"}},
            ],
        }

    def test_two_runs_give_the_same_sample(self):
        one = roundtrip.as_sample(self.result("11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"), self.source, self.since)
        two = roundtrip.as_sample(self.result("33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"), self.source, self.since)
        self.assertEqual(one, two)

    def test_references_still_point_at_their_entry(self):
        out = roundtrip.as_sample(self.result("11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"), self.source, self.since)
        self.assertEqual(out["entry"][0]["resource"]["section"][0]["entry"][0]["reference"], out["entry"][1]["fullUrl"])
        self.assertEqual(out["entry"][0]["fullUrl"], "urn:uuid:00000000-0000-4000-8000-000000000001")

    def test_run_times_become_the_document_date_and_others_stay(self):
        out = roundtrip.as_sample(self.result("11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"), self.source, self.since)
        self.assertEqual(out["timestamp"], "2026-03-01T09:00:00+01:00")
        self.assertEqual(out["entry"][0]["resource"]["date"], "2026-03-01T09:00:00+01:00")
        self.assertEqual(out["entry"][1]["resource"]["effectiveDateTime"], "2025-05-01")

    def test_a_uuid_the_source_carries_is_kept(self):
        out = roundtrip.as_sample(self.result("11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"), self.source, self.since)
        self.assertEqual(out["entry"][1]["resource"]["identifier"][0]["value"], "0f8fad5b-d9cb-469f-a165-70867728950e")


if __name__ == "__main__":
    unittest.main()
