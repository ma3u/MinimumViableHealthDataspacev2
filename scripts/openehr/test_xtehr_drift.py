# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""freshEHR's EHDS mappings against the Xt-EHR releases (#1386).

    python3 -m unittest scripts/openehr/test_xtehr_drift.py
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import xtehr_drift as x  # noqa: E402

XT = "http://www.xt-ehr.eu/fhir/models/StructureDefinition/"


def sd(name, paths, kind="logical", derivation="specialization"):
    return {
        "name": name,
        "kind": kind,
        "derivation": derivation,
        "snapshot": {"element": [{"path": p, "min": m, "max": mx, "type": [{"code": t}]} for p, m, mx, t in paths]},
    }


def obligations(name, paths, actor=x.PRODUCER, code="SHALL:able-to-populate"):
    def ext():
        return {
            "url": x.OBLIGATION,
            "extension": [{"url": "code", "valueCode": code}, {"url": "actor", "valueCanonical": actor}],
        }

    return {
        "name": name,
        "kind": "logical",
        "derivation": "constraint",
        "differential": {"element": [{"path": p, "extension": [ext()]} for p in paths]},
    }


OLD = x.model_elements(
    [
        sd("EHDSProcedure", [("EHDSProcedure", 0, "*", "Base"), ("EHDSProcedure.code", 0, "1", "CodeableConcept"), ("EHDSProcedure.date[x]", 0, "1", "dateTime")]),
        sd("EHDSDosaging", [("EHDSDosaging", 0, "*", "Base"), ("EHDSDosaging.timing.repeat.frequency", 0, "1", "Base"), ("EHDSDosaging.sequence", 0, "1", "integer")]),
        sd("EHDSMedication", [("EHDSMedication", 0, "*", "Base"), ("EHDSMedication.packSize", 0, "1", "Quantity")]),
    ]
)
NEW = x.model_elements(
    [
        sd("EHDSProcedure", [("EHDSProcedure", 0, "*", "Base"), ("EHDSProcedure.code", 1, "1", "CodeableConcept"), ("EHDSProcedure.procedureDate[x]", 0, "1", "dateTime")]),
        sd(
            "EHDSDosage",
            [("EHDSDosage", 0, "*", "Base"), ("EHDSDosage.dosageDetails.repeat.frequency", 0, "1", "Base"), ("EHDSDosage.dosageDetails.sequence", 0, "1", "integer")],
        ),
        sd("EHDSMedication", [("EHDSMedication", 0, "*", "Base")]),
        sd(
            "EHDSPatientSummary",
            [
                ("EHDSPatientSummary", 0, "*", "Base"),
                ("EHDSPatientSummary.procedures.procedure", 0, "*", XT + "EHDSProcedure"),
                ("EHDSPatientSummary.immunisations.immunisation", 0, "*", XT + "EHDSImmunisation"),
                ("EHDSPatientSummary.header.author[x]", 0, "*", XT + "EHDSProcedure"),
            ],
        ),
    ]
)


class MappedPaths(unittest.TestCase):
    def test_reads_ehds_annotations_and_leaves_fhir_ones_out(self):
        templates = {
            "EHDS Procedure.t.json": {
                "a": {"mapTargetFhirPath": "EHDSProcedure.code", "mapTargetCardinality": "0..1"},
                "b": [{"mapTargetFhirPath": " EHDSProcedure.date[x] "}],
            },
            "EPS Procedure.t.json": {"c": {"mapTargetFhirPath": "Procedure.code"}},
            "EHDS Procedures.t.json": {"d": {"mapTargetFhirPath": "EHDSProcedure.code"}},
        }
        got = x.mapped_paths(templates)
        self.assertEqual(list(got), ["EHDSProcedure.code", "EHDSProcedure.date[x]"])
        self.assertEqual(got["EHDSProcedure.code"]["templates"], ["EHDS Procedure.t.json", "EHDS Procedures.t.json"])
        self.assertEqual(got["EHDSProcedure.code"]["cardinality"], ["0..1"])


class Models(unittest.TestCase):
    def test_keeps_logical_models_and_skips_their_constraints(self):
        got = x.model_elements([sd("EHDSA", [("EHDSA", 0, "*", "Base")]), obligations("EHDSAObligations", ["EHDSA"]), sd("X", [], kind="resource")])
        self.assertEqual(list(got), ["EHDSA"])

    def test_obligations_are_the_producers_shall_populate_outside_the_laboratory(self):
        got = x.producer_obligations(
            [
                obligations("EHDSProcedureObligations", ["EHDSProcedure.code"]),
                obligations("EHDSProcedureLaboratoryObligations", ["EHDSProcedure.note"]),
                obligations("EHDSConditionObligations", ["EHDSCondition.code"], actor="https://www.xt-ehr.eu/specifications/fhir/actor-consumer"),
                obligations("EHDSDeviceObligations", ["EHDSDevice.note"], code="SHOULD:able-to-populate"),
            ]
        )
        self.assertEqual(got, {"EHDSProcedure": ["EHDSProcedure.code"], "EHDSCondition": [], "EHDSDevice": []})


class Successor(unittest.TestCase):
    def test_a_curated_rename(self):
        self.assertEqual(x.successor("EHDSProcedure.date[x]", NEW)[0], "EHDSProcedure.procedureDate[x]")

    def test_a_renamed_model_with_a_prefix_rule(self):
        self.assertEqual(x.successor("EHDSDosaging.timing.repeat.frequency", NEW)[0], "EHDSDosage.dosageDetails.repeat.frequency")
        self.assertEqual(x.successor("EHDSDosaging.sequence", NEW)[0], "EHDSDosage.dosageDetails.sequence")

    def test_none_when_nothing_carries_it(self):
        self.assertEqual(x.successor("EHDSDosaging.asNeededFor", NEW)[0], None)
        self.assertEqual(x.successor("EHDSProcedure.nothing", NEW), (None, "no successor found"))


class Classify(unittest.TestCase):
    def setUp(self):
        mapped = {
            p: {"templates": ["t"], "cardinality": []}
            for p in ["EHDSProcedure.code", "EHDSProcedure.date[x]", "EHDSMedication.packSize", "EHDSDosaging.sequence", "EHDSProcedure.typo"]
        }
        self.rows = {r["path"]: r for r in x.classify(mapped, OLD, NEW)}

    def test_valid_with_its_cardinality_change(self):
        row = self.rows["EHDSProcedure.code"]
        self.assertEqual(row["status"], "valid")
        self.assertEqual(row["changes"], {"cardinality": ["0..1", "1..1"]})

    def test_moved_and_removed(self):
        # packSize's successor, item.amount, is not in this NEW: removed.
        self.assertEqual(self.rows["EHDSProcedure.date[x]"]["status"], "moved")
        self.assertEqual(self.rows["EHDSDosaging.sequence"]["successor"], "EHDSDosage.dosageDetails.sequence")
        self.assertEqual(self.rows["EHDSMedication.packSize"]["status"], "removed")

    def test_a_path_the_mapped_version_never_had(self):
        self.assertEqual(self.rows["EHDSProcedure.typo"]["status"], "not in 0.2.1")

    def test_summary_counts_every_status(self):
        s = x.summary(list(self.rows.values()))
        self.assertEqual(s, {"mapped": 5, "valid": 1, "moved": 2, "removed": 1, "not in 0.2.1": 1, "valid with changes": 1})


class Coverage(unittest.TestCase):
    def test_a_slot_typed_as_a_mapped_model_is_covered_but_not_in_the_header(self):
        rows = [
            {"path": "EHDSProcedure.code", "status": "valid"},
            {"path": "EHDSPatientSummary.procedures", "status": "valid"},
        ]
        obliged = {
            "EHDSPatientSummary": [
                "EHDSPatientSummary.header.author[x]",
                "EHDSPatientSummary.immunisations.immunisation",
                "EHDSPatientSummary.procedures.procedure",
            ],
            "EHDSProcedure": ["EHDSProcedure.code", "EHDSProcedure.procedureDate[x]"],
        }
        got = x.coverage(rows, obliged, NEW)
        self.assertEqual(got["EHDSPatientSummary"]["missing"], ["EHDSPatientSummary.immunisations.immunisation"])
        self.assertEqual((got["EHDSPatientSummary"]["header"], got["EHDSPatientSummary"]["headerCovered"]), (1, 0))
        self.assertEqual(got["EHDSProcedure"]["missing"], ["EHDSProcedure.procedureDate[x]"])

    def test_a_successor_covers_what_it_moved_to(self):
        rows = [{"path": "EHDSProcedure.date[x]", "status": "moved", "successor": "EHDSProcedure.procedureDate[x]"}]
        got = x.coverage(rows, {"EHDSProcedure": ["EHDSProcedure.procedureDate[x]"]}, NEW)
        self.assertEqual(got["EHDSProcedure"]["covered"], 1)


class Report(unittest.TestCase):
    def test_the_committed_report_matches_its_pins(self):
        report = json.loads((x.OUT / "xtehr-drift.json").read_text())
        self.assertEqual(report["freshehr"]["commit"], x.FRESHEHR_COMMIT)
        self.assertEqual((report["xtehr"]["mapped"], report["xtehr"]["current"]), (x.MAPPED, x.CURRENT))
        self.assertEqual(report["summary"], x.summary(report["paths"]))

    def test_every_successor_names_an_element_of_its_model(self):
        for old, (new, note) in x.SUCCESSORS.items():
            self.assertTrue(note)
            if new:
                self.assertTrue(new.startswith("EHDS"), old)

    def test_markdown_names_the_versions_and_each_section(self):
        report = json.loads((x.OUT / "xtehr-drift.json").read_text())
        md = x.markdown(report)
        for text in ("0.2.1", "1.0.0", "## Moved in 1.0.0", "## Removed in 1.0.0, no successor", "obliges a producer"):
            self.assertIn(text, md)
        self.assertNotIn("\u2014", md)


if __name__ == "__main__":
    unittest.main()
