# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for eos.py's pure parts (no CDR, no Eos, no database)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import eos  # noqa: E402


def ehr(i, subject, queryable=True):
    return {"ehrId": i, "subject": subject, "queryable": queryable}


class Eligible(unittest.TestCase):
    def test_opted_out_and_not_queryable_are_left_out(self):
        sent, left = eos.eligible(
            [ehr("c", "P1"), ehr("a", "patient-2000"), ehr("b", "fhir-pat-1002", False), ehr("d", "P2", None)],
            {"patient-2000": eos.OPTED_OUT_REASON},
        )
        self.assertEqual(sent, ["c", "d"])
        self.assertEqual(left, {"a": "opted out at the hub", "b": "not queryable in the CDR"})

    def test_opt_out_is_named_first_when_both_apply(self):
        _, left = eos.eligible([ehr("a", "patient-2000", False)], {"patient-2000": eos.OPTED_OUT_REASON})
        self.assertEqual(left, {"a": "opted out at the hub"})

    def test_an_app_account_is_left_out(self):
        sent, left = eos.eligible([ehr("a", "sandbox-demo"), ehr("b", "P1")], {"sandbox-demo": eos.APP_ACCOUNT_REASON})
        self.assertEqual((sent, left), (["b"], {"a": "app account at the hub"}))

    def test_a_missing_flag_counts_as_queryable(self):
        sent, _ = eos.eligible([{"ehrId": "x", "subject": "P1"}], {})
        self.assertEqual(sent, ["x"])

    def test_sent_ids_are_sorted(self):
        sent, _ = eos.eligible([ehr("b", "P1"), ehr("a", "P2")], {})
        self.assertEqual(sent, ["a", "b"])


class PurgeSql(unittest.TestCase):
    TABLES = ["condition_occurrence", "ehr_to_person", "measurement", "person", "visit_occurrence"]

    def test_nothing_to_purge_is_no_script(self):
        self.assertEqual(eos.purge_sql(self.TABLES, []), "")

    def test_children_then_visits_then_mapping_then_person(self):
        lines = eos.purge_sql(self.TABLES, ["e1"]).splitlines()
        deletes = [line.split()[2] for line in lines if line.startswith("DELETE FROM")]
        self.assertEqual(deletes, ["condition_occurrence", "measurement", "visit_occurrence", "ehr_to_person", "person"])
        self.assertEqual(lines[0], "BEGIN;")
        self.assertEqual(lines[-1], "COMMIT;")

    def test_persons_are_read_before_the_mapping_goes(self):
        script = eos.purge_sql(self.TABLES, ["e1"])
        self.assertLess(script.index("CREATE TEMP TABLE gone"), script.index("DELETE FROM ehr_to_person"))

    def test_quotes_are_escaped(self):
        self.assertIn("'it''s'", eos.purge_sql(self.TABLES, ["it's"]))

    def test_without_a_person_table(self):
        script = eos.purge_sql(["measurement", "ehr_to_person", "visit_occurrence"], ["e1"])
        self.assertIn("DELETE FROM visit_occurrence", script)
        self.assertNotIn("DELETE FROM person ", script)


class PerEhr(unittest.TestCase):
    def test_groups_and_drops_zeros(self):
        rows = [{"ehr": "a", "tbl": "measurement", "n": 2}, {"ehr": "a", "tbl": "person", "n": 1},
                {"ehr": "b", "tbl": "measurement", "n": 0}]
        self.assertEqual(eos.per_ehr(rows), {"a": {"measurement": 2, "person": 1}})


def report(**over):
    base = {"a": {"person": 1, "measurement": 2}, "b": {"person": 1, "condition_occurrence": 3},
            "c": {"person": 1, "procedure_occurrence": 1}, "d": {"person": 1, "measurement": 2}}
    r = {
        "optedOutPatient": "patient-2000",
        "notQueryablePatient": "fhir-pat-1002",
        "appAccountPatient": "sandbox-demo",
        "subjects": {"a": "P1", "b": "fhir-pat-1002", "c": "patient-2000", "d": "sandbox-demo"},
        "baseline": base,
        "purged": ["c", "d"],
        "afterPurge": {"a": base["a"], "b": base["b"]},
        "orphansAfterPurge": 0,
        "export": {"sent": ["a"], "leftOut": {"b": "not queryable in the CDR", "c": "opted out at the hub",
                                                "d": "app account at the hub"}},
        "afterExport": {"a": base["a"]},
        "queryableRestored": True,
    }
    r.update(over)
    return r


class Verdicts(unittest.TestCase):
    def failed(self, r):
        return [v["check"] for v in eos.verdicts(r) if not v["passed"]]

    def test_all_pass(self):
        self.assertEqual(self.failed(report()), [])

    def test_a_left_out_ehr_with_rows_fails(self):
        r = report(afterExport={"a": {"person": 1, "measurement": 2}, "c": {"person": 1}})
        self.assertEqual(self.failed(r), ["After the export, no row for a left-out EHR"])

    def test_purge_that_leaves_rows_fails(self):
        r = report(afterPurge={"a": {"person": 1, "measurement": 2}, "b": {"person": 1, "condition_occurrence": 3},
                               "c": {"procedure_occurrence": 1}})
        self.assertIn("purge removes every row of a person who should not have been exported", self.failed(r))

    def test_orphans_fail_the_purge(self):
        self.assertIn("purge removes every row of a person who should not have been exported",
                      self.failed(report(orphansAfterPurge=2)))

    def test_purge_touching_others_fails(self):
        r = report(afterPurge={"a": {"person": 1, "measurement": 1}, "b": {"person": 1, "condition_occurrence": 3}})
        self.assertEqual(self.failed(r), ["purge leaves everyone else as they were"])

    def test_a_sent_ehr_converting_less_fails(self):
        self.assertEqual(self.failed(report(afterExport={"a": {"person": 1}})),
                         ["Every sent EHR converts as in a full run"])

    def test_no_opted_out_ehr_is_not_a_pass(self):
        r = report()
        r["export"] = {"sent": ["a", "c"], "leftOut": {"b": "not queryable in the CDR"}}
        self.assertIn("Eos is sent no EHR of an opted-out patient", self.failed(r))

    def test_an_app_account_sent_fails(self):
        r = report()
        del r["export"]["leftOut"]["d"]
        self.assertIn("Eos is sent no EHR of an app account", self.failed(r))

    def test_flag_not_restored_fails(self):
        self.assertEqual(self.failed(report(queryableRestored=False)), ["The CDR's flag is set back"])


class Markdown(unittest.TestCase):
    def test_rows_per_subject(self):
        r = report()
        r["verdicts"] = eos.verdicts(r)
        md = eos.markdown(r)
        self.assertIn("| `patient-2000` | 2 | 0 | 0 |", md)
        self.assertIn("| `P1` | 3 | 3 | 3 |", md)
        self.assertNotIn("\u2014", md)


if __name__ == "__main__":
    unittest.main()
