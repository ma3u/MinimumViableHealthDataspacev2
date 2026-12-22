# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for scripts/fhir-omop (#1432). Standard library only.

    python3 -m unittest discover -s scripts/fhir-omop -p "test_*.py" -v
"""

from __future__ import annotations

import hashlib
import io
import json
import re
import sys
import tarfile
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(HERE))

import cdm  # noqa: E402
import compare  # noqa: E402
import ig  # noqa: E402

MANIFEST = ig.load_manifest()


def obs(oid: str, category: str | None, code: str, **extra):
    r = {
        "resourceType": "Observation",
        "id": oid,
        "code": {"coding": [{"system": "http://loinc.org", "code": code}]},
        "subject": {"reference": "Patient/fixture-p1"},
    }
    if category:
        r["category"] = [{"coding": [{"code": category}]}]
    r.update(extra)
    return r


class Keys(unittest.TestCase):
    """ADR-098: the same integer the Cypher and the graph seed derive."""

    def test_pinned_vectors(self):
        # Computed once from the definition (first 13 hex digits of the MD5);
        # a change to the derivation breaks every comparison with the graph.
        self.assertEqual(cdm.cdm_id("Patient/fixture-p1"), 2043546899313355)
        self.assertEqual(cdm.cdm_id("Encounter/enc-2000-0"), 2933907311533648)
        self.assertEqual(
            cdm.cdm_id("Observation/fixture-bp/component/8480-6"), 1885328684971758
        )

    def test_below_max_safe_integer(self):
        self.assertLess(cdm.cdm_id("Patient/x"), 2**53 - 1)

    def test_same_derivation_as_seed_and_cypher(self):
        seed = (ROOT / "scripts/generate-graph-seed.py").read_text(encoding="utf-8")
        self.assertIn("hashlib.md5(reference.encode()).hexdigest()[:13], 16)", seed)
        cypher = (ROOT / "neo4j/fhir-to-omop-transform.cypher").read_text(encoding="utf-8")
        self.assertIn("left(apoc.util.md5(['Patient/' + key]), 13)", cypher)
        self.assertIn("'/component/' + code]), 13)", cypher)


class SixtyFourBitKeys(unittest.TestCase):
    """ADR-112: an OMOP key is 64-bit wherever our export or catalogue declares it."""

    THIRTY_TWO_BIT = re.compile(r"^\s*(\w+)\s+(INTEGER|INT|INT4|SMALLINT|SERIAL)\b", re.I | re.M)

    def test_an_adr_098_key_does_not_fit_32_bits(self):
        self.assertGreater(cdm.cdm_id("Patient/a"), 2**31 - 1)
        self.assertLess(cdm.cdm_id("Patient/a"), 2**63)

    def test_every_key_column_is_bigint(self):
        for table, spec in cdm.TABLES.items():
            self.assertIn(spec["key"], cdm.KEY_COLUMNS, table)
        for column in ("person_id", "visit_occurrence_id"):
            self.assertIn(column, cdm.KEY_COLUMNS)
        for column in cdm.KEY_COLUMNS:
            self.assertEqual(cdm.sql_type(column), "BIGINT", column)
        # Concept ids stay as the CDM has them.
        self.assertEqual(cdm.sql_type("measurement_concept_id"), "INTEGER")

    def test_the_written_ddl_declares_no_key_32_bit(self):
        tables = {
            "person": [{"person_id": str(cdm.cdm_id("Patient/a")), "gender_concept_id": "8507"}],
            "visit_occurrence": [{"visit_occurrence_id": "1", "person_id": "2", "visit_start_date": "2020-01-01"}],
            "measurement": [
                {"measurement_id": "3", "person_id": "2", "visit_occurrence_id": "1", "value_as_number": "1.5"}
            ],
        }
        with tempfile.TemporaryDirectory() as tmp:
            cdm.write_tables(Path(tmp), tables)
            ddl = (Path(tmp) / "ddl.sql").read_text(encoding="utf-8")
            # ddl.sql is not a table: reading the export back gives the CSVs only.
            self.assertEqual(sorted(cdm.read_tables(Path(tmp))), sorted(tables))
        declared_32 = {m.group(1) for m in self.THIRTY_TWO_BIT.finditer(ddl)}
        self.assertFalse(declared_32 & cdm.KEY_COLUMNS, f"32-bit key columns: {declared_32 & cdm.KEY_COLUMNS}")
        self.assertEqual(ddl.count("person_id BIGINT"), 3)
        self.assertEqual(ddl.count("visit_occurrence_id BIGINT"), 2)
        self.assertIn("gender_concept_id INTEGER", ddl)
        self.assertIn("Deviation from the CDM v5.4 DDL", ddl)
        self.assertIn("ADR-112", ddl)

    def test_the_catalogue_declares_keys_64_bit(self):
        import catalog

        for column in cdm.KEY_COLUMNS:
            self.assertEqual(catalog._datatype(column), "long", column)
        seed = (HERE.parents[1] / "neo4j/register-omop-ig-catalogue.cypher").read_text(encoding="utf-8")
        declared = (re.findall(r"\{name: '(\w+)', title: '[^']*', description: '(?:[^'\\]|\\.)*', datatype: '(\w+)'\}", seed))
        keys = [(c, t) for c, t in declared if c in cdm.KEY_COLUMNS]
        self.assertGreaterEqual(len(keys), 9, "key columns found in the committed seed")
        self.assertEqual([k for k in keys if k[1] != "long"], [])


class Manifest(unittest.TestCase):
    def test_pinned(self):
        pkg = MANIFEST["package"]
        self.assertEqual((pkg["name"], pkg["version"]), ("hl7.fhir.uv.omop", "2.0.0"))
        self.assertRegex(pkg["sha256"], r"^[0-9a-f]{64}$")

    def test_maps_are_r4_and_known_tables(self):
        for name, spec in MANIFEST["maps"].items():
            self.assertTrue(name.endswith("V4"), name)
            self.assertTrue(spec["url"].endswith("/StructureMap/" + name), name)
            self.assertIn(spec["table"], cdm.TABLES, name)

    def test_routing_names_known_maps(self):
        for rule in MANIFEST["routing"]["rules"]:
            self.assertIn(rule["map"], MANIFEST["maps"])

    def test_findings_have_ids(self):
        ids = [f["id"] for f in MANIFEST["findings"]]
        self.assertEqual(len(ids), len(set(ids)))

    def test_filed_findings_name_a_jira_key(self):
        filed = [f for f in MANIFEST["findings"] if "hl7Jira" in f]
        self.assertTrue(filed)
        for f in filed:
            self.assertRegex(f["hl7Jira"], r"^FHIR-\d+$", f["id"])


class Routing(unittest.TestCase):
    def test_by_resource_type(self):
        self.assertEqual(ig.route({"resourceType": "Patient", "id": "p"}), "PersonMapV4")
        self.assertEqual(ig.route({"resourceType": "Encounter", "id": "e"}), "EncounterVisitMapV4")
        self.assertEqual(ig.route({"resourceType": "Condition", "id": "c"}), "ConditionMapV4")
        self.assertEqual(ig.route({"resourceType": "Procedure", "id": "x"}), "ProcedureMapV4")

    def test_observations_by_category_and_code(self):
        self.assertEqual(ig.route(obs("a", "laboratory", "4548-4")), "MeasurementMapV4")
        self.assertEqual(ig.route(obs("b", "vital-signs", "29463-7")), "SimpleVitalSignsMapV4")
        self.assertEqual(ig.route(obs("c", "vital-signs", "85354-9")), "BloodPressureVitalSignsMapV4")
        self.assertEqual(ig.route(obs("d", "social-history", "72166-2")), "ObservationMapV4")

    def test_what_no_map_takes(self):
        # A lone systolic value: Simple excludes it, BloodPressure wants the panel.
        self.assertIsNone(ig.route(obs("e", "vital-signs", "8480-6")))
        # Uncategorised: the hub's Cypher maps it to Measurement, the IG does not.
        self.assertIsNone(ig.route(obs("f", None, "2339-0")))
        mr = {"resourceType": "MedicationRequest", "id": "m"}
        self.assertIsNone(ig.route(mr))
        self.assertIn("MedicationStatement", ig.unmapped_reason(mr))


class Normalise(unittest.TestCase):
    def test_person_rekeyed_by_reference(self):
        patient = {"resourceType": "Patient", "id": "fixture-p1"}
        tables, notes = cdm.normalise_ig_output(
            patient,
            {"resourceType": "Person", "person_id": "4d1b-uuid", "gender_concept_id": 8507, "year_of_birth": 1970},
            "person",
        )
        row = tables["person"][0]
        self.assertEqual(row["person_id"], str(cdm.cdm_id("Patient/fixture-p1")))
        self.assertEqual(row["gender_concept_id"], "8507")
        self.assertTrue(any("not an integer" in n for n in notes))

    def test_measurement_references_and_concepts(self):
        o = obs("fixture-hba1c", "laboratory", "4548-4")
        tables, notes = cdm.normalise_ig_output(
            o,
            {
                "measurement_id": "lab-1",
                "person_id": "fixture-p1",
                "visit_occurrence_id": "enc-1",
                "measurement_concept_id": "4548-4",
                "measurement_datetime": "2026-03-01T08:00:00Z",
                "measurement_date": "2026-03-01T08:00:00Z",
                "value_as_number": 6.1,
            },
            "measurement",
        )
        row = tables["measurement"][0]
        self.assertEqual(row["measurement_id"], str(cdm.cdm_id("Observation/fixture-hba1c")))
        self.assertEqual(row["person_id"], str(cdm.cdm_id("Patient/fixture-p1")))
        self.assertEqual(row["visit_occurrence_id"], str(cdm.cdm_id("Encounter/enc-1")))
        self.assertEqual(row["measurement_concept_id"], "0")
        self.assertEqual(row["measurement_source_value"], "4548-4")
        self.assertEqual(row["measurement_date"], "2026-03-01")
        self.assertTrue(any("moved to measurement_source_value" in n for n in notes))

    def test_urn_uuid_reference(self):
        o = obs("fixture-hba1c", "laboratory", "4548-4")
        tables, _ = cdm.normalise_ig_output(
            o, {"person_id": "urn:uuid:fixture-p1", "visit_occurrence_id": "urn:uuid:enc-1"}, "measurement"
        )
        row = tables["measurement"][0]
        self.assertEqual(row["person_id"], str(cdm.cdm_id("Patient/fixture-p1")))
        self.assertEqual(row["visit_occurrence_id"], str(cdm.cdm_id("Encounter/enc-1")))

    def test_unit_text_goes_to_unit_source_value(self):
        o = obs("fixture-weight", "vital-signs", "29463-7")
        tables, _ = cdm.normalise_ig_output(
            o,
            {"measurement_concept_id": "Body weight", "unit_concept_id": "kg", "value_as_number": 81.5},
            "measurement",
        )
        row = tables["measurement"][0]
        self.assertEqual(row["unit_source_value"], "kg")
        self.assertEqual(row["unit_concept_id"], "0")
        self.assertEqual(row["measurement_source_value"], "Body weight")

    def test_existing_source_value_is_kept(self):
        o = obs("fixture-x", "laboratory", "1-1")
        tables, notes = cdm.normalise_ig_output(
            o, {"measurement_concept_id": "1-1", "measurement_source_value": "kept"}, "measurement"
        )
        self.assertEqual(tables["measurement"][0]["measurement_source_value"], "kept")
        self.assertTrue(any("dropped" in n for n in notes))

    def test_blood_pressure_recordset_keyed_like_the_cypher(self):
        bp = obs(
            "fixture-bp",
            "vital-signs",
            "85354-9",
            component=[
                {"code": {"coding": [{"code": "8480-6"}]}, "valueQuantity": {"value": 128}},
                {"code": {"coding": [{"code": "8462-4"}]}, "valueQuantity": {"value": 82}},
            ],
        )
        output = {
            "resourceType": "RecordSet",
            "measurement": [
                {"measurement_id": "bp-1", "person_id": "fixture-p1", "measurement_date": "2026-03-04"},
                {"measurement_date": "2026-03-04", "value_as_number": 128, "unit_concept_id": "mm[Hg]"},
                {"measurement_date": "2026-03-04", "value_as_number": 82, "unit_concept_id": "mm[Hg]"},
            ],
        }
        spec = MANIFEST["maps"]["BloodPressureVitalSignsMapV4"]
        tables, notes = cdm.normalise_ig_output(bp, output, spec["table"], spec["componentCodes"])
        keys = [r["measurement_id"] for r in tables["measurement"]]
        self.assertEqual(
            keys,
            [
                str(cdm.cdm_id("Observation/fixture-bp")),
                str(cdm.cdm_id("Observation/fixture-bp/component/8480-6")),
                str(cdm.cdm_id("Observation/fixture-bp/component/8462-4")),
            ],
        )
        # The map writes no person_id on component rows; the harness says so
        # and does not invent one.
        self.assertEqual(tables["measurement"][1].get("person_id", ""), "")
        self.assertEqual(sum("no person_id from the map" in n for n in notes), 2)

    def test_csv_round_trip(self):
        tables = {"person": [{"person_id": "2", "year_of_birth": "1970"}, {"person_id": "1", "year_of_birth": "1985"}]}
        with tempfile.TemporaryDirectory() as d:
            cdm.write_tables(Path(d), tables)
            back = cdm.read_tables(Path(d))
            header = (Path(d) / "person.csv").read_text().splitlines()[0]
        self.assertEqual(header, "person_id,year_of_birth")
        self.assertEqual([r["person_id"] for r in back["person"]], ["1", "2"])


class Compare(unittest.TestCase):
    def test_identical_tables_agree(self):
        t = {"person": [{"person_id": "1", "gender_concept_id": "8507", "year_of_birth": "1970"}]}
        report = compare.compare(t, json.loads(json.dumps(t)))
        self.assertEqual(report["summary"]["differing"], [])
        self.assertEqual(report["tables"]["person"]["agreement"], 1.0)

    def test_each_difference_in_its_bucket(self):
        left = {
            "measurement": [
                {"measurement_id": "1", "person_id": "9", "measurement_date": "2026-03-01", "measurement_source_value": "4548-4", "value_as_number": "6.1"},
                {"measurement_id": "2", "person_id": "9", "measurement_date": "2026-03-01"},
            ]
        }
        right = {
            "measurement": [
                {"measurement_id": "1", "person_id": "8", "measurement_date": "2026-03-02T10:00", "measurement_source_value": "4548-4", "value_as_number": "6.10"},
                {"measurement_id": "3", "person_id": "9", "measurement_date": "2026-03-01"},
            ]
        }
        r = compare.compare(left, right)["tables"]["measurement"]
        self.assertEqual(r["onlyLeft"], {"count": 1, "examples": ["2"]})
        self.assertEqual(r["onlyRight"], {"count": 1, "examples": ["3"]})
        self.assertEqual(set(r["differences"]), {"person_id", "measurement_date"})
        self.assertEqual(r["agreement"], 0.0)
        self.assertEqual((r["columnsOnlyLeft"], r["columnsOnlyRight"]), ([], []))

    def test_columns_one_side_fills(self):
        left = {"visit_occurrence": [{"visit_occurrence_id": "1", "visit_start_date": "2026-03-01"}]}
        right = {"visit_occurrence": [{"visit_occurrence_id": "1", "visit_start_date": "2026-03-01", "visit_end_date": "2026-03-02", "visit_source_value": ""}]}
        r = compare.compare(left, right)["tables"]["visit_occurrence"]
        self.assertEqual((r["columnsOnlyLeft"], r["columnsOnlyRight"]), ([], ["visit_end_date"]))

    def test_concept_zero_is_not_compared(self):
        left = {"condition_occurrence": [{"condition_occurrence_id": "1", "condition_concept_id": "0"}]}
        right = {"condition_occurrence": [{"condition_occurrence_id": "1", "condition_concept_id": "201826"}]}
        r = compare.compare(left, right)["tables"]["condition_occurrence"]
        self.assertEqual(r["differences"], {})

    def test_concept_ids_compared_when_both_set(self):
        left = {"person": [{"person_id": "1", "gender_concept_id": "8507"}]}
        right = {"person": [{"person_id": "1", "gender_concept_id": "8532"}]}
        r = compare.compare(left, right)["tables"]["person"]
        self.assertIn("gender_concept_id", r["differences"])

    def test_fixtures_report_only_and_strict(self):
        args = ["--left", str(HERE / "fixtures/graph"), "--right", str(HERE / "fixtures/ig")]
        with tempfile.TemporaryDirectory() as d, redirect_stdout(io.StringIO()) as out:
            report_path = Path(d) / "report.json"
            self.assertEqual(compare.main(args + ["--out", str(report_path)]), 0)
            self.assertEqual(compare.main(args + ["--strict"]), 1)
            report = json.loads(report_path.read_text())
        self.assertIn("measurement", out.getvalue())
        t = report["tables"]
        # What the fixtures were written to show (fixtures/README.md).
        self.assertEqual(t["drug_exposure"]["onlyLeft"]["count"], 1)
        self.assertEqual(t["observation"]["onlyRight"]["count"], 1)
        self.assertEqual(t["measurement"]["onlyLeft"]["count"], 1)
        self.assertEqual(set(t["measurement"]["differences"]), {"person_id", "measurement_source_value"})
        self.assertEqual(set(t["condition_occurrence"]["differences"]), {"condition_source_value"})
        self.assertEqual(set(t["person"]["differences"]), {"year_of_birth"})

    def test_missing_directory(self):
        with redirect_stdout(io.StringIO()), tempfile.TemporaryDirectory() as d:
            import contextlib

            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(compare.main(["--left", d, "--right", d + "/nope"]), 2)


def _package(path: Path, maps: list[str], recordset_imports: list[str], version: str = "2.0.0") -> None:
    with tarfile.open(path, "w:gz") as tar:

        def add(name: str, obj: dict) -> None:
            data = json.dumps(obj).encode()
            info = tarfile.TarInfo(f"package/{name}")
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))

        add("package.json", {"name": "hl7.fhir.uv.omop", "version": version, "fhirVersions": ["5.0.0"]})
        for name in maps:
            sm = {"resourceType": "StructureMap", "url": f"http://hl7.org/fhir/uv/omop/StructureMap/{name}"}
            if name == "RecordSetMapV4":
                sm["import"] = recordset_imports
            add(f"StructureMap-{name}.json", sm)


class VerifyPackage(unittest.TestCase):
    R5_IMPORTS = ["http://hl7.org/fhir/uv/omop/StructureMap/PersonMap"]

    def _check(self, maps, imports=None, version="2.0.0", pin_digest=True):
        with tempfile.TemporaryDirectory() as d:
            tgz = Path(d) / "package.tgz"
            _package(tgz, maps, imports if imports is not None else self.R5_IMPORTS, version)
            manifest = json.loads(json.dumps(MANIFEST))
            if pin_digest:
                manifest["package"]["sha256"] = hashlib.sha256(tgz.read_bytes()).hexdigest()
            return ig.verify_package(tgz, manifest)

    def test_matching_package(self):
        self.assertEqual(self._check(list(MANIFEST["maps"]) + ["RecordSetMapV4"]), [])

    def test_missing_map(self):
        problems = self._check([m for m in MANIFEST["maps"] if m != "PersonMapV4"])
        self.assertTrue(any("PersonMapV4" in p for p in problems))

    def test_wrong_digest_and_version(self):
        problems = self._check(list(MANIFEST["maps"]), version="2.0.1", pin_digest=False)
        self.assertTrue(any(p.startswith("sha256") for p in problems))
        self.assertTrue(any("version" in p for p in problems))

    def test_stale_finding(self):
        v4 = ["http://hl7.org/fhir/uv/omop/StructureMap/PersonMapV4"]
        problems = self._check(list(MANIFEST["maps"]) + ["RecordSetMapV4"], imports=v4)
        self.assertTrue(any("recordset-v4-imports-r5" in p for p in problems))


class Transform(unittest.TestCase):
    """transform.run with a stand-in for Matchbox: routing, counting, normalising."""

    def test_run_counts_and_normalises(self):
        import transform

        patient = {"resourceType": "Patient", "id": "fixture-p1"}
        lab = obs("fixture-hba1c", "laboratory", "4548-4")
        lone = obs("fixture-sys", "vital-signs", "8480-6")
        med = {"resourceType": "MedicationRequest", "id": "fixture-mr1"}
        cond = {"resourceType": "Condition", "id": "fixture-c1"}
        sent: list[str] = []

        def post(map_url, resource):
            sent.append(map_url.rsplit("/", 1)[1])
            if resource["resourceType"] == "Patient":
                return 200, {"resourceType": "Person", "person_id": "x", "year_of_birth": 1970}
            if resource["resourceType"] == "Condition":
                return 200, {"resourceType": "ConditionOccurrence"}  # nothing mapped
            return 500, {"resourceType": "OperationOutcome", "issue": [{"diagnostics": "boom"}]}

        tables, summary = transform.run([patient, lab, lone, med, cond], post)
        self.assertEqual(sent, ["PersonMapV4", "MeasurementMapV4", "ConditionMapV4"])
        self.assertEqual(tables["person"][0]["person_id"], str(cdm.cdm_id("Patient/fixture-p1")))
        self.assertEqual(summary["maps"]["PersonMapV4"]["rows"], 1)
        self.assertEqual(summary["maps"]["ConditionMapV4"]["empty"], 1)
        self.assertEqual(summary["maps"]["MeasurementMapV4"]["errors"], 1)
        self.assertIn("boom", summary["maps"]["MeasurementMapV4"]["firstErrors"][0])
        self.assertEqual(summary["unmapped"]["Observation"]["count"], 1)
        self.assertEqual(summary["unmapped"]["MedicationRequest"]["count"], 1)

    def test_adapt_keys_fit_int32_and_map_back(self):
        import transform

        cond = {
            "resourceType": "Condition",
            "id": "fixture-c1",
            "identifier": [{"value": "a-uuid"}],
            "subject": {"reference": "urn:uuid:fixture-p1"},
            "onsetDateTime": "1960-08-20T07:03:46+01:00",
        }
        key_map: dict[str, int] = {}
        out = transform.adapt(cond, ("keys", "dates"), key_map)
        self.assertEqual(cond["onsetDateTime"], "1960-08-20T07:03:46+01:00")  # a copy
        self.assertEqual(out["onsetDateTime"], "1960-08-20")
        short = int(out["identifier"][0]["value"])
        self.assertLess(short, 2**31)
        self.assertEqual(key_map[str(short)], cdm.cdm_id("Condition/fixture-c1"))
        person_short = out["subject"]["reference"].split("/")[1]
        self.assertEqual(key_map[person_short], cdm.cdm_id("Patient/fixture-p1"))
        tables, _ = cdm.normalise_ig_output(
            cond, {"condition_occurrence_id": short, "person_id": person_short}, "condition_occurrence", key_map=key_map
        )
        row = tables["condition_occurrence"][0]
        self.assertEqual(row["condition_occurrence_id"], str(cdm.cdm_id("Condition/fixture-c1")))
        self.assertEqual(row["person_id"], str(cdm.cdm_id("Patient/fixture-p1")))

    def test_adapted_run_is_labelled(self):
        import transform

        _, summary = transform.run([], lambda u, r: (200, {}), adaptations=("keys",))
        self.assertEqual(summary["adapted"], ["keys"])

    def test_bundle_entries(self):
        import transform

        b = {"resourceType": "Bundle", "entry": [{"resource": {"resourceType": "Patient", "id": "a"}}, {}]}
        self.assertEqual(len(transform.resources_of(b)), 1)
        self.assertEqual(len(transform.resources_of({"resourceType": "Patient", "id": "a"})), 1)
        self.assertEqual(len(transform.resources_of({"now": "x", "bundle": b})), 1)


class Catalog(unittest.TestCase):
    """catalog.profile: what a researcher reads about one mapper run."""

    def _run(self, tmp: Path) -> tuple[Path, Path]:
        p = {"resourceType": "Patient", "id": "fixture-p1"}
        c = {
            "resourceType": "Condition",
            "id": "fixture-c1",
            "subject": {"reference": "Patient/fixture-p1"},
            "code": {"coding": [{"system": "http://snomed.info/sct", "code": "44054006", "display": "Diabetes type 2"}]},
        }
        v = obs("fixture-wt", "vital-signs", "29463-7")
        fhir = tmp / "bundle.json"
        fhir.write_text(json.dumps({"resourceType": "Bundle", "entry": [{"resource": r} for r in (p, c, v)]}))
        pid, cid, vid = (str(cdm.cdm_id(k)) for k in ("Patient/fixture-p1", "Condition/fixture-c1", "Observation/fixture-wt"))
        tables = {
            "person": [{"person_id": pid, "year_of_birth": "1970", "gender_concept_id": "0"}],
            "condition_occurrence": [
                {"condition_occurrence_id": cid, "person_id": pid, "condition_start_date": "2001-02-03"}
            ],
            "measurement": [{"measurement_id": vid, "person_id": "", "measurement_date": "1999-12-31"}],
        }
        out = tmp / "run"
        cdm.write_tables(out, tables)
        (out / "run.json").write_text(
            json.dumps(
                {
                    "package": "hl7.fhir.uv.omop#2.0.0",
                    "adapted": ["keys"],
                    "resources": 3,
                    "maps": {"PersonMapV4": {"sent": 1, "rows": 1, "empty": 0, "errors": 0, "firstErrors": []}},
                    "unmapped": {"MedicationRequest": {"count": 2, "reason": "no map"}},
                }
            )
        )
        return out, fhir

    def test_profile(self):
        import catalog

        with tempfile.TemporaryDirectory() as t:
            run, fhir = self._run(Path(t))
            p = catalog.profile(run, [fhir])
        self.assertEqual(p["persons"], 1)
        self.assertEqual(p["records"], 3)
        self.assertEqual(p["period"], {"start": "1999-12-31", "end": "2001-02-03"})
        self.assertEqual(p["tables"]["measurement"]["rowsWithoutPerson"], 1)
        # gender_concept_id 0 means "no concept": not a filled column
        self.assertEqual(p["tables"]["person"]["columns"], ["person_id", "year_of_birth"])
        self.assertEqual(p["codingSystems"], ["LOINC", "SNOMED CT"])
        self.assertIn({"system": "SNOMED CT", "code": "44054006", "display": "Diabetes type 2", "rows": 1}, p["topCodes"])
        self.assertEqual(p["adapted"], ["keys"])
        self.assertEqual(p["unmapped"], {"MedicationRequest": 2})


class CatalogEntry(unittest.TestCase):
    """catalog.entry and catalog.cypher: the researcher's catalogue entry and its seed."""

    PROFILE = {
        "package": "hl7.fhir.uv.omop#2.0.0",
        "adapted": ["keys", "dates"],
        "resources": 10,
        "persons": 2,
        "records": 5,
        "tables": {
            "person": {"rows": 2, "rowsWithoutPerson": 0, "columns": ["person_id", "year_of_birth"]},
            "measurement": {"rows": 3, "rowsWithoutPerson": 1, "columns": ["measurement_id", "value_as_number"]},
        },
        "period": {"start": "1990-01-01", "end": "2001-12-31"},
        "codingSystems": ["LOINC", "SNOMED CT"],
        "topCodes": [{"system": "SNOMED CT", "code": "44054006", "display": "Diabetes", "rows": 1}],
        "maps": {
            "PersonMapV4": {"sent": 2, "rows": 2, "empty": 0, "errors": 0},
            "ObservationMapV4": {"sent": 4, "rows": 0, "empty": 4, "errors": 0},
        },
        "unmapped": {"MedicationRequest": 3},
    }

    def test_entry_tells_the_researcher_what_is_missing(self):
        import catalog

        e = catalog.entry(self.PROFILE, "synthea-fhir-r4-mvd", {"tables": {"measurement": {"agreement": 0.4}}})
        self.assertEqual(e["datasetId"], "dataset:omop-ig:synthea-fhir-r4-mvd")
        self.assertEqual(e["source"], "dataset:synthea-fhir-r4-mvd")
        self.assertEqual((e["persons"], e["records"]), (2, 5))
        self.assertIn("MedicationRequest (3)", e["description"])
        self.assertIn("ObservationMapV4", e["description"])
        self.assertIn("1 of 3 measurement rows have no person", e["description"])
        self.assertIn("1990 to 2001", e["description"])
        self.assertEqual(e["codingSystems"], ["LOINC", "SNOMED-CT"])
        self.assertEqual(e["codeValues"], ["SNOMED-CT:44054006"])
        self.assertEqual(e["generatedBy"]["maps"], ["PersonMapV4"])
        m = next(q for q in e["quality"] if q["table"] == "measurement")
        self.assertEqual((m["agreementWithHub"], m["rowsWithoutPerson"]), (0.4, 1))
        col = e["tables"][0]["columns"][1]
        self.assertEqual((col["name"], col["datatype"]), ("value_as_number", "decimal"))

    def test_seed_is_idempotent_cypher(self):
        import catalog

        text = catalog.cypher([catalog.entry(self.PROFILE, "synthea-fhir-r4-mvd")])
        self.assertNotIn("CREATE (", text.replace("ON CREATE", ""))
        self.assertEqual(text.count("ON CREATE SET"), text.count("ON MATCH SET"))
        self.assertIn("MERGE (d)-[:PUBLISHED_BY]->(pub)", text)
        self.assertIn("'did:web:alpha-klinik.de:participant'", text)
        self.assertIn("d.provSourceDatasets = ['dataset:synthea-fhir-r4-mvd']", text)

    def test_quotes_are_escaped(self):
        import catalog

        self.assertEqual(catalog._q("the hub's"), "'the hub\\'s'")

    def test_committed_seed_is_generated_from_the_committed_profile(self):
        import catalog

        report = HERE / "report" / "synthea"
        entry = catalog.entry(
            json.loads((report / "profile-adapted.json").read_text(encoding="utf-8")),
            "synthea-fhir-r4-mvd",
            json.loads((report / "compare-adapted.json").read_text(encoding="utf-8")),
        )
        seed = HERE.parent.parent / "neo4j" / "register-omop-ig-catalogue.cypher"
        self.assertEqual(seed.read_text(encoding="utf-8"), catalog.cypher([entry]))
        runner = (HERE.parent.parent / "neo4j" / "seed.sh").read_text(encoding="utf-8")
        for block in (runner.split("SEED_PHASE", 1)[1], runner):
            self.assertLess(block.index("register-omop-ig-catalogue.cypher"), block.index("register-healthdcat-ap-r9.cypher"))


class ExportGraph(unittest.TestCase):
    def test_properties_become_cdm_columns(self):
        import export_graph

        row = export_graph.to_row(
            {
                "measurementId": 12,
                "personId": 3,
                "measurementDate": "2026-03-01T00:00:00Z",
                "measurementSourceValue": "4548-4",
                "unit": "%",
                "name": "HbA1c",
                "valueAsNumber": 6.1,
            }
        )
        self.assertEqual(
            row,
            {
                "measurement_id": "12",
                "person_id": "3",
                "measurement_date": "2026-03-01",
                "measurement_source_value": "4548-4",
                "unit_source_value": "%",
                "value_as_number": "6.1",
            },
        )
        self.assertEqual(export_graph.to_row({"drugExposureStart": "2025-11-03"}), {"drug_exposure_start_date": "2025-11-03"})

    def test_every_label_is_a_known_table(self):
        import export_graph

        for table in export_graph.LABELS.values():
            self.assertIn(table, cdm.TABLES)
        self.assertIn("NOT 'OptedOut' IN labels(o)", export_graph.query("OMOPPerson"))


class NoEmDash(unittest.TestCase):
    def test_house_style(self):
        for path in HERE.rglob("*"):
            if path.is_file() and path.suffix in {".py", ".json", ".md", ".csv"}:
                self.assertIsNone(re.search("\u2014", path.read_text(encoding="utf-8")), path.name)


if __name__ == "__main__":
    unittest.main()
