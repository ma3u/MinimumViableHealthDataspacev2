# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for optout.py's verdicts and report (no network, no Neo4j)."""

from __future__ import annotations

import copy
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import optout  # noqa: E402

GOOD = {
    "optedOut": "patient-2000",
    "control": "fhir-pat-1002",
    "cdr": {"listedBefore": 1, "listedWhileNotQueryable": 1, "compositionWhileNotQueryable": 200, "restored": True},
    "hub": {
        "raw": {
            "conditions": 16,
            "optedOutConditions": 1,
            "persons": 6,
            "optedOutPersons": 1,
            "optedOutFromOpenEhr": 2,
            "appAccountExcluded": 2,
            "appAccountPersons": 0,
        },
        "proxy": {
            "conditionTotal": 15,
            "personTotal": 5,
            "optedOutTimeline": 404,
            "controlTimeline": 200,
            "optedOutEverything": 404,
            "controlEverything": 200,
        },
    },
}


def failing(observed: dict) -> list[str]:
    return [v["check"] for v in optout.verdicts(observed) if not v["passed"]]


class Verdicts(unittest.TestCase):
    def test_a_hub_that_leaves_the_person_out_passes(self):
        self.assertEqual(failing(GOOD), [])

    def test_a_cohort_that_still_counts_the_person_fails(self):
        bad = copy.deepcopy(GOOD)
        bad["hub"]["proxy"]["conditionTotal"] = 16
        bad["hub"]["proxy"]["personTotal"] = 6
        self.assertEqual(
            failing(bad),
            [
                "Cohort figures leave out the opted-out person's conditions",
                "Cohort figures leave out the opted-out person",
            ],
        )

    def test_serving_the_person_fails(self):
        bad = copy.deepcopy(GOOD)
        bad["hub"]["proxy"]["optedOutTimeline"] = 200
        bad["hub"]["proxy"]["optedOutEverything"] = 200
        self.assertEqual(len(failing(bad)), 2)

    def test_a_hub_that_serves_nobody_fails(self):
        bad = copy.deepcopy(GOOD)
        bad["hub"]["proxy"]["controlTimeline"] = 404
        bad["hub"]["proxy"]["controlEverything"] = 404
        self.assertEqual(len(failing(bad)), 2)

    def test_a_person_with_nothing_from_openehr_proves_nothing(self):
        bad = copy.deepcopy(GOOD)
        bad["hub"]["raw"]["optedOutFromOpenEhr"] = 0
        self.assertEqual(failing(bad), ["The opted-out person's records came in through openEHR"])

    def test_an_app_account_in_omop_or_without_a_record_fails(self):
        for field, value in (("appAccountPersons", 1), ("appAccountExcluded", 0)):
            bad = copy.deepcopy(GOOD)
            bad["hub"]["raw"][field] = value
            self.assertEqual(failing(bad), ["The app account's openEHR records are kept out of OMOP (ADR-124)"])


class Report(unittest.TestCase):
    def test_the_report_names_each_check_and_the_cdr_result(self):
        report = {**GOOD, "verdicts": optout.verdicts(GOOD)}
        text = optout.markdown(report)
        self.assertIn("still listed 1 of their 1 composition(s)", text)
        self.assertIn("| The opted-out person's OMOP timeline is not found | pass | HTTP 404 |", text)
        self.assertNotIn("FAIL", text)


if __name__ == "__main__":
    unittest.main()
