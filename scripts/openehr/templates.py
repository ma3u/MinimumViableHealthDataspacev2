# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""The openEHR templates in L2 and their term bindings in L5 (#1386 A4).

Reads the operational templates in services/openehr/templates/ and the
FHIRconnect context mappings in services/openehr/fhirconnect/ and writes
neo4j/register-openehr-templates.cypher:

- (:OpenEhrTemplate {templateId, version, ...}) per template, L2.
- (:OpenEhrTemplate)-[:MAPS_TO {mappingFile, mappingVersion, ...}]->(:EEHRxFProfile)
  for the EEHRxF profile its mapping is meant to serve. The mapping's own
  target profile (IPS, MII) is on the relationship. `validated` is false:
  #1386 A5 ran the EEHRxF validation on openFHIR's output (source `openehr`
  in scripts/eehrxf/validation-report.json) and no resource passes.
- (:OpenEhrTemplate)-[:BINDS]->(:CodeMapping) per term binding in the
  template's archetypes: an archetype's local code (at-code) bound to a SNOMED
  CT or LOINC code, as a versioned mapping (ADR-103) with TO_CODE to the
  concept where the graph holds it. sourceSystem is `openehr-local` (openEHR's
  terminology id `local`) and sourceVersion the archetype, whose at-codes they
  are; never `openEHR`, which on an L3 node names where a record came from.

    python3 scripts/openehr/templates.py           # write the Cypher
    python3 scripts/openehr/templates.py --check   # exit 1 if it is stale

Standard library only. Run the Cypher after init-schema.cypher and
register-eehrxf-profiles.cypher. Idempotent.
"""

from __future__ import annotations

import argparse
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TEMPLATES = ROOT / "services" / "openehr" / "templates"
FHIRCONNECT = ROOT / "services" / "openehr" / "fhirconnect"
OUT = ROOT / "neo4j" / "register-openehr-templates.cypher"

NS = {"o": "http://schemas.openehr.org/v1"}
XSI_TYPE = "{http://www.w3.org/2001/XMLSchema-instance}type"

# Where the files came from (services/openehr/templates/README.md).
SOURCE = "https://github.com/openfhir/openfhir/tree/3.0.8/core/src/test/resources"
# The one template the hub builds itself (ADR-136).
SOURCES = {
    "Hospital Discharge Report": "https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/scripts/openehr/discharge_template.py"
}

# The EEHRxF profile a mapping's output is meant to serve, by the profile the
# mapping itself declares. Only the discharge report's targets the HL7 Europe
# profile itself.
EEHRXF_TARGET = {
    "http://hl7.org/fhir/uv/ips/StructureDefinition/Composition-uv-ips": (
        "composition-eps-eu",
        "The EU patient summary profiles IPS; the mapping writes the IPS Composition.",
    ),
    "https://www.medizininformatik-initiative.de/fhir/core/modul-labor/StructureDefinition/DiagnosticReportLab": (
        "diagnostic-report-lab-eu",
        "The mapping writes the MII lab report (KDS), not the HL7 Europe one; A2 finding 4.",
    ),
    "http://hl7.eu/fhir/hdr/StructureDefinition/composition-eu-hdr": (
        "composition-hdr-eu",
        "The hub's own mapping (ADR-136); openEHR holds no demographics, so the patient is missing.",
    ),
}

# Term binding terminologies, as the graph names them.
TERMINOLOGY = {
    "SNOMED-CT": ("http://snomed.info/sct", "SnomedConcept", "conceptId", "snomed"),
    "LOINC": ("http://loinc.org", "LoincCode", "loincNumber", "loinc"),
}


# ── reading ───────────────────────────────────────────────────────────────


def bound_code(value: str) -> str:
    """`[SNOMED-CT::288526004]` or `288526004` -> `288526004`."""
    match = re.fullmatch(r"\[?(?:[^:\]]+::)?([^\]]+?)\]?", value.strip())
    return match.group(1) if match else value.strip()


def _text(node, path: str) -> str:
    found = node.find(path, NS)
    return (found.text or "").strip() if found is not None else ""


def read_template(path: Path) -> dict:
    """An operational template: its id, version, archetypes and term bindings."""
    root = ET.parse(path).getroot()
    details = {
        d.get("id"): (d.text or "").strip()
        for d in root.findall("o:description/o:other_details", NS)
    }
    language = details.get("original_language", "").split("::")[-1] or _text(root, "o:language/o:code_string")
    archetypes = []
    bindings = []
    for node in root.iter():
        if not node.get(XSI_TYPE, "").endswith("C_ARCHETYPE_ROOT"):
            continue
        archetype = _text(node, "o:archetype_id/o:value")
        if not archetype:
            continue
        archetypes.append(archetype)
        terms = {}
        for definition in node.findall("o:term_definitions", NS):
            texts = [i.text or "" for i in definition.findall("o:items", NS) if i.get("id") == "text"]
            if texts:
                terms[definition.get("code")] = texts[0].strip()
        for binding in node.findall("o:term_bindings", NS):
            terminology = binding.get("terminology", "")
            for item in binding.findall("o:items", NS):
                code = bound_code(_text(item, "o:value/o:code_string"))
                if not code:
                    continue
                bindings.append(
                    {
                        "archetype": archetype,
                        "atCode": item.get("code"),
                        "display": terms.get(item.get("code"), ""),
                        "terminology": terminology,
                        "code": code,
                    }
                )
    publisher = details.get("original_publisher") or details.get("custodian_organisation") or ""
    return {
        "templateId": _text(root, "o:template_id/o:value"),
        "uid": _text(root, "o:uid/o:value"),
        "version": details.get("sem_ver", ""),
        "language": language,
        "publisher": publisher,
        "licence": details.get("licence", ""),
        "file": path.name,
        "archetypes": sorted(set(archetypes)),
        "bindings": sorted(
            {tuple(sorted(b.items())): b for b in bindings}.values(),
            key=lambda b: (b["archetype"], b["atCode"], b["terminology"], b["code"]),
        ),
    }


def _scalar(text: str, key: str) -> str:
    match = re.search(rf"^\s*{key}:\s*\"?([^\"\n]+?)\"?\s*$", text, re.MULTILINE)
    return match.group(1).strip() if match else ""


def read_context(path: Path) -> dict:
    """A FHIRconnect context mapping: the template and the profile it maps to.

    Read with a regex, not PyYAML: the keys are plain scalars, and the PR
    Gate runs this without third-party packages.
    """
    text = path.read_text(encoding="utf-8")
    profile = text.split("profile:", 1)[1] if "profile:" in text else ""
    template = text.split("template:", 1)[1] if "template:" in text else ""
    return {
        "mappingFile": str(path.relative_to(ROOT)),
        "mappingName": _scalar(text, "name"),
        "mappingVersion": _scalar(text, "version"),
        "profileUrl": _scalar(profile, "url"),
        "profileVersion": _scalar(profile, "version"),
        "templateId": _scalar(template, "id"),
    }


def contexts() -> list[dict]:
    found = [read_context(p) for p in sorted(FHIRCONNECT.rglob("*")) if p.is_file() and ".context." in p.name]
    return [c for c in found if c["templateId"]]


def templates() -> list[dict]:
    return sorted((read_template(p) for p in TEMPLATES.glob("*.opt")), key=lambda t: t["templateId"])


# ── writing ───────────────────────────────────────────────────────────────


def q(value) -> str:
    """A Cypher literal."""
    if value is None or value == "":
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, list):
        return "[" + ", ".join(q(v) for v in value) + "]"
    return "'" + str(value).replace("\\", "\\\\").replace("'", "\\'") + "'"


def mapping_id(template: dict, binding: dict) -> str:
    prefix = TERMINOLOGY.get(binding["terminology"], ("", "", "", binding["terminology"].lower()))[3]
    return (
        f"openehr:{binding['archetype']}::{binding['atCode']}->{prefix}:{binding['code']}"
        f"@{template['templateId']} {template['version']}"
    )


def cypher(found_templates: list[dict], found_contexts: list[dict]) -> str:
    ids = [t["templateId"] for t in found_templates]
    lines = [
        "// Copyright (c) 2026 Sopra Steria SE and others",
        "//",
        "// This program and the accompanying materials are made available under the",
        "// terms of the Apache License, Version 2.0 which is available at",
        "// https://www.apache.org/licenses/LICENSE-2.0.",
        "//",
        "// SPDX-License-Identifier: Apache-2.0",
        "",
        "// ============================================================",
        "// openEHR templates (L2) and their term bindings (L5), #1386 A4, ADR-116",
        "// ============================================================",
        "// GENERATED by scripts/openehr/templates.py from services/openehr/templates/*.opt",
        "// and services/openehr/fhirconnect/**/*.context.*. Do not edit by hand.",
        "//",
        "// MAPS_TO names the EEHRxF profile a template's mapping is meant to serve;",
        "// mappingProfileUrl is the profile the mapping actually writes, and",
        "// validated is false: #1386 A5 found that none of openFHIR's output passes",
        "// its EEHRxF profile (scripts/eehrxf/validation-report.json, source openehr).",
        "//",
        "// Run after: init-schema.cypher, register-eehrxf-profiles.cypher. Idempotent.",
        "// ============================================================",
        "",
        "// Templates the folder no longer holds, and their bindings",
        f"MATCH (t:OpenEhrTemplate) WHERE NOT t.templateId IN {q(ids)}",
        "OPTIONAL MATCH (t)-[:BINDS]->(cm:CodeMapping)",
        "DETACH DELETE t, cm;",
        "",
        "// Bindings of an earlier version of a template (mappingId ends with it)",
        "MATCH (:OpenEhrTemplate)-[:BINDS]->(cm:CodeMapping)",
        f"WHERE none(current IN {q(['@' + t['templateId'] + ' ' + (t['version'] or '') for t in found_templates])}"
        " WHERE cm.mappingId ENDS WITH current)",
        "DETACH DELETE cm;",
        "",
    ]
    for t in found_templates:
        lines += [
            f"MERGE (t:OpenEhrTemplate {{templateId: {q(t['templateId'])}}})",
            f"SET t.version = {q(t['version'])},",
            f"    t.uid = {q(t['uid'])},",
            f"    t.language = {q(t['language'])},",
            f"    t.publisher = {q(t['publisher'])},",
            f"    t.licence = {q(t['licence'])},",
            f"    t.file = {q('services/openehr/templates/' + t['file'])},",
            f"    t.sourceUrl = {q(SOURCES.get(t['templateId'], SOURCE))},",
            f"    t.archetypeIds = {q(t['archetypes'])};",
            "",
        ]
        for c in found_contexts:
            if c["templateId"] != t["templateId"] or c["profileUrl"] not in EEHRXF_TARGET:
                continue
            profile_id, note = EEHRXF_TARGET[c["profileUrl"]]
            lines += [
                f"MATCH (t:OpenEhrTemplate {{templateId: {q(t['templateId'])}}})",
                f"MATCH (p:EEHRxFProfile {{profileId: {q(profile_id)}}})",
                "MERGE (t)-[m:MAPS_TO]->(p)",
                f"SET m.mappingFile = {q(c['mappingFile'])},",
                f"    m.mappingName = {q(c['mappingName'])},",
                f"    m.mappingVersion = {q(c['mappingVersion'])},",
                f"    m.mappingProfileUrl = {q(c['profileUrl'])},",
                f"    m.mappingProfileVersion = {q(c['profileVersion'])},",
                "    m.engine = 'openFHIR 3.0.8',",
                "    m.validated = false,",
                f"    m.note = {q(note)};",
                "",
            ]
        known = [b for b in t["bindings"] if b["terminology"] in TERMINOLOGY]
        if not known:
            continue
        for terminology in sorted({b["terminology"] for b in known}):
            system, label, key, _ = TERMINOLOGY[terminology]
            rows = [b for b in known if b["terminology"] == terminology]
            lines.append("UNWIND [")
            lines.append(
                ",\n".join(
                    "  {"
                    + ", ".join(
                        [
                            f"mappingId: {q(mapping_id(t, b))}",
                            f"archetype: {q(b['archetype'])}",
                            f"source: {q(b['atCode'])}",
                            f"sourceDisplay: {q(b['display'])}",
                            f"target: {q(b['code'])}",
                        ]
                    )
                    + "}"
                    for b in rows
                )
            )
            lines += [
                "] AS m",
                f"MATCH (t:OpenEhrTemplate {{templateId: {q(t['templateId'])}}})",
                "MERGE (cm:CodeMapping {mappingId: m.mappingId})",
                "SET cm.sourceSystem = 'openehr-local', cm.sourceVersion = m.archetype,",
                "    cm.sourceCode = m.source, cm.sourceDisplay = m.sourceDisplay,",
                f"    cm.targetSystem = {q(system)}, cm.targetVersion = null,",
                "    cm.targetCode = m.target, cm.targetDisplay = null,",
                "    cm.equivalence = 'equivalent',",
                f"    cm.mappedBy = 'term binding in ' + m.archetype + ', template ' + {q(t['templateId'] + ' ' + t['version'])},",
                "    cm.validatedBy = null, cm.validatedOn = null, cm.reviewStatus = 'unreviewed'",
                "MERGE (t)-[:BINDS]->(cm)",
                "WITH cm, m",
                f"OPTIONAL MATCH (c:{label} {{{key}: m.target}})",
                "FOREACH (_ IN CASE WHEN c IS NULL THEN [] ELSE [1] END | MERGE (cm)-[:TO_CODE]->(c));",
                "",
            ]
    return "\n".join(lines).rstrip() + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="exit 1 if the Cypher is stale")
    args = parser.parse_args()
    text = cypher(templates(), contexts())
    if args.check:
        if not OUT.exists() or OUT.read_text(encoding="utf-8") != text:
            print(f"{OUT.relative_to(ROOT)} is stale: run python3 scripts/openehr/templates.py", file=sys.stderr)
            return 1
        print(f"{OUT.relative_to(ROOT)} is current")
        return 0
    OUT.write_text(text, encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
