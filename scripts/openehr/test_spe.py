# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for spe.py's pure parts (no Neo4j, no loader)."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import spe  # noqa: E402

PROV = {"sourceSystem": "openEHR", "compositionUid": "u::s::1", "templateId": "t", "ehrId": "e"}


def node(primary, key, labels=None, **props):
    return {"k": "node", "primary": primary, "key": key, "labels": labels or [primary], "props": props}


def rel(s, e, kind="HAS_CONDITION"):
    return {"k": "rel", "type": kind, "s": {"primary": s[0], "key": s[1]}, "e": {"primary": e[0], "key": e[1]},
            "props": {}}


def jsonl(*items):
    return "\n".join(json.dumps(i) for i in items) + "\n"


HEADER = {"k": "header", "speId": "spe-2", "holder": "Limburg Medical Centre", "permitId": "p1",
          "eligible": 6, "patients": 3}


def extract():
    return spe.read_extract(jsonl(
        HEADER,
        node("Patient", "patient-2000", ["Patient", "OptedOut"], id="patient-2000"),
        node("Patient", "P9", id="P9"),
        node("Condition", "c1", ["Condition", "OptedOut"], **PROV),
        node("Condition", "c2", **{**PROV, "templateId": ""}),
        node("Condition", "c3", code="x"),
        node("OMOPConditionOccurrence", "11"),
        node("OMOPPerson", "7"),
        node("Provenance", "pv1"),
        rel(("Patient", "patient-2000"), ("Condition", "c1")),
        rel(("Patient", "P9"), ("Condition", "c2")),
    ))


class ReadExtract(unittest.TestCase):
    def test_splits_lines_and_skips_blanks(self):
        e = spe.read_extract(jsonl(HEADER, node("Patient", "a")) + "\n\n")
        self.assertEqual(e["header"]["permitId"], "p1")
        self.assertEqual(len(e["nodes"]), 1)
        self.assertEqual(e["rels"], [])


class Summarise(unittest.TestCase):
    def test_counts_openehr_records_and_their_patients(self):
        s = spe.summarise(extract())
        self.assertEqual(s["openEHR"]["records"], ["c1", "c2"])
        self.assertEqual(s["openEHR"]["byLabel"], {"Condition": 2})
        self.assertEqual(s["openEHR"]["patients"], ["P9", "patient-2000"])
        self.assertEqual(s["patients"], ["P9", "patient-2000"])

    def test_a_missing_provenance_field_is_named(self):
        self.assertEqual(spe.summarise(extract())["openEHR"]["withoutProvenance"], ["c2"])

    def test_opted_out_records_and_patient(self):
        s = spe.summarise(extract())
        self.assertEqual(s["openEHR"]["optedOut"], ["c1"])
        self.assertEqual(s["openEHR"]["optedOutPatientRecords"], ["c1"])
        self.assertTrue(s["optedOutPatientLabelled"])

    def test_omop_rows_without_the_person_and_provenance(self):
        s = spe.summarise(extract())
        self.assertEqual(s["omop"], {"OMOPConditionOccurrence": 1})
        self.assertEqual(s["provenance"], 1)

    def test_header_fields(self):
        self.assertEqual(spe.summarise(extract())["header"]["holder"], "Limburg Medical Centre")


def summary(records, patients, opted=(), out_records=(), labelled=True, omop=None, permit="p1", missing=()):
    return {
        "header": {"permitId": permit, "holder": "h"},
        "patients": list(patients),
        "openEHR": {"records": list(records), "byLabel": {}, "withoutProvenance": list(missing),
                    "patients": list(patients), "optedOut": list(opted), "optedOutPatientRecords": list(out_records)},
        "omop": omop or {},
        "provenance": 0,
        "optedOutPatientLabelled": labelled,
    }


def report(**over):
    """ADR-121: the permit grants SPE-1's holder's dataset; SPE-2 is refused."""
    r = {
        "optedOutPatient": "patient-2000",
        "appAccountPatient": "sandbox-demo",
        "permit": "p1",
        "dataset": "dataset:x",
        "datasetHolder": "1",
        "hub": {"openEHRRecords": ["a", "b", "c"], "appAccountRecords": ["app1"], "notExported": {"Provenance": 2}, "omop": {"OMOPMeasurement": 2}},
        "spes": {
            "1": summary(["a", "b", "c"], ["P1", "patient-2000"], opted=["c"], out_records=["c"],
                         omop={"OMOPMeasurement": 2}),
            "2": {"refused": "permit p1 covers no dataset Limburg Medical Centre holds; nothing is released to SPE-2",
                  "holder": "Limburg Medical Centre"},
        },
        "revoked": {"refused": "permit p1 is REVOKED, not APPROVED; nothing is released"},
    }
    r.update(over)
    return r


class Verdicts(unittest.TestCase):
    def failed(self, r):
        return [v["check"] for v in spe.verdicts(r) if not v["passed"]]

    def test_all_pass(self):
        self.assertEqual(self.failed(report()), [])

    def test_a_missing_record_fails(self):
        r = report()
        r["spes"]["1"]["openEHR"]["records"] = ["a", "b"]
        self.assertIn("Every other openEHR record on the hub reaches a workspace", self.failed(r))

    def test_an_app_account_in_a_workspace_fails(self):
        r = report()
        r["spes"]["1"]["openEHR"]["records"].append("app1")
        self.assertIn("The app account reaches no workspace (ADR-124)", self.failed(r))

    def split(self):
        """The old loader: both SPEs receive data, in halves."""
        r = report()
        r["spes"]["1"] = summary(["a", "b"], ["P1"], omop={"OMOPMeasurement": 1}, labelled=False)
        r["spes"]["2"] = summary(["c"], ["patient-2000"], opted=["c"], out_records=["c"], omop={"OMOPMeasurement": 1})
        return r

    def test_the_half_split_fails_the_holder_check(self):
        self.assertEqual(self.failed(self.split()), ["The permit's dataset reaches its holder's workspace only"])

    def test_a_record_in_both_fails(self):
        r = self.split()
        r["spes"]["2"]["openEHR"]["records"] = ["a", "c"]
        self.assertIn("No record reaches both workspaces", self.failed(r))

    def test_a_patient_in_both_fails(self):
        r = self.split()
        r["spes"]["1"]["patients"] = ["P1", "patient-2000"]
        self.assertIn("Every patient is in one workspace only", self.failed(r))

    def test_one_workspace_is_not_an_overlap(self):
        self.assertNotIn("Every patient is in one workspace only", self.failed(report()))

    def test_missing_l4_rows_fail(self):
        r = report()
        r["spes"]["1"]["omop"] = {}
        self.assertEqual(self.failed(r), ["Every L4 row of these patients reaches a workspace"])

    def test_lost_provenance_fails(self):
        r = report()
        r["spes"]["1"]["openEHR"]["withoutProvenance"] = ["a"]
        self.assertEqual(self.failed(r), ["Every openEHR record keeps its provenance"])

    def test_an_unlabelled_opted_out_record_fails(self):
        r = report()
        r["spes"]["1"]["openEHR"]["optedOut"] = []
        self.assertEqual(self.failed(r), ["The opted-out patient's records travel with OptedOut"])

    def test_no_opted_out_records_is_not_a_pass(self):
        r = report()
        r["spes"]["1"]["openEHR"]["optedOutPatientRecords"] = []
        self.assertIn("The opted-out patient's records travel with OptedOut", self.failed(r))

    def test_another_permit_fails(self):
        r = report()
        r["spes"]["1"]["header"]["permitId"] = "other"
        self.assertEqual(self.failed(r), ["The permit's id reaches the extract"])

    def test_a_revoked_permit_that_releases_fails(self):
        r = report(revoked={"released": True})
        self.assertEqual(self.failed(r), ["The same permit revoked releases nothing"])

    def test_nothing_received_fails(self):
        r = report()
        r["spes"]["1"] = {"refused": "x", "holder": "h"}
        failed = self.failed(r)
        self.assertIn("The permit's dataset reaches its holder's workspace only", failed)
        self.assertIn("The permit's id reaches the extract", failed)


class Refusal(unittest.TestCase):
    def test_reads_the_loader_refusal_without_the_trace(self):
        err = ("Error: permit p covers no dataset X holds (d); nothing is released to SPE-2\n"
               "    at exportExtract (file:///dist/hub.js:1:1)\n")
        self.assertEqual(spe.refusal(err), "permit p covers no dataset X holds (d); nothing is released to SPE-2")

    def test_drops_the_log_prefix(self):
        err = "[spe-loader] 2026-12-22T21:26:42.701Z error: permit p is REVOKED, not APPROVED; nothing is released\n"
        self.assertEqual(spe.refusal(err), "permit p is REVOKED, not APPROVED; nothing is released")

    def test_another_failure_is_not_a_refusal(self):
        self.assertIsNone(spe.refusal("Neo4jError: connection refused"))


class Markdown(unittest.TestCase):
    def test_left_out_provenance_is_named(self):
        r = report()
        r["verdicts"] = spe.verdicts(r)
        md = spe.markdown(r)
        self.assertIn("`Provenance` 2", md)
        self.assertNotIn("\u2014", md)

    def test_a_refused_spe_is_a_row_with_its_reason(self):
        r = report()
        r["verdicts"] = spe.verdicts(r)
        self.assertIn("| SPE-2 | Limburg Medical Centre | refused | none | permit p1 covers no dataset", spe.markdown(r))


if __name__ == "__main__":
    unittest.main()
