# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for vocabulary.py's helpers (no network, no Postgres, no Eos)."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import vocabulary as v  # noqa: E402


def concept(cid, code, vocabulary="SNOMED", standard="S", domain="Condition", invalid="V"):
    return {
        "CONCEPT_ID": cid, "CONCEPT_NAME": f"concept {cid}", "STANDARD_CONCEPT": standard,
        "INVALID_REASON": invalid, "CONCEPT_CODE": code, "DOMAIN_ID": domain,
        "VOCABULARY_ID": vocabulary, "CONCEPT_CLASS_ID": "Clinical Finding",
        "VALID_START_DATE": 0, "VALID_END_DATE": 4102358400000,
    }


LOG = """\
2026-12-22 16:47:34.074 UTC [30059] LOG:  execute <unnamed>: select c1_0.concept_id from public.concept c1_0 where c1_0.concept_id=$1
2026-12-22 16:47:34.074 UTC [30059] DETAIL:  Parameters: $1 = '9201'
2026-12-22 16:47:34.080 UTC [30060] LOG:  execute S_3: select c1_0.concept_id from public.concept c1_0 where c1_0.vocabulary_id=$1 and c1_0.concept_code=$2
2026-12-22 16:47:34.081 UTC [30060] DETAIL:  Parameters: $1 = 'SNOMED', $2 = '38341003'
2026-12-22 16:47:34.090 UTC [30059] LOG:  execute <unnamed>: select c1_0.concept_id from public.concept c1_0 where c1_0.concept_code=$1
2026-12-22 16:47:34.091 UTC [30059] DETAIL:  Parameters: $1 = 'mL/min/{1.73_m2}'
2026-12-22 16:47:34.095 UTC [30059] LOG:  execute <unnamed>: select ep1_0.ehr_id from public.ehr_to_person ep1_0 where ep1_0.ehr_id=$1
2026-12-22 16:47:34.096 UTC [30059] DETAIL:  Parameters: $1 = '5cf02bd5-b130-4bb0-a914-eef3c5f1ed4b'
2026-12-22 16:47:34.099 UTC [30059] LOG:  execute S_6: COMMIT
"""


class Rows(unittest.TestCase):
    def test_dates_are_days_from_epoch_milliseconds(self):
        self.assertEqual(v.day(0), "1970-01-01")
        self.assertEqual(v.day(4102358400000), "2099-12-31")
        self.assertEqual(v.day(None), "1970-01-01")

    def test_a_concept_becomes_a_cdm_row(self):
        r = v.row(concept(316866, "38341003"))
        self.assertEqual((r["concept_id"], r["standard_concept"], r["invalid_reason"]), (316866, "S", None))
        self.assertIsNone(v.row(concept(1, "x", standard="N"))["standard_concept"])
        self.assertEqual(v.row(concept(2, "y", invalid="D"))["invalid_reason"], "D")

    def test_only_the_exact_code_in_its_vocabulary_counts(self):
        hits = [concept(1, "3833"), concept(2, "38341003"), concept(3, "38341003", vocabulary="Read")]
        self.assertEqual([h["CONCEPT_ID"] for h in v.exact(hits, "SNOMED", "38341003")], [2])

    def test_maps_to_is_the_direct_non_standard_to_standard_link(self):
        related = [
            {"CONCEPT_ID": 8, "RELATIONSHIPS": [{"RELATIONSHIP_NAME": v.MAPS_TO, "RELATIONSHIP_DISTANCE": 1}]},
            {"CONCEPT_ID": 9, "RELATIONSHIPS": [{"RELATIONSHIP_NAME": v.MAPS_TO, "RELATIONSHIP_DISTANCE": 2}]},
            {"CONCEPT_ID": 7, "RELATIONSHIPS": [{"RELATIONSHIP_NAME": "Is a", "RELATIONSHIP_DISTANCE": 1}]},
        ]
        self.assertEqual(v.maps_to(related), [8])


class Log(unittest.TestCase):
    def test_pairs_each_statement_with_its_parameters(self):
        found = v.statements(LOG)
        self.assertEqual(len(found), 5)
        self.assertEqual(found[1][1], {1: "SNOMED", 2: "38341003"})
        self.assertEqual(found[4][1], {})

    def test_reads_ids_codes_and_code_only_lookups(self):
        self.assertEqual(v.asked(LOG), {"ids": [9201], "codes": [("", "mL/min/{1.73_m2}"), ("SNOMED", "38341003")]})

    def test_ignores_queries_on_other_tables(self):
        self.assertNotIn("5cf02bd5-b130-4bb0-a914-eef3c5f1ed4b", json.dumps(v.asked(LOG)))

    def test_merge_counts_only_what_is_new(self):
        manifest, new = v.merge({"ids": [0], "codes": [["SNOMED", "1"]]}, {"ids": [0, 9201], "codes": [("SNOMED", "1"), ("LOINC", "2")]})
        self.assertEqual(new, 2)
        self.assertEqual(manifest["codes"], [["LOINC", "2"], ["SNOMED", "1"]])
        self.assertEqual(v.merge(manifest, {"ids": [9201], "codes": [("LOINC", "2")]})[1], 0)


class Subset(unittest.TestCase):
    def fake(self):
        concepts = {
            0: concept(0, "No matching concept", vocabulary="None", standard="N", domain="Metadata"),
            9201: concept(9201, "IP", vocabulary="Visit", domain="Visit"),
            45: concept(45, "E11", vocabulary="ICD10", standard="N"),
            201826: concept(201826, "44054006"),
            8554: concept(8554, "%", vocabulary="UCUM", domain="Unit"),
        }
        calls = []

        def fetch(kind, arg):
            calls.append((kind, arg))
            if kind == "concept":
                return concepts.get(arg)
            if kind == "code":
                voc, code = arg
                return [c for c in concepts.values() if c["VOCABULARY_ID"] == voc and c["CONCEPT_CODE"] == code]
            if kind == "related":
                return [{"CONCEPT_ID": 201826, "RELATIONSHIPS": [{"RELATIONSHIP_NAME": v.MAPS_TO, "RELATIONSHIP_DISTANCE": 1}]}] if arg == 45 else []
            raise ValueError(kind)

        return fetch, calls

    def test_holds_what_was_asked_and_the_standard_concept_it_maps_to(self):
        fetch, _ = self.fake()
        sub = v.subset({"ids": [0, 9201], "codes": [["ICD10", "E11"]]}, fetch)
        self.assertEqual([c["concept_id"] for c in sub["concepts"]], [0, 45, 9201, 201826])
        self.assertEqual(sub["relationships"], [[45, 201826, "Maps to"], [201826, 45, "Mapped from"]])
        self.assertEqual(sub["unknown"], [])

    def test_a_code_alone_is_a_unit(self):
        fetch, calls = self.fake()
        sub = v.subset({"ids": [], "codes": [["", "%"], ["", "{INR}"]]}, fetch)
        self.assertEqual([c["concept_id"] for c in sub["concepts"]], [8554])
        self.assertEqual(sub["unknown"], [["UCUM", "{INR}"]])
        self.assertIn(("code", ("UCUM", "%")), calls)

    def test_lists_rather_than_guesses_what_the_service_does_not_know(self):
        fetch, _ = self.fake()
        sub = v.subset({"ids": [123], "codes": [["local", "at0131"]]}, fetch)
        self.assertEqual(sub["concepts"], [])
        self.assertEqual(sub["unknown"], [["id", "123"], ["local", "at0131"]])

    def test_concept_0_needs_no_mapping(self):
        fetch, calls = self.fake()
        v.subset({"ids": [0], "codes": []}, fetch)
        self.assertNotIn(("related", 0), calls)

    def test_sql_replaces_the_vocabulary_in_one_transaction_and_quotes(self):
        fetch, _ = self.fake()
        sub = v.subset({"ids": [9201], "codes": [["ICD10", "E11"]]}, fetch)
        sub["concepts"][0]["concept_name"] = "Crohn's"
        text = v.sql(sub)
        self.assertTrue(text.startswith("BEGIN;\nDELETE FROM concept_relationship;\nDELETE FROM concept;"))
        self.assertTrue(text.rstrip().endswith("COMMIT;"))
        self.assertIn("'Crohn''s'", text)
        self.assertEqual(text.count("INSERT INTO concept_relationship"), 2)


class Verdicts(unittest.TestCase):
    def report(self, **over):
        counts = {t: {"_rows": 0} for t in v.COUNTED}
        counts["person"] = {"_rows": 6}
        counts["condition_occurrence"] = {"_rows": 33, "condition_concept_id": {"rows": 33, "zero": 0}}
        counts["measurement"] = {"_rows": 12, "measurement_concept_id": {"rows": 12, "zero": 0},
                                 "unit_concept_id": {"rows": 12, "zero": 3}}
        r = {
            "manifest": {"ids": 9, "codes": 33},
            "subset": {"concepts": 39, "relationships": 6, "unknown": [["UCUM", "{INR}"]], "vocabularies": ["SNOMED"]},
            "eos": {"person": {"status": 200, "count": 6}, "ehr": {"status": 200, "body": {"amount of ehrs mapped": 6}}, "errors": []},
            "notInManifest": {"ids": [], "codes": []},
            "counts": counts,
        }
        r.update(over)
        return r

    def test_all_pass_when_eos_converts_with_the_subset(self):
        results = v.verdicts(self.report())
        self.assertTrue(all(x["passed"] for x in results), results)

    def test_a_unit_at_0_does_not_fail_but_a_condition_at_0_does(self):
        r = self.report()
        r["counts"]["condition_occurrence"]["condition_concept_id"]["zero"] = 2
        failed = [x["check"] for x in v.verdicts(r) if not x["passed"]]
        self.assertEqual(failed, ["Every condition, measurement, observation and procedure gets a standard concept"])

    def test_something_eos_asked_for_outside_the_manifest_fails(self):
        r = self.report(notInManifest={"ids": [32817], "codes": []})
        self.assertFalse(v.verdicts(r)[1]["passed"])

    def test_a_failed_conversion_fails(self):
        r = self.report(eos={"person": {"status": 200}, "ehr": {"status": 500, "body": "InPatient Visit"}, "errors": []})
        self.assertFalse(v.verdicts(r)[0]["passed"])

    def test_the_report_names_unknown_codes_and_no_concept_names(self):
        text = v.markdown({**self.report(), "verdicts": v.verdicts(self.report())})
        self.assertIn("`UCUM` {INR}", text)
        self.assertIn("`measurement.unit_concept_id` | 12 | 3", text)
        self.assertNotIn("concept 316866", text)


if __name__ == "__main__":
    unittest.main()
