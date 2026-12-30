# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for scripts/eehrxf (#1144). Standard library only.

    python3 -m unittest discover -s scripts/eehrxf -p "test_*.py" -v
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import build  # noqa: E402
import validate  # noqa: E402


class Coverage(unittest.TestCase):
    def test_profile_coverage(self):
        self.assertEqual(build.coverage(0, 0), "untested")
        self.assertEqual(build.coverage(5, 5), "full")
        self.assertEqual(build.coverage(5, 1), "partial")
        self.assertEqual(build.coverage(5, 0), "none")

    def test_category_status(self):
        self.assertEqual(build.category_status(["full", "full"]), "available")
        self.assertEqual(build.category_status(["full", "untested"]), "partial")
        self.assertEqual(build.category_status(["none", "untested"]), "none")
        self.assertEqual(build.category_status(["untested", "untested"]), "untested")


class Filters(unittest.TestCase):
    def test_laboratory_and_imaging_by_category(self):
        lab = {"category": [{"coding": [{"code": "laboratory"}]}]}
        rad = {"category": [{"coding": [{"code": "RAD"}]}]}
        self.assertTrue(validate.matches_filter(lab, "laboratory"))
        self.assertFalse(validate.matches_filter(rad, "laboratory"))
        self.assertTrue(validate.matches_filter(rad, "imaging"))

    def test_patient_summary_document_needs_the_composition_first(self):
        comp = {"resourceType": "Composition", "type": {"coding": [{"code": "60591-5"}]}}
        doc = {"resourceType": "Bundle", "type": "document", "entry": [{"resource": comp}]}
        collection = {**doc, "type": "collection"}
        self.assertTrue(validate.matches_filter(doc, "patient-summary-document"))
        self.assertFalse(validate.matches_filter(collection, "patient-summary-document"))

    def test_lab_report_bundle_is_never_a_patient_summary(self):
        def doc(code):
            comp = {"resourceType": "Composition", "type": {"coding": [{"code": code}]}}
            return {"resourceType": "Bundle", "type": "document", "entry": [{"resource": comp}]}

        collection = {"resourceType": "Bundle", "type": "collection", "entry": [{"resource": {"resourceType": "Patient"}}]}
        self.assertTrue(validate.matches_filter(doc("11502-2"), "laboratory-report-bundle"))
        # The writer's other report kinds are collections, no EU lab report.
        self.assertFalse(validate.matches_filter(collection, "laboratory-report-bundle"))
        self.assertFalse(validate.matches_filter(doc("60591-5"), "laboratory-report-bundle"))

    def test_full_imaging_report_needs_its_composition(self):
        # DiagnosticReportEuImaging is the report inside a report document; a
        # report sent on its own goes to the minimal-metadata profile.
        rad = {"resourceType": "DiagnosticReport", "category": [{"coding": [{"code": "RAD"}]}]}
        in_document = {**rad, "extension": [{"url": validate.IMAGING_COMPOSITION_EXT, "valueReference": {"reference": "Composition/c1"}}]}
        self.assertTrue(validate.matches_filter(rad, "imaging"))
        self.assertFalse(validate.matches_filter(rad, "imaging-document"))
        self.assertTrue(validate.matches_filter(in_document, "imaging-document"))

    def test_unknown_filter_is_an_error(self):
        with self.assertRaises(ValueError):
            validate.matches_filter({}, "radiology")


class Outcomes(unittest.TestCase):
    def test_parse_keeps_errors_per_file(self):
        out = {
            "resourceType": "Bundle",
            "entry": [
                {
                    "resource": {
                        "resourceType": "OperationOutcome",
                        "extension": [{"url": validate.FILE_EXT, "valueString": "/tmp/in/a__synthea__000.json"}],
                        "issue": [
                            {"severity": "error", "details": {"text": "Patient.name: minimum required = 1"}},
                            {"severity": "warning", "details": {"text": "only a warning"}},
                        ],
                    }
                },
                {
                    "resource": {
                        "resourceType": "OperationOutcome",
                        "extension": [{"url": validate.FILE_EXT, "valueString": "/tmp/in/a__synthea__001.json"}],
                        "issue": [{"severity": "information", "details": {"text": "fine"}}],
                    }
                },
            ],
        }
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump(out, f)
        parsed = validate.parse_outcomes(Path(f.name))
        self.assertEqual(len(parsed["a__synthea__000.json"]), 1)
        self.assertEqual(parsed["a__synthea__001.json"], [])

    def test_ignored_issue_applies_only_to_its_source(self):
        cfg = {"validator": {"ignoredIssues": [{"contains": "conditional reference", "sources": ["synthea"]}]}}
        issue = {"severity": "error", "details": {"text": "x is a conditional reference, and ..."}}
        self.assertTrue(validate.ignored(cfg, "synthea", issue))
        self.assertFalse(validate.ignored(cfg, "klarbefund", issue))


class Config(unittest.TestCase):
    def test_categories_are_the_six_of_article_14(self):
        cfg = validate.load_config()
        self.assertEqual(
            sorted(c["article"] for c in cfg["categories"]),
            [f"Art. 14(1)({x})" for x in "abcdef"],
        )

    def test_each_category_is_one_annex_of_the_implementing_act(self):
        # Draft act Ares(2026)10884928: Annexes IV to IX, in the order of Art. 14(1) (#1205).
        cfg = validate.load_config()
        by_article = {c["article"]: c["annex"] for c in cfg["categories"]}
        self.assertEqual(
            [by_article[f"Art. 14(1)({x})"] for x in "abcdef"],
            [f"Annex {n}" for n in ("IV", "V", "VI", "VII", "VIII", "IX")],
        )
        act = cfg["implementingAct"]
        self.assertEqual(act["fhirVersion"], "R4")
        self.assertIn(act["status"], ("draft", "adopted"))

    # The draft's model names: the six annex models and the data groups of Annex X
    # (Ares(2026)10884928, Annexes IV to X). Annex IX calls its model "DischargeReport",
    # without the EHDS prefix the others carry; the register keeps the draft's spelling.
    ANNEX_MODELS = {
        "Annex IV": ["EHDSPatientSummary"],
        "Annex V": ["EHDSMedicationPrescription"],
        "Annex VI": ["EHDSMedicationDispense"],
        "Annex VII": ["EHDSImagingReport", "EHDSImagingStudy"],
        "Annex VIII": ["EHDSMedicalTestReport"],
        "Annex IX": ["DischargeReport"],
    }
    ANNEX_X = {
        "EHDSAddress", "EHDSAdministeredDosage", "EHDSAdvanceDirective", "EHDSAlert",
        "EHDSAllergyIntolerance", "EHDSAttachment", "EHDSBodyStructure", "EHDSCarePlan",
        "EHDSCondition", "EHDSCurrentPregnancyStatus", "EHDSDevice", "EHDSDeviceUse",
        "EHDSDosage", "EHDSEncounter", "EHDSEndpoint", "EHDSHealthProfessional",
        "EHDSHumanName", "EHDSImmunisation", "EHDSLaboratoryObservation", "EHDSLocation",
        "EHDSMedicationAdministration", "EHDSMedication", "EHDSMedicationUse",
        "EHDSObservation", "EHDSOrganisation", "EHDSPatient", "EHDSPregnancyHistory",
        "EHDSProcedure", "EHDSRelatedPerson", "EHDSServiceRequest", "EHDSSpecimen",
        "EHDSTelecom", "EHDSTravelHistory",
    }

    def test_each_category_names_the_annex_title_and_models_of_the_draft(self):
        cfg = validate.load_config()
        for c in cfg["categories"]:
            self.assertEqual(c["annexModels"], self.ANNEX_MODELS[c["annex"]], c["categoryId"])
            self.assertTrue(c["annexTitle"][0].isupper() and not c["annexTitle"].isupper(), c["annexTitle"])

    def test_every_profile_names_the_draft_model_it_implements(self):
        cfg = validate.load_config()
        self.assertEqual(len(self.ANNEX_X), 33)
        cats = {c["categoryId"]: c for c in cfg["categories"]}
        for p in cfg["profiles"]:
            own = {m for cid in p["categories"] for m in cats[cid]["annexModels"]}
            self.assertIn(p["ehdsModel"], own | self.ANNEX_X, p["profileId"])

    def test_mock_carries_the_act_and_the_annexes(self):
        cfg = validate.load_config()
        m = build.mock(build.model(cfg, json.loads(build.REPORT.read_text(encoding="utf-8"))), None)
        self.assertEqual(m["implementingAct"]["reference"], cfg["implementingAct"]["reference"])
        self.assertNotIn("$comment", m["implementingAct"])
        self.assertTrue(all(c["annex"].startswith("Annex ") for c in m["categories"]))
        self.assertTrue(all(c["annexModels"] for c in m["categories"]))
        self.assertTrue(all(p["ehdsModel"] for c in m["categories"] for p in c["profiles"]))

    def test_every_profile_names_a_known_ig_and_category(self):
        cfg = validate.load_config()
        ids = {c["categoryId"] for c in cfg["categories"]}
        for p in cfg["profiles"]:
            self.assertIn(p["ig"], cfg["igs"], p["profileId"])
            self.assertTrue(set(p["categories"]) <= ids, p["profileId"])
            pkg = cfg["igs"][p["ig"]]["package"].removeprefix("hl7.fhir.eu.")
            self.assertTrue(p["canonical"].startswith(f"http://hl7.eu/fhir/{pkg}/StructureDefinition/"), p["canonical"])

    def test_layer6_maps_guidelines_to_these_categories(self):
        # load_layer6.py MATCHes EEHRxFCategory by id: an id the seed does not
        # create links nothing, silently.
        sys.path.insert(0, str(validate.ROOT / "scripts" / "leitlinien"))
        import category_mapper

        ids = {c["categoryId"] for c in validate.load_config()["categories"]}
        self.assertEqual(set(category_mapper.EEHRXF_CATEGORY_IDS), ids)
        self.assertEqual(set(category_mapper.KEYWORDS), ids)

    def test_matchbox_loads_every_pinned_ig(self):
        # The proxy's $validate (#1174) must validate against the guides CI does.
        cfg = validate.load_config()
        text = build.matchbox_config(cfg)
        for key, ig in cfg["igs"].items():
            self.assertIn(f"      {key}:\n        name: {ig['package']}\n        version: \"{ig['version']}\"\n", text)
        self.assertIn("      txServer: n/a\n", text)
        self.assertIn("      httpReadOnly: true\n", text)

    def test_the_matchbox_image_bakes_exactly_the_pinned_igs(self):
        # ADR-097: the image (services/matchbox) is built from the file build.py
        # writes, and its bake step checks the IGs it reads from that file.
        # Both must name FHIR R4 core and every IG of profiles.json, no more.
        import subprocess

        cfg = validate.load_config()
        image_dir = build.ROOT / "services" / "matchbox"
        self.assertEqual(build.MATCHBOX, image_dir / "application.yaml")
        self.assertIn("COPY --chown=1000:1000 application.yaml /config/application.yaml",
                      (image_dir / "Dockerfile").read_text(encoding="utf-8"))
        listed = subprocess.run(
            ["bash", str(image_dir / "bake.sh"), "--list"],
            env={"MATCHBOX_CONFIG": str(build.MATCHBOX), "PATH": "/usr/bin:/bin"},
            capture_output=True, text=True, check=True,
        ).stdout.split()
        want = [f"hl7.fhir.r4.core#{cfg['validator']['fhirVersion']}"] + [
            f"{cfg['igs'][k]['package']}#{cfg['igs'][k]['version']}" for k in sorted(cfg["igs"])
        ]
        self.assertEqual(listed, want)

    def test_report_covers_every_configured_profile(self):
        cfg = validate.load_config()
        report = json.loads(validate.REPORT.read_text(encoding="utf-8"))
        self.assertEqual(set(report["profiles"]), {p["profileId"] for p in cfg["profiles"]})
        self.assertEqual(
            set(report["national"]["profiles"]), {p["profileId"] for p in validate.national(cfg)["profiles"]}
        )

    def test_raw_synthea_is_never_checked_against_a_german_profile(self):
        # Synthea writes US records: a KVNR, a PZN or an ATC code it cannot
        # carry would only measure Synthea, never the hub.
        cfg = validate.load_config()
        for p in validate.national(cfg)["profiles"]:
            self.assertIn("synthea", p["excludeSources"], p["profileId"])
        sources = {"synthea": {"resources": [("s#0", {"resourceType": "MedicationRequest"})]},
                   "facade": {"resources": [("f#0", {"resourceType": "MedicationRequest"})]}}
        profile = next(p for p in validate.national(cfg)["profiles"] if p["profileId"] == "epa-medication-request-de")
        self.assertEqual([sid for sid, _o, _r in validate.candidates(profile, sources)], ["facade"])

    def test_every_national_profile_names_a_known_national_ig(self):
        cfg = validate.load_config()
        nat = validate.national(cfg)
        eehrxf_ids = {p["profileId"] for p in cfg["profiles"]}
        for ig in nat["igs"].values():
            self.assertIn(ig["status"], ("published", "ballot", "draft"), ig["package"])
            self.assertTrue(ig["checkedOn"] and ig["checkedAt"].startswith("https://"), ig["package"])
        for p in nat["profiles"]:
            self.assertIn(p["ig"], nat["igs"], p["profileId"])
            self.assertNotIn(p["profileId"], eehrxf_ids)
            self.assertNotIn("categories", p, "a German profile is not an EEHRxF category member")


class LabBundleFilter(unittest.TestCase):
    def test_a_bundle_counts_as_lab_only_with_a_lab_report_in_it(self):
        lab = {
            "resourceType": "DiagnosticReport",
            "category": [{"coding": [{"code": "LAB"}]}],
            "code": {"coding": [{"code": "11502-2"}]},
        }
        ecg = {"resourceType": "DiagnosticReport", "category": [{"coding": [{"code": "EC"}]}]}
        self.assertTrue(
            validate.matches_filter({"resourceType": "Bundle", "entry": [{"resource": lab}]}, "laboratory-bundle")
        )
        self.assertFalse(
            validate.matches_filter({"resourceType": "Bundle", "entry": [{"resource": ecg}]}, "laboratory-bundle")
        )


class LabReportFilter(unittest.TestCase):
    def test_a_lab_report_needs_category_lab_and_loinc_11502_2(self):
        def dr(cat, code):
            return {"category": [{"coding": [{"code": cat}]}], "code": {"coding": [{"code": code}]}}

        self.assertTrue(validate.matches_filter(dr("LAB", "11502-2"), "laboratory-report"))
        # A CGM summary sits in v2-0074 LAB but is no laboratory report.
        self.assertFalse(validate.matches_filter(dr("LAB", "107930-0"), "laboratory-report"))
        self.assertFalse(validate.matches_filter(dr("EC", "11502-2"), "laboratory-report"))


class ReferenceExamples(unittest.TestCase):
    def test_a_reference_example_is_reported_but_never_counted(self):
        cfg = {"validator": {}}
        profile = {"profileId": "practitioner-eu-core", "ig": "base", "canonical": "c"}
        igs = {"base": {"package": "hl7.fhir.eu.base", "version": "2.0.1", "status": "STU 2"}}
        sources = {"reference": {}, "facade": {}}
        index = {"a.json": ("practitioner-eu-core", "reference", "x"), "b.json": ("practitioner-eu-core", "facade", "y")}
        outcomes = {"a.json": [], "b.json": [{"severity": "error", "details": {"text": "boom"}}]}
        r = validate.profile_results(cfg, igs, [profile], sources, index, outcomes)["practitioner-eu-core"]
        self.assertEqual((r["tested"], r["passed"], r["failed"]), (1, 0, 1))
        self.assertEqual(r["bySource"]["reference"], {"tested": 1, "passed": 1})

    def test_the_committed_examples_are_current(self):
        import subprocess

        rc = subprocess.run(
            [sys.executable, str(Path(validate.HERE) / "reference_examples.py"), "--check"], capture_output=True
        ).returncode
        self.assertEqual(rc, 0, "run python3 scripts/eehrxf/reference_examples.py")


class OpenEhrSource(unittest.TestCase):
    """#1386 A5: openFHIR's FHIR for the openEHR compositions is a source of its own."""

    def test_every_composition_has_its_bundle_and_entries(self):
        source = validate.collect_sources()["openehr"]
        paths = sorted((validate.ROOT / validate.OPENEHR_DIR).glob("*.json"))
        self.assertEqual(len(paths), 10, "run python3 scripts/openehr/roundtrip.py against the overlay")
        self.assertEqual(source["files"], [str(p.relative_to(validate.ROOT)) for p in paths])
        bundles = [json.loads(p.read_text(encoding="utf-8")) for p in paths]
        self.assertEqual(len(source["resources"]), sum(1 + len(b["entry"]) for b in bundles))

    def test_one_sample_per_hub_document(self):
        documents = {p.name for p in (validate.ROOT / validate.DOCUMENTS_DIR).glob("*.json") if p.name != "graph-rows.json"}
        samples = {p.name for p in (validate.ROOT / validate.OPENEHR_DIR).glob("*.json")}
        # openEHR gets the reference discharge report (ADR-136), not the hub's
        # own sample of one, which is of a stay no persona had (ADR-137).
        own = {"P1-discharge-report.json", "P1-discharge-report-own-copy.json"}
        self.assertLessEqual(own, documents)
        self.assertEqual(samples, (documents - own) | {"hospital-discharge-report.json"})

    def test_every_source_is_described_for_the_page(self):
        described = set(validate.load_config()["sources"]) - {"$comment"}
        self.assertEqual(described, set(validate.collect_sources()))


class FacadeSource(unittest.TestCase):
    """#1144: what the neo4j-proxy FHIR facade serves is a source of its own."""

    def test_each_entry_of_the_facade_sample_is_a_resource_to_validate(self):
        facade = validate.collect_sources()["facade"]
        self.assertEqual(facade["files"], [validate.FACADE_SAMPLE])
        sample = json.loads((validate.ROOT / validate.FACADE_SAMPLE).read_text(encoding="utf-8"))
        self.assertEqual(len(facade["resources"]), len(sample["entry"]))
        origin, resource = facade["resources"][0]
        self.assertEqual(origin, "facade-sample.json#entry[0]")
        self.assertEqual(resource, sample["entry"][0]["resource"])

    def test_a_missing_sample_is_an_empty_source(self):
        empty = validate.collect_entries("scripts/eehrxf/samples/no-such-sample.json", "none")
        self.assertEqual(empty["files"], [])
        self.assertEqual(empty["resources"], [])


class ReportOnly(unittest.TestCase):
    """#1172: draft and ballot guides report, every other guide gates."""

    def test_status_decides(self):
        for status in ("draft", "Draft", "ballot", "Ballot", " BALLOT "):
            self.assertTrue(validate.report_only({"status": status}), status)
        for status in ("published", "STU 1", "STU 2", ""):
            self.assertFalse(validate.report_only({"status": status}), status)

    def _results(self, status: str, outcome: list[dict]) -> dict:
        igs = {"g": {"package": "x.y", "version": "1.0.0", "status": status}}
        profiles = [{"profileId": "p", "ig": "g", "canonical": "http://x/p"}]
        index = {"p__klarbefund__000.json": ("p", "klarbefund", "a.json")}
        outcomes = {"p__klarbefund__000.json": outcome}
        return validate.profile_results({"validator": {}}, igs, profiles, {"klarbefund": {}}, index, outcomes)

    def test_a_draft_failure_is_reported_and_does_not_gate(self):
        err = [{"severity": "error", "details": {"text": "Observation.performer: minimum required = 1"}}]
        result = self._results("draft", err)["p"]
        self.assertEqual((result["tested"], result["failed"], result["gate"]), (1, 1, False))
        self.assertEqual(result["topIssues"][0]["resources"], 1)
        report = {"profiles": {}, "national": {"profiles": {"p": result}}}
        self.assertEqual(validate.gate_failures(report, None), [])

    def test_the_same_failure_gates_once_published(self):
        err = [{"severity": "error", "details": {"text": "Observation.performer: minimum required = 1"}}]
        report = {"profiles": {}, "national": {"profiles": {"p": self._results("published", err)["p"]}}}
        self.assertEqual(len(validate.gate_failures(report, None)), 1)
        # A baseline that had the profile as report-only allows nothing.
        draft = {"profiles": {}, "national": {"profiles": {"p": self._results("draft", err)["p"]}}}
        self.assertEqual(len(validate.gate_failures(report, draft)), 1)
        # A baseline that records the failure as gating accepts it: known failures do not fail a run.
        self.assertEqual(validate.gate_failures(report, report), [])

    def test_a_new_failure_of_a_gating_profile_fails_the_run(self):
        before = {"profiles": {"p": {"ig": "x#1", "gate": True, "tested": 3, "failed": 1}}}
        after = {"profiles": {"p": {"ig": "x#1", "gate": True, "tested": 3, "failed": 2}}}
        self.assertEqual(validate.gate_failures(before, before), [])
        self.assertEqual(len(validate.gate_failures(after, before)), 1)
        # A baseline written before #1172 has no gate field: its entries gate.
        legacy = {"profiles": {"p": {"ig": "x#1", "tested": 3, "failed": 2}}}
        self.assertEqual(validate.gate_failures(after, legacy), [])

    def test_committed_report_passes_its_own_gate(self):
        report = json.loads(validate.REPORT.read_text(encoding="utf-8"))
        self.assertEqual(validate.gate_failures(report, report), [])


class NationalStaysOffTheEehrxfPage(unittest.TestCase):
    def test_build_writes_no_german_package_or_profile(self):
        cfg = validate.load_config()
        report = json.loads(build.REPORT.read_text(encoding="utf-8"))
        m = build.model(cfg, report)
        text = build.cypher(m) + json.dumps(build.mock(m, None))
        nat = validate.national(cfg)
        for ig in nat["igs"].values():
            self.assertNotIn(ig["package"], text)
        for p in nat["profiles"]:
            self.assertNotIn(p["profileId"], text)
            self.assertNotIn(p["canonical"], text)



class NationalOutputs(unittest.TestCase):
    """The German guides marked onPage (the MII Kerndatensatz) get a seed and a mock of their own."""

    def setUp(self):
        self.cfg = validate.load_config()
        self.report = json.loads(build.REPORT.read_text(encoding="utf-8"))
        self.n = build.national_model(self.cfg, self.report)
        self.conforms = build.facade_conforms(self.report, self.n)

    def test_every_on_page_profile_and_no_other_is_in_the_national_outputs(self):
        text = build.national_cypher(self.n, self.conforms) + json.dumps(build.national_mock(self.n))
        nat = validate.national(self.cfg)
        for p in nat["profiles"]:
            if nat["igs"][p["ig"]].get("onPage"):
                self.assertIn(p["profileId"], text)
                self.assertIn(p["canonical"], text)
            else:
                self.assertNotIn(p["profileId"], text)

    def test_the_facade_distribution_conforms_to_what_every_facade_resource_passed(self):
        # #1261: the facade's meta.profile rule, from the report's facade source.
        results = self.report["national"]["profiles"]
        on_page = {p["profileId"] for g in self.n["guides"] for p in g["profiles"]}
        expected = sorted(
            pid
            for pid, r in results.items()
            if pid in on_page
            and r["bySource"].get("facade", {}).get("tested", 0) > 0
            and r["bySource"]["facade"]["passed"] == r["bySource"]["facade"]["tested"]
        )
        self.assertEqual(sorted(self.conforms), expected)
        self.assertIn("kds-encounter-de", self.conforms)
        self.assertNotIn("kds-condition-de", self.conforms)  # the SPARSE row fails
        cypher = build.national_cypher(self.n, self.conforms)
        self.assertIn("MERGE (dist)-[:CONFORMS_TO]->(p);", cypher)
        self.assertIn("'dist:synthea-fhir-dcore-http'", cypher)

    def test_the_national_outputs_name_no_real_organisation_of_the_flag_policy(self):
        # .claude/rules/code-style.md: gematik only behind NEXT_PUBLIC_DEMO_TK.
        text = build.national_cypher(self.n, self.conforms) + json.dumps(build.national_mock(self.n))
        self.assertNotIn("gematik", text.lower())

    def test_every_counterpart_is_an_eehrxf_profile_of_the_same_resource(self):
        eehrxf = {p["profileId"]: p for p in self.cfg["profiles"]}
        for p in validate.national(self.cfg)["profiles"]:
            cp = p.get("eehrxfCounterpart")
            if cp is None:
                continue
            self.assertIn(cp, eehrxf, p["profileId"])
            self.assertEqual(eehrxf[cp]["baseResource"], p["baseResource"], p["profileId"])

    def test_every_national_guide_names_its_publisher(self):
        for key, ig in validate.national(self.cfg)["igs"].items():
            self.assertTrue(ig.get("publisher"), key)

    def test_the_mii_kerndatensatz_is_validated(self):
        packages = {g["igPackage"].split("#")[0] for g in self.n["guides"]}
        for module in ("base", "laborbefund", "medikation"):
            self.assertIn(f"de.medizininformatikinitiative.kerndatensatz.{module}", packages)

    def test_mock_sums_match_the_profiles(self):
        mock = build.national_mock(self.n)
        profiles = [p for g in mock["guides"] for p in g["profiles"]]
        self.assertEqual(mock["summary"]["profiles"], len(profiles))
        self.assertEqual(mock["summary"]["resourcesTested"], sum(p["tested"] for p in profiles))
        for p in profiles:
            self.assertEqual(p["passed"] + p["failed"], p["tested"])
            self.assertEqual(p["coverage"], build.coverage(p["tested"], p["passed"]))

    def test_an_unknown_counterpart_stops_the_build(self):
        cfg = json.loads(json.dumps(self.cfg))
        nat = cfg["national"]
        on_page = next(p for p in nat["profiles"] if nat["igs"][p["ig"]].get("onPage"))
        on_page["eehrxfCounterpart"] = "no-such-profile"
        with self.assertRaises(SystemExit):
            build.national_model(cfg, self.report)


if __name__ == "__main__":
    unittest.main()
