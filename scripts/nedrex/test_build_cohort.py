# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""The NeDRex disease module to OMOP cohort definition (#1167).

The module below is invented (mondo.90000xx, fictional drug names and concept
ids), so the tests need neither the graph nor the OHDSI service. The last
class checks the committed rheumatoid arthritis definition.

    python3 -m unittest discover -s scripts/nedrex -p "test_*.py" -v
"""

from __future__ import annotations

import importlib.util
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent

_spec = importlib.util.spec_from_file_location("build_cohort", HERE / "build_cohort.py")
bc = importlib.util.module_from_spec(_spec)
assert _spec.loader is not None
sys.modules[_spec.name] = bc
_spec.loader.exec_module(bc)

MODULE = {
    "root": "mondo.9000001",
    "release": {"version": "2.2.13", "licence": "CC-BY-4.0"},
    "disorders": [
        {"id": "mondo.9000001", "name": "fictional joint disorder", "icd10": ["M99"], "snomed": ["1001"]},
        {"id": "mondo.9000002", "name": "fictional joint disorder type 2", "icd10": [], "snomed": ["1002"]},
        {"id": "mondo.9000003", "name": "fictional rare subtype", "icd10": [], "snomed": []},
    ],
    "conditions": [
        {"code": "1001", "conceptId": 501, "conceptName": "Joint disorder", "disorder": "mondo.9000001", "route": "snomedct"},
        {"code": "1002", "conceptId": 502, "conceptName": "Joint disorder 2", "disorder": "mondo.9000002", "route": "snomedct"},
        {"code": "1003", "conceptId": None, "conceptName": None, "disorder": "mondo.9000002", "route": "icd10"},
    ],
    "drugs": [
        {"id": "drugbank.X1", "name": "Alphamab", "drugCentral": True, "disorders": ["mondo.9000001"]},
        {"id": "drugbank.X2", "name": "Betanol", "drugCentral": True, "disorders": ["mondo.9000002"]},
        {"id": "drugbank.X3", "name": "Gammasalt acetate", "drugCentral": True, "disorders": ["mondo.9000001"]},
        {"id": "drugbank.X4", "name": "Vitamin Q", "drugCentral": False, "disorders": ["mondo.9000001"]},
        {"id": "drugbank.X5", "name": "Betanol sodium", "drugCentral": True, "disorders": ["mondo.9000001"]},
    ],
}
INGREDIENTS = {
    "alphamab": {"conceptId": 9001, "conceptName": "alphamab", "conceptCode": "11"},
    "betanol": {"conceptId": 9002, "conceptName": "betanol", "conceptCode": "12"},
    "betanol sodium": {"conceptId": 9002, "conceptName": "betanol", "conceptCode": "12", "via": "betanol"},
    "gammasalt acetate": None,
    "vitamin q": {"conceptId": 9004, "conceptName": "vitamin q", "conceptCode": "14"},
}


def _items(definition: dict, set_id: int) -> list[dict]:
    cs = next(c for c in definition["ConceptSets"] if c["id"] == set_id)
    return [i["concept"] for i in cs["expression"]["items"]]


class Definition(unittest.TestCase):
    def setUp(self) -> None:
        self.d = bc.build_definition(MODULE, INGREDIENTS)

    def test_condition_set_has_every_mapped_concept_once(self) -> None:
        ids = [c["CONCEPT_ID"] for c in _items(self.d, bc.CONDITION_SET)]
        self.assertEqual(ids, [501, 502])  # the code with no OMOP concept is left out

    def test_drug_set_is_drugcentral_ingredients_deduplicated(self) -> None:
        names = [c["CONCEPT_NAME"] for c in _items(self.d, bc.DRUG_SET)]
        self.assertEqual(names, ["alphamab", "betanol"])
        for c in _items(self.d, bc.DRUG_SET):
            self.assertEqual((c["VOCABULARY_ID"], c["CONCEPT_CLASS_ID"]), ("RxNorm", "Ingredient"))

    def test_ctd_flag_takes_ctd_only_indications(self) -> None:
        names = [c["CONCEPT_NAME"] for c in _items(bc.build_definition(MODULE, INGREDIENTS, ctd=True), bc.DRUG_SET)]
        self.assertIn("vitamin q", names)

    def test_every_item_includes_descendants(self) -> None:
        for cs in self.d["ConceptSets"]:
            for item in cs["expression"]["items"]:
                self.assertTrue(item["includeDescendants"])
                self.assertFalse(item["isExcluded"])

    def test_circe_shape(self) -> None:
        self.assertEqual(
            self.d["PrimaryCriteria"]["CriteriaList"], [{"ConditionOccurrence": {"CodesetId": bc.CONDITION_SET}}]
        )
        rule = self.d["InclusionRules"][0]["expression"]["CriteriaList"][0]
        self.assertEqual(rule["Criteria"], {"DrugExposure": {"CodesetId": bc.DRUG_SET}})
        self.assertEqual(rule["Occurrence"], {"Type": 2, "Count": 1})  # at least one
        for key in ("QualifiedLimit", "ExpressionLimit", "CollapseSettings", "cdmVersionRange"):
            self.assertIn(key, self.d)

    def test_name_never_looked_up_stops_the_build(self) -> None:
        partial = {k: v for k, v in INGREDIENTS.items() if k != "betanol"}
        with self.assertRaises(LookupError):
            bc.build_definition(MODULE, partial)


class Provenance(unittest.TestCase):
    def test_records_what_was_left_out(self) -> None:
        p = bc.build_provenance(MODULE, INGREDIENTS)
        self.assertEqual(p["drugsWithoutRxNormIngredient"], ["Gammasalt acetate"])
        self.assertEqual(p["drugsLeftOutCtdOnly"], ["Vitamin Q"])
        self.assertEqual(p["disordersWithoutHubCode"], ["mondo.9000003"])
        self.assertEqual(p["nedrex"]["licence"], "CC-BY-4.0")
        betanol = next(d for d in p["drugs"] if d["name"] == "betanol")
        self.assertEqual(betanol["nedrex"], ["drugbank.X2", "drugbank.X5"])


class Release(unittest.TestCase):
    def test_small_cells_are_suppressed(self) -> None:
        self.assertEqual(bc.suppress(0), 0)
        self.assertEqual(bc.suppress(4), "<5")
        self.assertEqual(bc.suppress(5), 5)

    def test_clinical_drug_reaches_ingredient_by_whole_word(self) -> None:
        self.assertTrue(bc.contains_ingredient("prednisone 10 mg oral tablet", "prednisone"))
        self.assertFalse(bc.contains_ingredient("prednisolone 5 mg oral tablet", "prednisone"))
        self.assertTrue(bc.contains_ingredient("24 hr metformin hydrochloride 500 mg", "metformin"))
        self.assertFalse(bc.contains_ingredient("methylprednisolone 4 mg", "prednisolone"))


class Committed(unittest.TestCase):
    """The rheumatoid arthritis definition for the call, as committed."""

    def setUp(self) -> None:
        self.d = json.loads((HERE / "cohorts" / "mondo-0008383.json").read_text(encoding="utf-8"))
        self.p = json.loads((HERE / "cohorts" / "mondo-0008383.provenance.json").read_text(encoding="utf-8"))
        self.ingredients = json.loads((HERE / "rxnorm-ingredients.json").read_text(encoding="utf-8"))

    def test_condition_is_rheumatoid_arthritis(self) -> None:
        self.assertEqual([c["CONCEPT_ID"] for c in _items(self.d, bc.CONDITION_SET)], [80809])

    def test_drug_set_holds_the_usual_dmards(self) -> None:
        names = {c["CONCEPT_NAME"] for c in _items(self.d, bc.DRUG_SET)}
        for expected in ("methotrexate", "adalimumab", "etanercept", "hydroxychloroquine", "sulfasalazine"):
            self.assertIn(expected, names)

    def test_every_drugcentral_drug_was_looked_up(self) -> None:
        looked_up = set(self.ingredients["ingredients"])
        accounted = {d.lower() for d in self.p["drugsWithoutRxNormIngredient"]}
        self.assertTrue(accounted <= looked_up)
        for d in self.p["drugs"]:
            self.assertIsInstance(d["conceptId"], int)

    def test_provenance_names_the_release_and_licence(self) -> None:
        self.assertEqual(self.p["nedrex"]["version"], "2.2.13")
        self.assertEqual(self.p["nedrex"]["licence"], "CC-BY-4.0")
        self.assertEqual(self.p["indicationSources"], "DrugCentral only")

    def test_aliases_resolve_to_their_target(self) -> None:
        for inn, us in self.ingredients["aliases"].items():
            hit = self.ingredients["ingredients"].get(inn)
            if hit:
                self.assertEqual(hit["conceptName"], us)


if __name__ == "__main__":
    unittest.main()
