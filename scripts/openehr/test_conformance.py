# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""The CDR conformance suite's checks, and that nothing reaches past the REST API (#1386 A10).

    python3 -m unittest scripts/openehr/test_conformance.py
"""

from __future__ import annotations

import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import conformance  # noqa: E402

NS = "alpha-klinik-berlin"
ROUND_TRIP = [
    {"document": "P1-lab-report.json", "template": "KDS_Laborbericht", "subject": f"{NS}::P1", "totals": {"kept": 3, "lost": 1}},
    {"document": "P1-patient-summary.json", "template": "EPS Patient Summary", "subject": f"{NS}::P1", "totals": {"kept": 2, "changed": 1}},
    {"document": "P2-patient-summary.json", "template": "EPS Patient Summary", "subject": f"{NS}::P2", "totals": {"added": 4}},
]


class Slug(unittest.TestCase):
    def test_names_the_cdr_by_what_it_says_it_is(self):
        info = {"solution": "EHRbase", "solution_version": "v2.40.0"}
        self.assertEqual(conformance.slug(info, "http://x/rest/openehr/v1"), "ehrbase-v2.40.0")

    def test_falls_back_to_the_host(self):
        self.assertEqual(conformance.slug({}, "https://cdr.example.org:8443/rest/openehr/v1"), "cdr.example.org-8443")


class Expected(unittest.TestCase):
    def test_lists_each_subjects_templates_and_skips_failures(self):
        failed = {"document": "x.json", "template": "EPS Patient Summary", "subject": f"{NS}::P3", "error": "HTTP 500"}
        self.assertEqual(
            conformance.expected_compositions([*ROUND_TRIP, failed]),
            {"P1": ["EPS Patient Summary", "KDS_Laborbericht"], "P2": ["EPS Patient Summary"]},
        )


class CompositionsCheck(unittest.TestCase):
    expected = {"P1": ["EPS Patient Summary", "KDS_Laborbericht"], "P2": ["EPS Patient Summary"]}
    rows = [
        ["e1", "P1", NS, "u1", "KDS_Laborbericht"],
        ["e1", "P1", NS, "u2", "EPS Patient Summary"],
        ["e2", "P2", NS, "u3", "EPS Patient Summary"],
        # Another holder's EHR and a subject this run did not commit are not its business.
        ["e3", "P1", "other-holder", "u4", "EPS Patient Summary"],
        ["e4", "sandbox-demo", NS, "u5", "EPS Patient Summary"],
    ]

    def test_passes_when_aql_finds_exactly_what_was_committed(self):
        check = conformance.compositions_check(self.rows, self.expected, NS)
        self.assertTrue(check["passed"], check)
        self.assertEqual(check["detail"], "3 compositions of 2 subjects, each with its template")

    def test_fails_on_a_missing_composition(self):
        check = conformance.compositions_check(self.rows[1:], self.expected, NS)
        self.assertFalse(check["passed"])
        self.assertIn("P1: committed EPS Patient Summary, KDS_Laborbericht, AQL found EPS Patient Summary", check["detail"])

    def test_fails_on_a_leftover_composition(self):
        check = conformance.compositions_check([*self.rows, ["e2", "P2", NS, "u6", "KDS_Laborbericht"]], self.expected, NS)
        self.assertFalse(check["passed"])
        self.assertIn("P2:", check["detail"])

    def test_fails_on_a_wrong_template(self):
        rows = [*self.rows[:2], ["e2", "P2", NS, "u3", "KDS_Laborbericht"]]
        self.assertFalse(conformance.compositions_check(rows, self.expected, NS)["passed"])

    def test_nothing_committed_is_not_a_pass(self):
        self.assertFalse(conformance.compositions_check(self.rows, {}, NS)["passed"])


class EhrsCheck(unittest.TestCase):
    expected = {"P1": ["EPS Patient Summary"], "P2": ["EPS Patient Summary"]}

    def test_one_queryable_ehr_per_subject(self):
        rows = [["e1", "P1", NS, True], ["e2", "P2", NS, "true"], ["e3", "P1", "other-holder", False]]
        self.assertTrue(conformance.ehrs_check(rows, self.expected, NS)["passed"])

    def test_fails_on_a_missing_a_second_or_a_closed_ehr(self):
        self.assertIn("P2: 0 EHRs", conformance.ehrs_check([["e1", "P1", NS, True]], self.expected, NS)["detail"])
        two = [["e1", "P1", NS, True], ["e9", "P1", NS, True], ["e2", "P2", NS, True]]
        self.assertIn("P1: 2 EHRs", conformance.ehrs_check(two, self.expected, NS)["detail"])
        closed = [["e1", "P1", NS, False], ["e2", "P2", NS, True]]
        self.assertIn("P1: is_queryable False", conformance.ehrs_check(closed, self.expected, NS)["detail"])


class RoundTripCheck(unittest.TestCase):
    def test_passes_when_every_document_came_back(self):
        check = conformance.round_trip_check(ROUND_TRIP)
        self.assertTrue(check["passed"])
        self.assertEqual(check["detail"], "3 documents committed and read back")

    def test_groups_identical_errors_without_their_timestamps(self):
        error = 'HTTP 401 b\'{"timestamp":"2026-12-23T07:14:20.351+00:00","status":401}\''
        results = [{"document": f"{n}.json", "error": error} for n in range(3)]
        check = conformance.round_trip_check(results)
        self.assertFalse(check["passed"])
        self.assertEqual(check["detail"], '3 of 3 documents failed: HTTP 401 b\'{"timestamp":"<time>","status":401}\' (3x)')

    def test_short_cuts_long_errors(self):
        self.assertEqual(len(conformance.short("x" * 500)), 200)


class Report(unittest.TestCase):
    def test_field_totals_add_up_every_document(self):
        self.assertEqual(conformance.field_totals(ROUND_TRIP), {"kept": 5, "changed": 1, "lost": 1, "added": 4})

    def test_a_document_keeps_its_outcome_and_totals_not_the_field_detail(self):
        result = {**ROUND_TRIP[0], "template_in_ehrbase": True, "per_type": {"Composition": {}}}
        self.assertEqual(
            conformance.document(result),
            {"document": "P1-lab-report.json", "template": "KDS_Laborbericht", "subject": f"{NS}::P1", "totals": {"kept": 3, "lost": 1}},
        )
        failed = conformance.document({"document": "x.json", "error": "at 2026-12-23T07:14:20Z: HTTP 500"})
        self.assertEqual(failed, {"document": "x.json", "error": "at <time>: HTTP 500"})

    def test_eehrxf_findings_keep_only_profiles_the_cdr_was_tested_on(self):
        profiles = {
            "condition-eu-core": {
                "ig": "hl7.fhir.eu.base#2.0.1",
                "bySource": {"cdr": {"tested": 2, "passed": 1}},
                "topIssues": [{"issue": "Condition.subject: minimum required = 1", "resources": 1}],
            },
            "patient-eu-core": {"ig": "x", "bySource": {"cdr": {"tested": 0, "passed": 0}}, "topIssues": []},
        }
        self.assertEqual(
            conformance.eehrxf_findings(profiles),
            [
                {
                    "profile": "condition-eu-core",
                    "ig": "hl7.fhir.eu.base#2.0.1",
                    "tested": 2,
                    "passed": 1,
                    "topIssues": ["Condition.subject: minimum required = 1"],
                }
            ],
        )

    def test_markdown_states_the_result_and_escapes_table_pipes(self):
        report = {
            "cdr": "ehrbase-v2.40.0",
            "system": {"solution": "EHRbase", "solution_version": "v2.40.0"},
            "conformant": False,
            "checks": [{"check": "aql: the Eos loader's EHRs", "passed": False, "detail": "P1: 0 EHRs"}],
            "fields": {"kept": 1, "changed": 0, "lost": 2, "added": 0},
            "eehrxf": [{"profile": "bundle-eps-eu", "tested": 1, "passed": 0, "topIssues": ["from a|b"]}],
        }
        text = conformance.markdown(report)
        self.assertIn("| aql: the Eos loader's EHRs | FAIL | P1: 0 EHRs |", text)
        self.assertIn("from a\\|b", text)
        self.assertIn("**not conformant**", text)


class OnlyTheRestApi(unittest.TestCase):
    """A10: every Level 1 and 2 check reaches the CDR through ITS-REST and AQL only."""

    INTERNALS = re.compile(r"ehrbase-db|health-dataspace-ehrbase|jdbc:|/ehrbase/(?!rest/openehr/v1)", re.I)

    def test_no_script_reaches_into_ehrbase(self):
        for path in sorted(HERE.glob("*.py")):
            if path.name.startswith("test_"):
                continue
            for n, line in enumerate(path.read_text().splitlines(), 1):
                self.assertIsNone(self.INTERNALS.search(line), f"{path.name}:{n}: {line.strip()}")

    def test_every_cdr_call_goes_through_the_rest_base(self):
        # A URL with a CDR path is built from roundtrip.EHRBASE, never typed out.
        cdr_path = re.compile(r"""f?["'][^"']*/(?:definition/template|query/aql|ehr/)""")
        for path in sorted(HERE.glob("*.py")):
            if path.name.startswith("test_"):
                continue
            for n, line in enumerate(path.read_text().splitlines(), 1):
                if cdr_path.search(line):
                    self.assertRegex(line, r"\{(?:roundtrip\.)?EHRBASE\}", f"{path.name}:{n}: {line.strip()}")

    def test_eos_reads_the_cdr_over_rest(self):
        compose = (HERE.parents[1] / "docker-compose.openehr.yml").read_text()
        # The eos service: from its key to the next service or top-level key.
        eos = re.split(r"\n(?:  [a-z][\w-]*:|[a-z][\w-]*:)\n", compose.split("\n  eos:\n", 1)[1], maxsplit=1)[0]
        self.assertIn("EOS_OPENEHR_BASE_URL:", eos)
        for url in re.findall(r"jdbc:[^\s]+", eos):
            self.assertNotIn("ehrbase", url)


if __name__ == "__main__":
    unittest.main()
