# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for path1.py: the pure parts, no CDR, openFHIR or Neo4j."""

import sys
import unittest
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import path1  # noqa: E402

UID = "2c6e2a7e-c86f-4698-86ad-132d44d4e271::ehrbase.alpha-klinik.local::1"


def coded(system, code):
    return {"coding": [{"system": system, "code": code}]}


def problem(code):
    return {
        "archetype_node_id": "openEHR-EHR-EVALUATION.problem_diagnosis.v1",
        "data": {
            "items": [
                {
                    "value": {
                        "value": "x",
                        "defining_code": {"terminology_id": {"value": "http://snomed.info/sct"}, "code_string": code},
                    }
                }
            ]
        },
    }


class KnownOnly(unittest.TestCase):
    def test_leaves_out_and_counts_people_the_graph_does_not_hold(self):
        found = [{"subject": s, "uid": str(n)} for n, s in enumerate(["P1", "P1", "sandbox-demo", "sandbox-demo", "P2"])]
        kept, left_out = path1.split_known(found, {"P1", "P2", "P3"})
        self.assertEqual([c["uid"] for c in kept], ["0", "1", "4"])
        self.assertEqual(left_out, {"sandbox-demo": 2})

    def test_nothing_known_keeps_nothing(self):
        self.assertEqual(path1.split_known([{"subject": "P1"}], set()), ([], {"P1": 1}))


class Keys(unittest.TestCase):
    def test_base_uid_and_system(self):
        self.assertEqual(path1.base_uid(UID), "2c6e2a7e-c86f-4698-86ad-132d44d4e271")
        self.assertEqual(path1.system_of(UID), "ehrbase.alpha-klinik.local")
        self.assertEqual(path1.system_of("no-system"), "")

    def test_record_key_is_stable_across_versions(self):
        a = path1.record_key(UID, "Condition", 0)
        self.assertEqual(a, path1.record_key(UID.replace("::1", "::2"), "Condition", 0))
        self.assertTrue(a.startswith("openehr-"))
        self.assertNotEqual(a, path1.record_key(UID, "Condition", 1))
        self.assertNotEqual(a, path1.record_key(UID, "Observation", 0))

    def test_provenance_is_per_version(self):
        self.assertNotEqual(path1.provenance_id(UID), path1.provenance_id(UID.replace("::1", "::2")))
        self.assertEqual(path1.provenance_id(UID), path1.provenance_id(UID))


class KeyedBundle(unittest.TestCase):
    FHIR = {
        "resourceType": "Bundle",
        "entry": [
            {"resource": {"resourceType": "Composition"}},
            {
                "fullUrl": "urn:uuid:r",
                "resource": {
                    "resourceType": "DiagnosticReport",
                    "effectiveDateTime": "2026-08-21T08:30:00Z",
                    "result": [{"reference": "urn:uuid:o1"}],
                },
            },
            {"fullUrl": "urn:uuid:o1", "resource": {"resourceType": "Observation", "code": coded("http://loinc.org", "2339-0")}},
            {
                "fullUrl": "urn:uuid:o2",
                "resource": {"resourceType": "Observation", "effectiveDateTime": "2026-01-01", "code": coded("x", "y")},
            },
            {"fullUrl": "urn:uuid:c", "resource": {"resourceType": "Condition", "code": coded("s", "1")}},
            {"fullUrl": "urn:uuid:a", "resource": {"resourceType": "AllergyIntolerance", "code": coded("s", "2")}},
            {"fullUrl": "urn:uuid:d", "resource": {"resourceType": "Device"}},
        ],
    }

    def test_patient_leads_and_wrapper_goes(self):
        bundle, skipped, _ = path1.keyed_bundle(self.FHIR, "P1", UID)
        types = [e["resource"]["resourceType"] for e in bundle["entry"]]
        self.assertEqual(types, ["Patient", "Observation", "Observation", "Condition", "AllergyIntolerance"])
        self.assertEqual(bundle["entry"][0]["resource"]["id"], "P1")
        self.assertEqual(skipped, Counter({"DiagnosticReport": 1, "Device": 1}))

    def test_keys_are_stable(self):
        first, _, _ = path1.keyed_bundle(self.FHIR, "P1", UID)
        second, _, _ = path1.keyed_bundle(self.FHIR, "P1", UID)
        self.assertEqual([e["resource"]["id"] for e in first["entry"]], [e["resource"]["id"] for e in second["entry"]])
        self.assertEqual(first["entry"][1]["resource"]["id"], path1.record_key(UID, "Observation", 0))
        self.assertEqual(first["entry"][3]["resource"]["id"], path1.record_key(UID, "Condition", 0))

    def test_result_takes_its_reports_time_only_when_it_has_none(self):
        bundle, _, dated = path1.keyed_bundle(self.FHIR, "P1", UID)
        self.assertEqual(dated, 1)
        self.assertEqual(bundle["entry"][1]["resource"]["effectiveDateTime"], "2026-08-21T08:30:00Z")
        self.assertEqual(bundle["entry"][2]["resource"]["effectiveDateTime"], "2026-01-01")

    def categorised(self, *, report=None, result=None) -> list:
        """The category the result is loaded with, given its report's and its own."""
        observation = {"resourceType": "Observation", "code": coded("http://loinc.org", "2339-0")}
        if result:
            observation["category"] = result
        entries = [
            {"resource": {"resourceType": "DiagnosticReport", "result": [{"reference": "urn:uuid:o1"}], "category": report or []}},
            {"fullUrl": "urn:uuid:o1", "resource": observation},
        ]
        bundle, _, _ = path1.keyed_bundle({"entry": entries}, "P1", UID)
        return bundle["entry"][1]["resource"].get("category")

    def test_result_of_a_laboratory_report_is_a_laboratory_result(self):
        # What openFHIR writes for KDS_Laborbericht: the category on the report only.
        lab = [{"coding": [{"system": "http://loinc.org", "code": "26436-6"}, {"code": "LAB"}], "text": "laboratory"}]
        self.assertEqual(self.categorised(report=lab)[0]["coding"][0]["code"], "laboratory")

    def test_category_is_never_guessed_or_replaced(self):
        self.assertIsNone(self.categorised())
        self.assertIsNone(self.categorised(report=[{"coding": [{"code": "RAD"}]}]))
        own = [{"coding": [{"code": "vital-signs"}]}]
        self.assertEqual(self.categorised(report=[{"coding": [{"code": "LAB"}]}], result=own), own)

    def test_source_is_not_changed(self):
        path1.keyed_bundle(self.FHIR, "P1", UID)
        self.assertNotIn("id", self.FHIR["entry"][2]["resource"])
        self.assertNotIn("effectiveDateTime", self.FHIR["entry"][2]["resource"])


class InStay(unittest.TestCase):
    def document(self, **composition):
        return {
            "entry": [
                {"fullUrl": "urn:c", "resource": {"resourceType": "Composition", "section": [{"entry": [{"reference": "urn:d"}, {"reference": "urn:p"}, {"reference": "urn:m"}]}], **composition}},
                {"fullUrl": "urn:e", "resource": {"resourceType": "Encounter", "class": {"code": "IMP"}, "period": {"start": "2026-03-02"}}},
                {"fullUrl": "urn:d", "resource": {"resourceType": "Condition"}},
                {"fullUrl": "urn:p", "resource": {"resourceType": "Procedure"}},
                {"fullUrl": "urn:m", "resource": {"resourceType": "MedicationRequest", "category": [{"coding": [{"code": "discharge"}]}]}},
                {"fullUrl": "urn:o", "resource": {"resourceType": "Condition"}},
            ]
        }

    def test_the_sections_records_are_linked_to_the_stay(self):
        import load_fhir_neo4j as loader

        bundle, _, _ = path1.keyed_bundle(self.document(encounter={"reference": "urn:e"}), "P1", UID)
        rows = loader.parse_bundle_data(bundle, "")["stay_rows"]
        stay = path1.record_key(UID, "Encounter", 0)
        # The third Condition is in no section, so nothing says it is about the stay.
        self.assertEqual(rows["Condition"], [{"id": path1.record_key(UID, "Condition", 0), "encounter": stay}])
        self.assertEqual(rows["Procedure"], [{"id": path1.record_key(UID, "Procedure", 0), "encounter": stay}])
        self.assertEqual(
            rows["MedicationRequest"], [{"id": path1.record_key(UID, "MedicationRequest", 0), "encounter": stay}]
        )

    def test_a_document_without_its_stay_is_unchanged(self):
        for fhir in (self.document(), self.document(encounter={"reference": "urn:elsewhere"})):
            self.assertIs(path1.in_stay(fhir), fhir)


class Split(unittest.TestCase):
    def test_new_own_and_confirmed(self):
        rows = [{"id": "a"}, {"id": "b"}, {"id": "c"}]
        write, confirmed = path1.split(rows, {"a": None, "b": "self", "c": "4:x:7"})
        self.assertEqual([r["id"] for r in write], ["a", "b"])
        self.assertEqual(confirmed, {"c": "4:x:7"})

    def test_only(self):
        self.assertEqual(path1.only([{"id": "a"}, {"id": "b"}, {}], {"b"}), [{"id": "b"}])


class Multiplied(unittest.TestCase):
    def composition(self, *codes):
        return {"content": [problem(c) for c in codes]}

    def fhir(self, *codes):
        return {"entry": [{"resource": {"resourceType": "Condition", "code": coded("http://snomed.info/sct", c)}} for c in codes]}

    def test_each_code_as_often_as_held(self):
        self.assertEqual(path1.multiplied(self.composition("1", "2"), self.fhir("1", "2")), [])

    def test_a_record_overwritten_by_another(self):
        # openFHIR 3.0.8: the second of twelve problems takes the twelfth's values.
        held = [str(n) for n in range(12)]
        returned = list(held)
        returned[1] = "11"
        self.assertEqual(
            path1.multiplied(self.composition(*held), self.fhir(*returned)),
            ["11 2 times, the composition holds it 1"],
        )

    def test_a_code_the_composition_does_not_hold_is_a_mapping_constant(self):
        self.assertEqual(path1.multiplied(self.composition("1"), self.fhir("1", "9", "9")), [])

    def test_a_code_held_twice_may_come_back_twice(self):
        self.assertEqual(path1.multiplied(self.composition("1", "1"), self.fhir("1", "1")), [])

    def test_systems_are_compared_by_name(self):
        composition = {"content": [{"defining_code": {"terminology_id": {"value": "SNOMED-CT"}, "code_string": "1"}}]}
        self.assertEqual(path1.multiplied(composition, self.fhir("1", "1")), ["1 2 times, the composition holds it 1"])

    def test_only_records_path1_loads_count(self):
        fhir = {"entry": [{"resource": {"resourceType": "Device", "code": coded("http://snomed.info/sct", "1")}}] * 2}
        self.assertEqual(path1.multiplied(self.composition("1"), fhir), [])


class Guard(unittest.TestCase):
    def test_compare_wipes_only_its_own_container(self):
        with self.assertRaises(SystemExit):
            path1.guard("health-dataspace-neo4j")
        path1.guard("openehr-path1-neo4j")


if __name__ == "__main__":
    unittest.main()
