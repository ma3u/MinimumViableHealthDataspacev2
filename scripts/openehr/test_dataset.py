# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for dataset.py's helpers (no network, no Neo4j, no SHACL)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import dataset  # noqa: E402

STD = dataset.STANDARD
EPS = "https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/services/openehr/templates/EPS%20Patient%20Summary.opt"
EXPECTED = {"templates": 2, "people": 5, "appAccountRecords": 2, "appAccountLinks": 0}
LAB = "https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/services/openehr/templates/KDS_Laborbericht.opt"


def served(**overrides) -> dict:
    ds = {
        "@id": "https://ehds.mabu.red/catalog/dataset:alphaklinik-openehr-cdr",
        "dct:identifier": "dataset:alphaklinik-openehr-cdr",
        "dct:conformsTo": [{"@id": STD + "OPENEHR"}, {"@id": STD + "FHIR"}, {"@id": STD + "OMOP-CDM"}],
        "dcat:distribution": {
            "dct:conformsTo": [{"@id": STD + "OPENEHR"}, {"@id": EPS}, {"@id": LAB}],
        },
        "healthdcatap:numberOfUniqueIndividuals": {"@value": "5", "@type": "xsd:nonNegativeInteger"},
        "healthdcatap:minTypicalAge": {"@value": "42", "@type": "xsd:nonNegativeInteger"},
        "healthdcatap:maxTypicalAge": {"@value": "68", "@type": "xsd:nonNegativeInteger"},
        "dct:publisher": {"@id": "did:web:alpha-klinik.de:participant", "foaf:name": "AlphaKlinik Berlin"},
    }
    ds.update(overrides)
    return ds


class Helpers(unittest.TestCase):
    def test_finds_the_dataset_by_identifier_in_a_list_or_alone(self):
        ds = served()
        self.assertIs(dataset.find_dataset({"dcat:dataset": [{"dct:identifier": "x"}, ds]}, dataset.DATASET_ID), ds)
        self.assertIs(dataset.find_dataset({"dcat:dataset": ds}, dataset.DATASET_ID), ds)
        self.assertIsNone(dataset.find_dataset({"dcat:dataset": [{"dct:identifier": "x"}]}, dataset.DATASET_ID))

    def test_reads_typed_counts_as_numbers(self):
        d = dataset.described(served())
        self.assertEqual((d["people"], d["minAge"], d["maxAge"]), (5, 42, 68))
        self.assertIsNone(dataset.number(None))

    def test_reads_standards_and_only_the_templates_from_the_distribution(self):
        d = dataset.described(served())
        self.assertEqual(d["standards"], ["FHIR", "OMOP-CDM", "OPENEHR"])
        self.assertEqual(d["templates"], [EPS, LAB])
        self.assertEqual(d["publisher"], "AlphaKlinik Berlin")

    def test_sorts_tables_and_columns_and_nothing_else(self):
        catalog = {"x": [{"csvw:table": [
            {"@id": "t:b", "csvw:column": [{"@id": "c:2"}, {"@id": "c:1"}]},
            {"@id": "t:a", "csvw:column": []},
        ]}], "dct:conformsTo": [{"@id": "z"}, {"@id": "a"}]}
        out = dataset.stable(catalog)
        self.assertEqual([t["@id"] for t in out["x"][0]["csvw:table"]], ["t:a", "t:b"])
        self.assertEqual([c["@id"] for c in out["x"][0]["csvw:table"][1]["csvw:column"]], ["c:1", "c:2"])
        self.assertEqual(out["dct:conformsTo"], [{"@id": "z"}, {"@id": "a"}])

    def test_a_single_standard_is_one_not_three(self):
        d = dataset.described(served(**{"dct:conformsTo": {"@id": STD + "OPENEHR"}}))
        self.assertEqual(d["standards"], ["OPENEHR"])


class Verdicts(unittest.TestCase):
    def seen(self, ds: dict, passed: bool = True) -> dict:
        return {"shaclPassed": passed, "shacl": "2. ... conforms", "described": dataset.described(ds)}

    def test_all_pass_on_the_description_path1_gives(self):
        results = dataset.verdicts(self.seen(served()), EXPECTED)
        self.assertTrue(all(v["passed"] for v in results), results)

    def test_a_shacl_violation_fails(self):
        results = dataset.verdicts(self.seen(served(), passed=False), EXPECTED)
        self.assertFalse(results[0]["passed"])

    def test_counting_the_person_who_opted_out_fails(self):
        results = dataset.verdicts(self.seen(served()), {**EXPECTED, "people": 4})
        self.assertFalse(next(v for v in results if "opt-out" in v["check"])["passed"])

    def test_an_app_account_in_the_dataset_or_without_a_record_fails(self):
        for field, value in (("appAccountLinks", 1), ("appAccountRecords", 0)):
            failed = [v["check"] for v in dataset.verdicts(self.seen(served()), {**EXPECTED, field: value}) if not v["passed"]]
            self.assertEqual(failed, ["The app account has records from openEHR and is not linked to the dataset"])

    def test_a_missing_standard_or_template_fails(self):
        ds = served(**{"dct:conformsTo": [{"@id": STD + "OPENEHR"}, {"@id": STD + "FHIR"}]})
        ds["dcat:distribution"] = {"dct:conformsTo": [{"@id": STD + "OPENEHR"}, {"@id": EPS}]}
        failed = [v["check"] for v in dataset.verdicts(self.seen(ds), EXPECTED) if not v["passed"]]
        self.assertEqual(len(failed), 2, failed)

    def test_ages_without_birth_dates_fail(self):
        ds = served(**{"healthdcatap:minTypicalAge": {"@value": "200"}})
        failed = [v["check"] for v in dataset.verdicts(self.seen(ds), EXPECTED) if not v["passed"]]
        self.assertEqual(failed, ["Its ages come from people with a birth date"])

    def test_the_report_names_each_check(self):
        report = {**self.seen(served()), "verdicts": dataset.verdicts(self.seen(served()), EXPECTED)}
        text = dataset.markdown(report)
        self.assertIn("EPS%20Patient%20Summary.opt", text)
        self.assertEqual(text.count("| pass |"), 7)


if __name__ == "__main__":
    unittest.main()
