# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""The results page on the site says what the reports say (#1386)."""
import copy
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import results_page as rp  # noqa: E402


class ResultsPage(unittest.TestCase):
    def test_the_tables_are_the_reports(self):
        page = rp.PAGE.read_text()
        self.assertEqual(rp.filled(page), page, "run python3 scripts/openehr/results_page.py")

    def test_the_numbers_in_the_text_are_the_reports(self):
        """Each sentence with its number; a new report run that changes one fails here."""
        text = " ".join(rp.PAGE.read_text().split())
        path1, path2 = rp.report("path1"), rp.report("path2")
        match, imports = path2["matching"], path1["openEHR alone"]["imports"]
        refused = [i for i in imports if i["refused"]]
        self.assertEqual([(i["subject"], i["templateId"]) for i in refused], [("P2", "EPS Patient Summary")])
        in_refused = next(
            r["per_type"]["Condition"]["in"]
            for r in rp.report("roundtrip")
            if r["document"] == "P2-patient-summary.json"
        )
        only_eos = match["condition_occurrence"]["withoutPath1"]
        dated = path2["graph"]["datedAtConversion"]["visit_occurrence"]
        for sentence in (
            f"{len(imports)} fictional documents",
            f"a list of {in_refused} diagnoses",
            f"The {only_eos} diagnoses only Eos has",
            f"{match['measurement']['lossOfDetail']['unit']} lab values have no unit concept",
            f"{dated} of {path2['loaded']['visit_occurrence']} visits",
        ):
            self.assertIn(sentence, text)

    def test_reports_of_different_runs_are_refused(self):
        path1, path2 = rp.report("path1"), copy.deepcopy(rp.report("path2"))
        path2["matching"]["measurement"]["linked"] += 1
        with self.assertRaisesRegex(ValueError, "Lab values"):
            rp.paths(path1, path2)


if __name__ == "__main__":
    unittest.main()
