# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for path2.py's pure parts (no Neo4j, no Eos)."""

from __future__ import annotations

import hashlib
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import path2  # noqa: E402

EHR = "5cf02bd5-0000-4000-8000-000000000001"


def row(i, source, day, concept=1, person=1, **kw):
    return {"id": i, "person_id": person, "source": source, "day": day, "concept": concept, **kw}


class CdmId(unittest.TestCase):
    def test_is_the_first_52_bits_of_the_md5(self):
        ref = "openEHR/condition_occurrence/x/195967001/2009-02-27/1"
        self.assertEqual(path2.cdm_id(ref), int(hashlib.md5(ref.encode()).hexdigest()[:13], 16))
        self.assertLess(path2.cdm_id(ref), 2**52)


class Keyed(unittest.TestCase):
    def test_same_rows_are_numbered_and_keys_differ(self):
        rows = [row(2, "38341003", "2020-01-01"), row(1, "38341003", "2020-01-01")]
        out = path2.keyed("condition_occurrence", rows, {1: EHR})
        self.assertEqual([r["id"] for r in out], [1, 2])
        self.assertNotEqual(out[0]["cdmId"], out[1]["cdmId"])
        self.assertTrue(all(r["ehrId"] == EHR for r in out))

    def test_key_does_not_depend_on_eos_sequence_ids(self):
        a = path2.keyed("measurement", [row(7, "2089-1", "2026-08-21")], {1: EHR})
        b = path2.keyed("measurement", [row(99, "2089-1", "2026-08-21")], {1: EHR})
        self.assertEqual(a[0]["cdmId"], b[0]["cdmId"])

    def test_table_is_part_of_the_key(self):
        a = path2.keyed("measurement", [row(1, "x", "2026-01-01")], {1: EHR})
        b = path2.keyed("condition_occurrence", [row(1, "x", "2026-01-01")], {1: EHR})
        self.assertNotEqual(a[0]["cdmId"], b[0]["cdmId"])


class Loss(unittest.TestCase):
    def test_nothing_lost(self):
        self.assertEqual(path2.loss(row(1, "x", "2026-01-01", unit="mg/dL", unit_concept=8840), "2026-01-01T08:30"), [])

    def test_concept_unit_and_date(self):
        r = row(1, "x", "2026-12-22", concept=0, unit="{INR}", unit_concept=0)
        self.assertEqual(path2.loss(r, "2026-08-21T08:30:00Z"), ["concept", "unit", "date"])

    def test_no_path1_date_is_not_a_loss(self):
        self.assertEqual(path2.loss(row(1, "x", "2026-12-22"), None), [])


class Pair(unittest.TestCase):
    def node(self, i, code, day, ehr=EHR):
        return {"id": i, "ehrId": ehr, "code": code, "day": day}

    def rows(self, *rs):
        return path2.keyed("condition_occurrence", list(rs), {1: EHR, 2: "other"})

    def test_same_day_wins_over_order(self):
        rs = self.rows(row(1, "A", "2020-02-02"))
        pairs, lonely, left = path2.pair(rs, [self.node("n1", "A", "2020-01-01"), self.node("n2", "A", "2020-02-02")])
        self.assertEqual([p["node"]["id"] for p in pairs], ["n2"])
        self.assertEqual(pairs[0]["lossOfDetail"], [])
        self.assertEqual([n["id"] for n in left], ["n1"])
        self.assertEqual(lonely, [])

    def test_other_day_pairs_with_a_date_loss(self):
        rs = self.rows(row(1, "A", "2026-12-22"))
        pairs, lonely, _ = path2.pair(rs, [self.node("n1", "A", "2020-01-01")])
        self.assertEqual(pairs[0]["lossOfDetail"], ["date"])
        self.assertEqual(lonely, [])

    def test_a_node_pairs_once_duplicates_stay_lonely(self):
        rs = self.rows(row(1, "A", "2020-01-01"), row(2, "A", "2020-01-01"))
        pairs, lonely, left = path2.pair(rs, [self.node("n1", "A", "2020-01-01")])
        self.assertEqual(len(pairs), 1)
        self.assertEqual(len(lonely), 1)
        self.assertEqual(left, [])

    def test_other_ehr_never_pairs(self):
        rs = self.rows(row(1, "A", "2020-01-01", person=2))
        pairs, lonely, left = path2.pair(rs, [self.node("n1", "A", "2020-01-01")])
        self.assertEqual(pairs, [])
        self.assertEqual(len(lonely), 1)
        self.assertEqual(len(left), 1)

    def test_rows_come_back_clean(self):
        rs = self.rows(row(1, "A", "2020-01-01"))
        path2.pair(rs, [self.node("n1", "A", "2020-01-01")])
        self.assertNotIn("_paired", rs[0])


def report(**over):
    base = {
        "optedOutPatient": "patient-2000",
        "appAccountPatient": "sandbox-demo",
        "leftOut": ["app account at the hub", "opted out at the hub"],
        "loaded": {"condition_occurrence": 2, "measurement": 1, "procedure_occurrence": 0,
                   "drug_exposure": 0, "visit_occurrence": 1},
        "notLoaded": {"observation": 2, "specimen": 0, "device_exposure": 0, "death": 0},
        "matching": {
            "condition_occurrence": {"linked": 1, "withoutPath1": 1, "path1Only": 0, "lossOfDetail": {"date": 1}},
            "measurement": {"linked": 1, "withoutPath1": 0, "path1Only": 2, "lossOfDetail": {}},
            "procedure_occurrence": {"linked": 0, "withoutPath1": 0, "path1Only": 0, "lossOfDetail": {}},
            "drug_exposure": {"linked": 0, "withoutPath1": 0, "path1Only": 0, "lossOfDetail": {}},
        },
        "sameKeys": True,
        "graph": {
            "path2": {"condition_occurrence": 2, "measurement": 1, "procedure_occurrence": 0,
                      "drug_exposure": 0, "visit_occurrence": 1},
            "persons": 5, "patientsWithTwoPersons": 0, "optedOutRows": 0, "optedOutExpected": 0,
            "appAccountRows": 0,
            "path1Before": {"OMOPMeasurement": 3}, "path1After": {"OMOPMeasurement": 3},
            "path1Rerun": {"OMOPMeasurement": 3},
        },
    }
    base.update(over)
    return base


class Verdicts(unittest.TestCase):
    def test_all_pass(self):
        self.assertTrue(all(v["passed"] for v in path2.verdicts(report())))

    def test_path1_changing_fails(self):
        r = report()
        r["graph"]["path1Rerun"] = {"OMOPMeasurement": 4}
        failed = [v["check"] for v in path2.verdicts(r) if not v["passed"]]
        self.assertEqual(failed, ["Path 1's L4 is the same with path 2 loaded and the transform run again"])

    def test_a_second_person_fails(self):
        r = report()
        r["graph"]["patientsWithTwoPersons"] = 1
        self.assertIn("One OMOP person per patient", [v["check"] for v in path2.verdicts(r) if not v["passed"]])

    def test_unaccounted_rows_fail(self):
        r = report()
        r["matching"]["condition_occurrence"]["withoutPath1"] = 0
        failed = [v["check"] for v in path2.verdicts(r) if not v["passed"]]
        self.assertEqual(failed, ["Every path 2 row is linked from path 1 or counted as without a counterpart"])

    def test_an_opted_out_row_fails(self):
        r = report()
        r["graph"]["optedOutExpected"] = 2
        self.assertEqual([v["check"] for v in path2.verdicts(r) if not v["passed"]],
                         ["The opted-out patient has no path 2 row"])

    def test_eos_sent_the_opted_out_ehr_fails(self):
        self.assertIn("The opted-out patient has no path 2 row",
                      [v["check"] for v in path2.verdicts(report(leftOut=["app account at the hub"])) if not v["passed"]])


    def test_an_app_account_in_omop_fails(self):
        r = report()
        r["graph"]["appAccountRows"] = 3
        self.assertEqual([v["check"] for v in path2.verdicts(r) if not v["passed"]],
                         ["The app account has no OMOP person and no row"])


class StampedDays(unittest.TestCase):
    def test_a_start_time_that_is_the_commit_time_is_stamped(self):
        rows = [["e1", "2026-12-23T07:18:14.635434002Z", "2026-12-23T07:18:14.647209Z"],
                ["e1", "2026-08-21T08:30:00Z", "2026-12-23T07:18:13.3623Z"],
                ["e2", "2026-06-02T00:00:00", "2026-12-23T07:18:17.218311Z"],
                ["e3", None, "2026-12-23T07:18:17Z"]]
        self.assertEqual(path2.stamped_days(rows), {"e1": {"2026-12-23"}})


class Markdown(unittest.TestCase):
    def test_tables_and_not_loaded(self):
        r = report()
        r["verdicts"] = path2.verdicts(r)
        md = path2.markdown(r)
        self.assertIn("| `condition_occurrence` | 2 | 1 | 1 | 0 | date 1 |", md)
        self.assertIn("`observation` 2", md)
        self.assertNotIn("`specimen`", md)
        self.assertNotIn("Dated with the time openFHIR", md)
        self.assertNotIn("\u2014", md)

    def test_rows_dated_at_conversion_are_named(self):
        r = report()
        r["graph"]["datedAtConversion"] = {"visit_occurrence": 1, "measurement": 0}
        r["verdicts"] = path2.verdicts(r)
        self.assertIn("`visit_occurrence` 1 of 1", path2.markdown(r))


if __name__ == "__main__":
    unittest.main()
