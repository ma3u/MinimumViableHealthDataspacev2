# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Terminology nodes are merged on their constrained key (#1215).

neo4j/init-schema.cypher makes SnomedConcept.conceptId, LoincCode.loincNumber
and RxNormConcept.rxcui unique. A MERGE on any other property (`code`, as the
loader and seed-study-results.cypher once did) is never seen by the
constraint, so the same concept can exist twice. These tests fail when:

- a Cypher statement of scripts/load_fhir_neo4j.py links a terminology node
  by anything but its key, or drops `code`, which readers still show;
- any seed, generator or route MERGEs a terminology node on another property;
- neo4j/seed.sh stops running neo4j/migrate-terminology-keys.cypher after the
  seeds that write terminology nodes, or stops failing when one lacks its key.

Pure text checks, no Neo4j. The migration itself runs against a real Neo4j in
ui/__tests__/unit/lib/migrate-terminology-keys.neo4j.test.ts.

    python3 -m unittest scripts/test_load_fhir_neo4j.py -v
"""

from __future__ import annotations

import collections
import contextlib
import importlib.util
import io
import json
import re
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]

# The constrained key of each terminology label (neo4j/init-schema.cypher).
KEYS = {
    "SnomedConcept": "conceptId",
    "LoincCode": "loincNumber",
    "RxNormConcept": "rxcui",
}


def load_loader():
    """scripts/load_fhir_neo4j.py, with a stand-in for the neo4j driver."""
    if "neo4j" not in sys.modules:
        stub = types.ModuleType("neo4j")
        stub.GraphDatabase = object  # never called: the tests only read Cypher
        sys.modules["neo4j"] = stub
    spec = importlib.util.spec_from_file_location(
        "load_fhir_neo4j", ROOT / "scripts" / "load_fhir_neo4j.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# `MERGE (x:Label {prop:` in Cypher, and `{{prop:` in a Python f-string.
MERGE_ON = re.compile(
    r"MERGE\s*\(\s*\w*\s*:\s*(SnomedConcept|LoincCode|RxNormConcept)\s*\{\{?\s*(\w+)\s*:"
)
# The same with the label and the property from a template (store.ts).
TEMPLATE_MERGE = re.compile(r"MERGE\s*\(\s*\w*\s*:\s*\$\{label\}\s*\{\$\{key\}\s*:")


def merges_in(text: str) -> list[tuple[str, str]]:
    return MERGE_ON.findall(text)


class LoaderCypher(unittest.TestCase):
    loader = load_loader()
    LINKS = {
        "LINK_CONDITIONS_SNOMED": "SnomedConcept",
        "LINK_OBSERVATIONS_LOINC": "LoincCode",
        "LINK_MEDICATIONS_RXNORM": "RxNormConcept",
        "LINK_PROCEDURES_SNOMED": "SnomedConcept",
        "LINK_OBSERVATIONS_SNOMED": "SnomedConcept",
    }

    def test_every_link_merges_on_the_constrained_key(self):
        for name, label in self.LINKS.items():
            with self.subTest(statement=name):
                cypher = getattr(self.loader, name)
                self.assertEqual(merges_in(cypher), [(label, KEYS[label])])

    def test_every_link_keeps_code_for_its_readers(self):
        for name, label in self.LINKS.items():
            with self.subTest(statement=name):
                cypher = getattr(self.loader, name)
                self.assertRegex(cypher, r"ON CREATE SET \w+\.code = row\.code")

    def test_snomed_and_rxnorm_keys_are_strings(self):
        # #1231: a uniqueness constraint treats 415749005 and "415749005" as
        # two values. Every key is a string, so the loader matches and merges
        # on toString(row.code) and never on an integer.
        for name in ("LINK_CONDITIONS_SNOMED", "LINK_PROCEDURES_SNOMED", "LINK_MEDICATIONS_RXNORM"):
            with self.subTest(statement=name):
                cypher = getattr(self.loader, name)
                self.assertNotIn("toInteger", cypher)
                self.assertRegex(cypher, r"WHERE known\.(conceptId|rxcui) = toString\(row\.code\)")
                self.assertRegex(cypher, r"MERGE \(\w+:(SnomedConcept|RxNormConcept) \{(conceptId|rxcui): toString\(row\.code\)\}\)")

    def test_parse_bundle_hands_the_links_the_code(self):
        import json
        import tempfile

        coding = lambda system, code: {"coding": [{"system": system, "code": code, "display": code}]}  # noqa: E731
        bundle = {
            "resourceType": "Bundle",
            "entry": [
                {"resource": {"resourceType": "Patient", "id": "p-1215"}},
                {"resource": {"resourceType": "Condition", "id": "c", "code": coding("http://snomed.info/sct", "44054006")}},
                {"resource": {"resourceType": "Observation", "id": "o", "code": coding("http://loinc.org", "4548-4"),
                              "valueQuantity": {"value": 6.1, "unit": "%"}}},
                {"resource": {"resourceType": "MedicationRequest", "id": "m",
                              "medicationCodeableConcept": coding("http://www.nlm.nih.gov/research/umls/rxnorm", "860975")}},
                {"resource": {"resourceType": "Procedure", "id": "pr", "code": coding("http://snomed.info/sct", "73761001")}},
            ],
        }
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump(bundle, f)
        try:
            data = self.loader.parse_bundle(f.name, "")
        finally:
            Path(f.name).unlink()
        self.assertEqual(
            {k: [r["code"] for r in data[k]] for k in ("snomed_rows", "loinc_rows", "rxnorm_rows", "proc_snomed_rows")},
            {"snomed_rows": ["44054006"], "loinc_rows": ["4548-4"], "rxnorm_rows": ["860975"], "proc_snomed_rows": ["73761001"]},
        )


class ObservationFidelity(unittest.TestCase):
    """#1218: an Observation keeps every coding, a numeric value with its UCUM
    code and printed unit, and its components. A Synthea blood pressure panel
    has no value of its own and two components; the loader kept neither."""

    loader = load_loader()

    def parse(self, *resources):
        import json
        import tempfile

        bundle = {"resourceType": "Bundle", "entry": [
            {"resource": {"resourceType": "Patient", "id": "p-1218"}},
            *({"resource": r} for r in resources),
        ]}
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump(bundle, f)
        try:
            return self.loader.parse_bundle(f.name, "")
        finally:
            Path(f.name).unlink()

    # As Synthea writes it (vital-signs, LOINC 85354-9, two components).
    BP_PANEL = {
        "resourceType": "Observation", "id": "bp-1218", "status": "final",
        "category": [{"coding": [{"system": "http://terminology.hl7.org/CodeSystem/observation-category",
                                  "code": "vital-signs"}]}],
        "code": {"coding": [{"system": "http://loinc.org", "code": "85354-9",
                             "display": "Blood pressure panel with all children optional"}],
                 "text": "Blood pressure panel with all children optional"},
        "effectiveDateTime": "2024-05-06T08:00:00+02:00",
        "component": [
            {"code": {"coding": [{"system": "http://loinc.org", "code": "8462-4", "display": "Diastolic Blood Pressure"}]},
             "valueQuantity": {"value": 82, "unit": "mm[Hg]", "system": "http://unitsofmeasure.org", "code": "mm[Hg]"}},
            {"code": {"coding": [{"system": "http://loinc.org", "code": "8480-6", "display": "Systolic Blood Pressure"}]},
             "valueQuantity": {"value": 131, "unit": "mm[Hg]", "system": "http://unitsofmeasure.org", "code": "mm[Hg]"}},
        ],
    }

    def test_a_blood_pressure_panel_keeps_both_values(self):
        row = self.parse(self.BP_PANEL)["observations"][0]
        self.assertEqual(row["code"], "85354-9")
        self.assertIsNone(row["value"])
        self.assertEqual(row["componentCodes"], ["8462-4", "8480-6"])
        self.assertEqual(row["componentValues"], [82.0, 131.0])
        self.assertEqual(row["componentUnits"], ["mm[Hg]", "mm[Hg]"])
        self.assertEqual(row["componentUcumCodes"], ["mm[Hg]", "mm[Hg]"])
        self.assertEqual(row["componentAbsentCodes"], [])

    def test_a_component_without_a_value_is_named_not_dropped(self):
        panel = dict(self.BP_PANEL, component=[
            self.BP_PANEL["component"][1],
            {"code": {"coding": [{"system": "http://loinc.org", "code": "8462-4"}]},
             "dataAbsentReason": {"coding": [{"code": "unknown"}]}},
        ])
        row = self.parse(panel)["observations"][0]
        self.assertEqual(row["componentCodes"], ["8480-6"])
        self.assertEqual(row["componentAbsentCodes"], ["8462-4"])

    def test_the_value_is_a_number_with_its_ucum_code_and_printed_unit(self):
        row = self.parse({
            "resourceType": "Observation", "id": "hb",
            "code": {"coding": [{"system": "http://loinc.org", "code": "718-7"}]},
            "valueQuantity": {"value": 13.9, "unit": "g/dL", "system": "http://unitsofmeasure.org", "code": "g/dL"},
        })["observations"][0]
        self.assertEqual(row["value"], 13.9)
        self.assertIsInstance(row["value"], float)
        self.assertEqual((row["unit"], row["ucumCode"]), ("g/dL", "g/dL"))

    def test_a_printed_unit_is_not_called_ucum(self):
        row = self.parse({
            "resourceType": "Observation", "id": "x",
            "code": {"coding": [{"system": "http://loinc.org", "code": "2339-0"}]},
            "valueQuantity": {"value": "5,5", "unit": "mmol/l"},
        })["observations"][0]
        self.assertIsNone(row["value"])
        self.assertEqual(row["unit"], "mmol/l")
        self.assertIsNone(row["ucumCode"])

    def test_every_coding_is_kept_loinc_first(self):
        data = self.parse({
            "resourceType": "Observation", "id": "multi",
            "code": {"coding": [
                {"system": "http://snomed.info/sct", "code": "271649006", "display": "Systolic blood pressure"},
                {"system": "http://loinc.org", "code": "8480-6", "display": "Systolic blood pressure"},
                {"system": "urn:oid:1.2.276.0.76.5.409", "code": "RR-SYS"},
            ]},
            "valueQuantity": {"value": 120, "unit": "mm[Hg]"},
        })
        row = data["observations"][0]
        self.assertEqual(row["code"], "8480-6")
        self.assertEqual(row["codingCodes"], ["8480-6", "271649006", "RR-SYS"])
        self.assertEqual(row["codingSystems"][0], "http://loinc.org")
        self.assertEqual([r["code"] for r in data["loinc_rows"]], ["8480-6"])
        self.assertEqual([r["code"] for r in data["obs_snomed_rows"]], ["271649006"])

    def test_a_coded_result_keeps_its_code_and_has_no_number(self):
        """#1432: a valueCodeableConcept was dropped, and the OMOP transform
        wrote 0.0 for it. SNOMED first, as Synthea codes urine colour."""
        row = self.parse({
            "resourceType": "Observation", "id": "urine-colour",
            "category": [{"coding": [{"code": "laboratory"}]}],
            "code": {"coding": [{"system": "http://loinc.org", "code": "5778-6"}]},
            "valueCodeableConcept": {"coding": [
                {"system": "urn:oid:1.2.3", "code": "BR"},
                {"system": "http://snomed.info/sct", "code": "371254008",
                 "display": "Brown color (qualifier value)"},
            ], "text": "Brown"},
        })["observations"][0]
        self.assertIsNone(row["value"])
        self.assertEqual(
            (row["valueCode"], row["valueCodeSystem"], row["valueDisplay"]),
            ("371254008", "http://snomed.info/sct", "Brown color (qualifier value)"),
        )

    def test_a_numeric_result_has_no_coded_value(self):
        row = self.parse({
            "resourceType": "Observation", "id": "hb2",
            "code": {"coding": [{"system": "http://loinc.org", "code": "718-7"}]},
            "valueQuantity": {"value": 13.9, "unit": "g/dL"},
        })["observations"][0]
        self.assertEqual((row["valueCode"], row["valueDisplay"]), (None, None))

    def test_the_upsert_writes_what_the_parser_keeps(self):
        cypher = self.loader.UPSERT_OBSERVATIONS
        for prop in ("valueQuantity", "ucumCode", "codingCodes", "componentCodes",
                     "componentValues", "componentUcumCodes", "componentAbsentCodes",
                     "valueCode", "valueCodeSystem", "valueDisplay"):
            self.assertIn(f"o.{prop}", cypher)


class RecordStatus(unittest.TestCase):
    """ADR-122: the OMOP transform reads the status, so the loader keeps it."""

    def test_the_status_fields_are_parsed_and_written(self):
        loader = load_loader()
        bundle = {
            "resourceType": "Bundle",
            "entry": [
                {"resource": {"resourceType": "Patient", "id": "p"}},
                {"resource": {
                    "resourceType": "Condition", "id": "c",
                    "subject": {"reference": "Patient/p"},
                    "verificationStatus": {"coding": [{"code": "refuted"}]},
                }},
                {"resource": {
                    "resourceType": "Condition", "id": "silent",
                    "subject": {"reference": "Patient/p"},
                }},
                {"resource": {
                    "resourceType": "Observation", "id": "o",
                    "subject": {"reference": "Patient/p"},
                    "status": "cancelled",
                }},
            ],
        }
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "bundle.json"
            path.write_text(json.dumps(bundle), encoding="utf-8")
            data = loader.parse_bundle(str(path), "")
        self.assertEqual(
            [c["verificationStatus"] for c in data["conditions"]], ["refuted", None]
        )
        self.assertEqual(data["observations"][0]["status"], "cancelled")
        self.assertIn(
            "c.verificationStatus = row.verificationStatus", loader.UPSERT_CONDITIONS
        )
        self.assertIn("o.status   = row.status", loader.UPSERT_OBSERVATIONS)


class KnownPatientsOnly(unittest.TestCase):
    """A reload must not add patients (#1581): Synthea makes new ones each run."""

    def run_loader(self, known: list[str]) -> tuple[object, list[str]]:
        """main() on two bundles, a and b; the exit message and the Cypher run."""
        loader = load_loader()
        ran = []

        class Result:
            def single(self):
                return {"known": known}

            def consume(self):
                pass

        class Session:
            def run(self, cypher, **_):
                ran.append(cypher)
                return Result()

            def __enter__(self):
                return self

            def __exit__(self, *_):
                return False

        driver = types.SimpleNamespace(session=Session, close=lambda: None)
        loader.GraphDatabase = types.SimpleNamespace(driver=lambda *_, **__: driver)
        loader.load_bundle = lambda *_: ran.append("LOAD")
        with tempfile.TemporaryDirectory() as folder:
            for pid in ("a", "b"):
                Path(folder, f"{pid}.json").write_text(json.dumps(
                    {"entry": [{"resource": {"resourceType": "Patient", "id": pid}}]}
                ), encoding="utf-8")
            argv = ["load", "--dir", folder, "--known-patients-only"]
            with mock.patch.object(sys, "argv", argv), contextlib.redirect_stdout(io.StringIO()):
                try:
                    loader.main()
                except SystemExit as stop:
                    return stop.code, ran
        return None, ran

    def test_an_unknown_patient_stops_the_run_before_the_first_write(self):
        code, ran = self.run_loader(known=["a"])
        self.assertIn("1 patients of these bundles are not in the graph, for example b", code)
        self.assertEqual(len(ran), 1)
        self.assertNotRegex(ran[0], r"\b(MERGE|CREATE|SET)\b")

    def test_known_patients_are_loaded(self):
        code, ran = self.run_loader(known=["a", "b"])
        self.assertIsNone(code)
        self.assertEqual(ran.count("LOAD"), 2)


class ImportTime(unittest.TestCase):
    """ADR-140: every importer writes where a record came from and when."""

    IMPORTERS = {
        "scripts/load_fhir_neo4j.py": "'fhir-load'",
        "scripts/generate-graph-seed.py": "'demo-generator'",
        "scripts/generate-persona-overview-seed.py": "'demo-seed'",
        "scripts/openehr/path1.py": "'openEHR'",
        "neo4j/insert-synthetic-schema-data.cypher": "'demo-seed'",
        "neo4j/issue-19-demo-seed.cypher": "'demo-seed'",
        "neo4j/seed-persona-overview.cypher": "'demo-seed'",
        "neo4j/seed-study-results.cypher": "'demo-seed'",
        "neo4j/seed-openehr-records.cypher": "'openEHR'",
        "ui/src/lib/fhir-documents/store.ts": "'fhir-document'",
        "ui/src/lib/patient/app-observations.ts": "'klarbefund-app'",
        "ui/src/lib/patient/app-wearables.ts": "'klarbefund-app'",
    }

    def test_every_importer_names_its_source_and_the_time(self):
        for path, source in self.IMPORTERS.items():
            with self.subTest(path):
                text = (ROOT / path).read_text(encoding="utf-8")
                written = re.search(r"sourceSystem = (?:coalesce\(\w+\.sourceSystem, )?('[\w-]+')", text)
                self.assertIsNotNone(written, "writes no sourceSystem")
                self.assertEqual(written.group(1), source)
                self.assertRegex(text, r"importedAt = (?:coalesce\(\w+\.importedAt, )?datetime\(\)")

    def test_the_loader_stamps_each_kind_it_loads_with_the_run(self):
        loader = load_loader()
        ran = []

        class Tx:
            def run(self, cypher, **params):
                ran.append((cypher, params))

            def commit(self):
                pass

            def __enter__(self):
                return self

            def __exit__(self, *_):
                return False

        class Session:
            def begin_transaction(self):
                return Tx()

        bundle = {
            "resourceType": "Bundle",
            "entry": [
                {"resource": {"resourceType": "Patient", "id": "p"}},
                {"resource": {
                    "resourceType": "Condition", "id": "c",
                    "subject": {"reference": "Patient/p"},
                }},
            ],
        }
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "bundle.json"
            path.write_text(json.dumps(bundle), encoding="utf-8")
            loader.load_bundle(Session(), str(path), "", collections.defaultdict(int), "run-1")
        stamped = {
            re.search(r"\(n:(\w+)", cypher).group(1): params
            for cypher, params in ran
            if "importRun" in cypher
        }
        self.assertEqual(set(stamped), {"Patient", "Condition"})
        self.assertEqual(stamped["Condition"]["runId"], "run-1")
        self.assertEqual(len(stamped["Condition"]["ids"]), 1)


class EveryMergeOnTheKey(unittest.TestCase):
    """No file in the repository MERGEs a terminology node on another property."""

    SOURCES = [
        *sorted((ROOT / "neo4j").glob("*.cypher")),
        *sorted((ROOT / "scripts").glob("*.py")),
        *sorted((ROOT / "scripts").glob("*.cypher")),
        *sorted((ROOT / "ui" / "src").rglob("*.ts")),
        *sorted((ROOT / "services" / "neo4j-proxy" / "src").rglob("*.ts")),
    ]

    def test_the_scan_finds_the_known_merges(self):
        found = sum(len(merges_in(p.read_text(encoding="utf-8"))) for p in self.SOURCES)
        # The loader's four, the seeds', the generators' and the backfill's.
        self.assertGreater(found, 20)

    def test_every_terminology_merge_uses_the_constrained_key(self):
        wrong = []
        for path in self.SOURCES:
            if path.name == Path(__file__).name:
                continue
            for label, prop in merges_in(path.read_text(encoding="utf-8")):
                if prop != KEYS[label]:
                    wrong.append(f"{path.relative_to(ROOT)}: MERGE (:{label} {{{prop}: ...}})")
        self.assertEqual(wrong, [], "merge on the key init-schema.cypher constrains (#1215)")

    def test_the_document_import_merges_on_the_key_it_is_given(self):
        store = (ROOT / "ui" / "src" / "lib" / "fhir-documents" / "store.ts").read_text(encoding="utf-8")
        self.assertRegex(store, TEMPLATE_MERGE)
        for label, key in KEYS.items():
            self.assertIn(f'CODED_BY("{label}", "{key}", "code")', store)

    def test_the_keys_are_the_constrained_ones(self):
        schema = (ROOT / "neo4j" / "init-schema.cypher").read_text(encoding="utf-8")
        for label, key in KEYS.items():
            self.assertRegex(
                schema,
                rf"FOR \(\w+:{label}\) REQUIRE \w+\.{key} IS UNIQUE",
            )


class SeedRunsTheMigration(unittest.TestCase):
    seed = (ROOT / "neo4j" / "seed.sh").read_text(encoding="utf-8")
    MIGRATION = 'run_file "$SEED_DIR"/migrate-terminology-keys.cypher'
    # Every seed.sh file that writes terminology nodes; the migration runs after them.
    WRITERS = [
        "insert-synthetic-schema-data.cypher",
        "seed-persona-overview.cypher",
        "seed-study-results.cypher",
        "backfill-coded-by.cypher",
        "issue-19-demo-seed.cypher",
        "migrate-snomed-condition-codes.cypher",
    ]

    def phases(self) -> dict[str, str]:
        demo = self.seed.split('if [ "${SEED_PHASE:-}" = "demo-only" ]; then', 1)[1].split("\nfi\n", 1)[0]
        # The full pipeline starts where the fast paths have exited.
        full = self.seed.split('\nrun_file "$SEED_DIR"/init-schema.cypher "schema"\n', 1)[1]
        return {"demo-only": demo, "full": full}

    def test_the_migration_file_exists(self):
        self.assertTrue((ROOT / "neo4j" / "migrate-terminology-keys.cypher").is_file())

    def test_both_phases_run_it_after_every_writer_and_check_the_keys(self):
        for phase, body in self.phases().items():
            with self.subTest(phase=phase):
                self.assertIn(self.MIGRATION, body)
                at = body.index(self.MIGRATION)
                for writer in self.WRITERS:
                    if writer in body:
                        self.assertLess(body.index(writer), at, f"{writer} runs after the migration")
                self.assertIn("check_terminology_keys", body[at:])

    def test_a_node_without_its_key_fails_the_run(self):
        check = self.seed.split("check_terminology_keys() {", 1)[1].split("\n}\n", 1)[0]
        for label, key in KEYS.items():
            self.assertIn(f"MATCH (n:{label}) WHERE n.{key} IS NULL", check)
        self.assertIn('failed+=("terminology nodes without their key', check)


class MigrationCypher(unittest.TestCase):
    text = (ROOT / "neo4j" / "migrate-terminology-keys.cypher").read_text(encoding="utf-8")

    def test_it_keys_every_label_and_reports_what_is_left(self):
        for label, key in KEYS.items():
            with self.subTest(label=label):
                self.assertIn(f"MATCH (n:{label})\nWHERE n.{key} IS NULL AND n.code IS NOT NULL", self.text)
                self.assertIn(f"SET node.{key} = coalesce(node.{key}, code)", self.text)
        self.assertIn("AS unkeyedTerminologyNodes", self.text)

    def test_it_moves_relationships_without_doubling_them(self):
        self.assertEqual(self.text.count("mergeRels: true"), 3)
        self.assertNotRegex(self.text, r"\bCREATE\b")


class CareActorsTest(unittest.TestCase):
    """#1217 (ADR-104): a Synthea run's Practitioners, Organizations,
    PractitionerRoles and Devices become nodes, and the records link to them."""

    @classmethod
    def setUpClass(cls):
        cls.loader = load_loader()

    def bundle(self, tmp: Path, name: str, entries: list) -> str:
        path = tmp / name
        path.write_text(json.dumps({"resourceType": "Bundle", "entry": [{"resource": r} for r in entries]}))
        return str(path)

    def test_a_stay_keeps_its_end_and_what_happened_during_it(self):
        # #1386: the hospital discharge report is built from these.
        system = "http://terminology.hl7.org/CodeSystem/discharge-disposition"
        data = self.loader.parse_bundle_data({"resourceType": "Bundle", "entry": [
            {"resource": {"resourceType": "Patient", "id": "pat-1"}},
            {"fullUrl": "urn:uuid:stay", "resource": {
                "resourceType": "Encounter", "id": "enc-1", "status": "finished", "class": {"code": "IMP"},
                "period": {"start": "2026-03-02", "end": "2026-03-09"},
                "reasonCode": [{"coding": [{"system": "http://snomed.info/sct", "code": "386661006", "display": "Fever"}]}],
                "hospitalization": {"dischargeDisposition": {"coding": [{"system": system, "code": "home"}], "text": "Home"}}}},
            {"resource": {"resourceType": "Condition", "id": "c-1", "encounter": {"reference": "urn:uuid:stay"}}},
            {"resource": {"resourceType": "Procedure", "id": "p-1", "encounter": {"reference": "Encounter/enc-1"}}},
            {"resource": {"resourceType": "Condition", "id": "c-2", "encounter": {"reference": "Encounter/other"}}},
            {"resource": {"resourceType": "Condition", "id": "c-3"}},
            {"resource": {"resourceType": "Observation", "id": "o-1", "encounter": {"reference": "urn:uuid:stay"}}},
            {"resource": {"resourceType": "MedicationRequest", "id": "m-1", "encounter": {"reference": "urn:uuid:stay"}}},
        ]}, "")
        stay = data["encounters"][0]
        self.assertEqual((stay["endDate"], stay["reasonCode"], stay["reasonDisplay"]), ("2026-03-09", "386661006", "Fever"))
        self.assertEqual((stay["dischargeDisposition"], stay["dischargeDispositionSystem"], stay["dischargeDispositionDisplay"]), ("home", system, "Home"))
        self.assertIsNone(stay["admitSource"])
        self.assertEqual(data["stay_rows"], {
            "Condition": [{"id": "c-1", "encounter": "enc-1"}],
            "Procedure": [{"id": "p-1", "encounter": "enc-1"}],
            "Observation": [{"id": "o-1", "encounter": "enc-1"}],
            "MedicationRequest": [{"id": "m-1", "encounter": "enc-1"}],
        })

    def test_an_office_visit_links_no_results_or_prescriptions(self):
        # ADR-139: only a hospital stay has a discharge report.
        visit = {"reference": "Encounter/enc-1"}
        data = self.loader.parse_bundle_data({"resourceType": "Bundle", "entry": [
            {"resource": {"resourceType": "Patient", "id": "pat-1"}},
            {"resource": {"resourceType": "Encounter", "id": "enc-1", "class": {"code": "AMB"}}},
            {"resource": {"resourceType": "Condition", "id": "c-1", "encounter": visit}},
            {"resource": {"resourceType": "Observation", "id": "o-1", "encounter": visit}},
            {"resource": {"resourceType": "MedicationRequest", "id": "m-1", "encounter": visit}},
        ]}, "")
        self.assertEqual(data["stay_rows"], {
            "Condition": [{"id": "c-1", "encounter": "enc-1"}], "Procedure": [], "Observation": [], "MedicationRequest": []})

    def test_discharge_medication_is_what_the_source_marks_so(self):
        # ADR-139
        def request(rid, *codes):
            return {"resource": {"resourceType": "MedicationRequest", "id": rid,
                                 "category": [{"coding": [{"code": c}]} for c in codes]}}
        data = self.loader.parse_bundle_data({"resourceType": "Bundle", "entry": [
            {"resource": {"resourceType": "Patient", "id": "pat-1"}},
            request("ward", "inpatient"), request("home", "inpatient", "discharge"), request("unsaid"),
        ]}, "")
        self.assertEqual([m["category"] for m in data["medications"]], ["inpatient", "discharge", None])

    def test_an_allergy_keeps_what_a_report_says_about_it(self):
        # #1386: an allergy from openEHR reaches the hub's reports.
        def concept(code, system="http://snomed.info/sct"):
            return {"coding": [{"system": system, "code": code, "display": f"d{code}"}]}
        data = self.loader.parse_bundle_data({"resourceType": "Bundle", "entry": [
            {"resource": {"resourceType": "Patient", "id": "pat-1"}},
            {"resource": {
                "resourceType": "AllergyIntolerance", "id": "a-1", "code": concept("91936005"),
                "clinicalStatus": concept("active", "x"), "verificationStatus": concept("refuted", "x"),
                "type": "allergy", "category": ["medication", "food"], "criticality": "high",
                "onsetDateTime": "2002-07-01"}},
            {"resource": {"resourceType": "AllergyIntolerance", "id": "a-2", "code": {"text": "Nuts"}}},
        ]}, "")
        self.assertEqual(data["allergies"][0], {
            "id": "a-1", "name": "d91936005", "code": "91936005", "display": "d91936005",
            "codeSystem": "http://snomed.info/sct", "clinicalStatus": "active", "verificationStatus": "refuted",
            "type": "allergy", "category": "medication", "criticality": "high", "onsetDate": "2002-07-01",
            "patientId": "pat-1"})
        self.assertEqual((data["allergies"][1]["name"], data["allergies"][1]["code"]), ("Nuts", None))
        self.assertEqual(data["allergy_snomed_rows"], [{"id": "a-1", "code": "91936005", "display": "d91936005"}])

    def test_an_encounter_without_an_end_has_none(self):
        data = self.loader.parse_bundle_data({"resourceType": "Bundle", "entry": [
            {"resource": {"resourceType": "Patient", "id": "pat-1"}},
            {"resource": {"resourceType": "Encounter", "id": "enc-1", "period": {"start": "2026-03-02"}}},
        ]}, "")
        self.assertIsNone(data["encounters"][0]["endDate"])
        self.assertEqual(data["stay_rows"], {"Condition": [], "Procedure": [], "Observation": [], "MedicationRequest": []})

    def test_conditional_and_literal_references_become_links(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            path = self.bundle(Path(d), "Lena_Hoffmann.json", [
                {"resourceType": "Patient", "id": "pat-1"},
                {"resourceType": "Encounter", "id": "enc-1",
                 "participant": [{"individual": {"reference": "Practitioner?identifier=http://hl7.org/fhir/sid/us-npi|9999"}}],
                 "serviceProvider": {"reference": "Organization?identifier=https://github.com/synthetichealth/synthea|org-1"}},
                {"resourceType": "MedicationRequest", "id": "med-1",
                 "requester": {"reference": "Practitioner/prac-1"}},
                {"resourceType": "Observation", "id": "obs-1",
                 "device": {"reference": "urn:uuid:dev-1", "type": "Device"}},
                {"resourceType": "Device", "id": "dev-1", "patient": {"reference": "urn:uuid:pat-1"},
                 "type": {"coding": [{"system": "http://snomed.info/sct", "code": "72506001", "display": "Implantable defibrillator"}]}},
            ])
            data = self.loader.parse_bundle(path, "")
        links = {(l["source"], l["rel"], l["target"], l["by"], l["ref"]) for l in data["links"]}
        self.assertEqual(links, {
            ("Encounter", "PARTICIPANT", "Practitioner", "identifier", "http://hl7.org/fhir/sid/us-npi|9999"),
            ("Encounter", "SERVICE_PROVIDER", "CareOrganization", "identifier", "https://github.com/synthetichealth/synthea|org-1"),
            ("MedicationRequest", "PRESCRIBED_BY", "Practitioner", "resourceId", "prac-1"),
            ("Observation", "MEASURED_BY", "Device", "resourceId", "dev-1"),
        })
        self.assertEqual(data["actors"]["devices"][0]["patientId"], "pat-1")
        self.assertEqual(data["actors"]["devices"][0]["typeCode"], "72506001")
        self.assertIsNone(data["actors"]["devices"][0]["emdnCode"])

    def test_practitioners_and_roles_keep_their_codes(self):
        prac = self.loader.actor_rows({
            "resourceType": "Practitioner", "id": "prac-1", "gender": "female",
            "identifier": [{"system": "http://hl7.org/fhir/sid/us-npi", "value": "9999"}],
            "name": [{"prefix": ["Dr."], "given": ["Jana"], "family": "Keller"}]}, "")
        self.assertEqual(prac[0], "practitioners")
        self.assertEqual(prac[1]["identifier"], "http://hl7.org/fhir/sid/us-npi|9999")
        self.assertEqual(prac[1]["name"], "Dr. Jana Keller")
        role = self.loader.actor_rows({
            "resourceType": "PractitionerRole", "id": "role-1",
            "practitioner": {"reference": "Practitioner/prac-1"},
            "organization": {"reference": "Organization?identifier=x|org-1"},
            "code": [{"coding": [{"system": self.loader.ISCO08, "code": "2211", "display": "Generalist medical practitioners"}]}]}, "")[1]
        self.assertEqual(role["iscoCode"], "2211")
        self.assertEqual(role["practitioner"], ("Practitioner", "resourceId", "prac-1"))
        self.assertEqual(role["organization"], ("Organization", "identifier", "x|org-1"))

    def test_every_link_seeks_a_literal_label_on_an_indexed_key(self):
        # The Azure seed stalled on `label IN labels(n)` (#1288).
        for source, _, rel in self.loader.ACTOR_LINKS:
            for target in self.loader.ACTOR_LABEL.values():
                for by in ("resourceId", "identifier"):
                    cypher = self.loader.link_cypher(source, rel, target, by)
                    self.assertIn(f"MATCH (n:{source} {{resourceId: row.id}})", cypher)
                    self.assertIn(f"MATCH (a:{target} {{{by}: row.ref}})", cypher)
                    self.assertNotIn("labels(", cypher)
        schema = (ROOT / "neo4j" / "init-schema.cypher").read_text()
        for label in ("Practitioner", "PractitionerRole", "CareOrganization", "Device"):
            self.assertRegex(schema, rf"FOR \(\w+:{label}\) REQUIRE \w+\.resourceId IS UNIQUE")
        self.assertIn("FOR (pr:Practitioner) ON (pr.identifier)", schema)
        self.assertIn("FOR (co:CareOrganization) ON (co.identifier)", schema)

    def test_information_bundles_load_first(self):
        order = self.loader.information_first([
            "/x/Anna_Meyer.json", "/x/practitionerInformation1.json",
            "/x/Zoe_Becker.json", "/x/hospitalInformation1.json"])
        self.assertEqual([Path(p).name for p in order[:2]],
                         ["hospitalInformation1.json", "practitionerInformation1.json"])


class RecordIdIndexes(unittest.TestCase):
    def test_the_schema_indexes_id_for_every_kind_the_loader_looks_up(self):
        loader = load_loader()
        schema = (ROOT / "neo4j" / "init-schema.cypher").read_text()
        for label in loader.RECORD_KINDS.values():
            self.assertIn(loader.id_index_cypher(label) + ";", schema)


if __name__ == "__main__":
    unittest.main()
