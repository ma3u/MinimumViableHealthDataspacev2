# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""The openEHR template for a hospital discharge report (#1386, ADR-136).

There is none to take: the CKM lists none, freshEHR's EHDS set covers the
patient summary and medication, neither openFHIR nor the FHIRconnect library
maps one, and Slovenia's eKarton template states no licence. This builds it from published archetypes only and invents no
clinical model:

    COMPOSITION.transfer_summary.v1        the report
      ADMIN_ENTRY.episode_institution.v0   the hospital stay
      SECTION "Hospital discharge diagnoses"
        EVALUATION.problem_diagnosis.v1    from the EPS template
      SECTION "Significant procedures"
        ACTION.procedure.v1                from the EPS template
      SECTION "Discharge medication"
        INSTRUCTION.medication_order.v3    one order per medicine
      SECTION "Allergies and intolerances"
        EVALUATION.adverse_reaction_risk.v2, absence.v2, exclusion_global.v1
                                           from the EPS template
      SECTION "Hospital course"
        EVALUATION.clinical_synopsis.v1

The diagnosis, the procedure and the allergies are taken from the EPS Patient
Summary template as they stand, so the mappings written for that template serve
both. The other four archetypes come from the openEHR CKM (CC-BY-SA 4.0), pinned by
sha256; ADL 1.4 is read only as far as these need it.

    python3 scripts/openehr/discharge_template.py          # writes the .opt
    python3 scripts/openehr/discharge_template.py --check  # fails if it differs

Downloads go to ~/.cache/mvhd/ckm (MVHD_CACHE overrides it).
"""

from __future__ import annotations

import hashlib
import os
import re
import sys
import urllib.request
from pathlib import Path
from xml.dom import minidom
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[2]
TEMPLATES = ROOT / "services" / "openehr" / "templates"
EPS = TEMPLATES / "EPS Patient Summary.opt"
OUT = TEMPLATES / "Hospital Discharge Report.opt"
TEMPLATE_ID = "Hospital Discharge Report"
VERSION = "0.2.0-alpha"
UID = "0c0f1d3e-6a53-4d53-9d0e-1386a2000003"

CKM = "https://ckm.openehr.org/ckm/rest/v1/archetypes/{cid}/adl"
ARCHETYPES = {
    "openEHR-EHR-COMPOSITION.transfer_summary.v1": (
        "1013.1.1970",
        "9aac77a9253cc86efb75ea775e56308f9af5cbad02a153b8ce8cc0d885abab53",
    ),
    "openEHR-EHR-ADMIN_ENTRY.episode_institution.v0": (
        "1013.1.4447",
        "e9b0c870f6240b9db07e563c6ea8d0b5dc89e8df687de8a06ab75824f1720ae3",
    ),
    "openEHR-EHR-EVALUATION.clinical_synopsis.v1": (
        "1013.1.409",
        "fce990db1f04616a2f8a99615b6f5571ab645bef79e215a809c2242117725cff",
    ),
    "openEHR-EHR-INSTRUCTION.medication_order.v3": (
        "1013.1.5946",
        "b45212e84a80d41cfbacf5b58479561e2c0f373e34e4b9bbc1ca31516fa5f352",
    ),
}

# The stay's elements the report uses: node, value type, at most how many.
# The archetype's other elements (ward, room, insurance, ...) are left out of
# the template, as a template may; the European encounter does not ask for them.
STAY = [
    ("at0014", "DV_IDENTIFIER"),  # Admission ID
    ("at0004", "DV_DATE_TIME"),  # Admission date
    ("at0008", "DV_CODED_TEXT"),  # Reason for admission
    ("at0007", "DV_CODED_TEXT"),  # Source category
    ("at0002", "DV_DATE_TIME"),  # Discharge date
    ("at0003", "DV_CODED_TEXT"),  # Destination category
]

# What the report says about a medicine to take at home. The dose is the
# prescriber's sentence: a structured dose needs three more archetypes.
ORDER = [
    ("at0070", "DV_CODED_TEXT", 1),  # Medication item
    ("at0091", "DV_CODED_TEXT", 0),  # Route
    ("at0009", "DV_TEXT", 0),  # Overall directions description
    ("at0018", "DV_CODED_TEXT", 0),  # Clinical indication
]
ORDER_START = "at0012"  # Order start date/time, inside Order details (at0113)

# An allergy, or the statement that nothing is known or that there is none.
ALLERGIES = [
    "openEHR-EHR-EVALUATION.adverse_reaction_risk.v2",
    "openEHR-EHR-EVALUATION.absence.v2",
    "openEHR-EHR-EVALUATION.exclusion_global.v1",
]


# ── ADL 1.4, as far as needed ──────────────────────────────────────────────


def fetch(name: str) -> str:
    cid, sha = ARCHETYPES[name]
    cache = Path(os.environ.get("MVHD_CACHE", Path.home() / ".cache" / "mvhd")) / "ckm" / f"{cid}.adl"
    if not cache.exists():
        cache.parent.mkdir(parents=True, exist_ok=True)
        request = urllib.request.Request(CKM.format(cid=cid), headers={"Accept": "text/plain"})
        with urllib.request.urlopen(request, timeout=60) as response:
            cache.write_bytes(response.read())
    raw = cache.read_bytes()
    found = hashlib.sha256(raw).hexdigest()
    if found != sha:
        raise SystemExit(f"{name}: sha256 {found}, expected {sha}; the CKM's archetype changed, read it before pinning it")
    return raw.decode("utf-8-sig")


def terms(adl: str) -> dict[str, dict[str, str]]:
    """The English term definitions: node id -> {text, description, comment}."""
    ontology = adl[adl.index("\nontology") :]
    english = ontology[ontology.index('["en"] = <') :]
    following = re.search(r'\n\t\t\["[a-z-]+"\] = <', english[5:])
    block = english[: following.start() + 5] if following else english
    out: dict[str, dict[str, str]] = {}
    for node, body in re.findall(r'\["(at[0-9.]+)"\] = <(.*?)\n\t+>', block, re.S):
        out[node] = {
            key: re.sub(r"\s+", " ", value.replace('\\"', '"')).strip()
            for key, value in re.findall(r'(\w+) = <"(.*?)(?<!\\)">', body, re.S)
        }
    return out


# ── OPT 1.4 pieces ─────────────────────────────────────────────────────────


def interval(lower: int, upper: int | None) -> str:
    bounded = upper is not None
    return (
        "<lower_included>true</lower_included>"
        f"<upper_included>{str(bounded).lower()}</upper_included>"
        "<lower_unbounded>false</lower_unbounded>"
        f"<upper_unbounded>{str(not bounded).lower()}</upper_unbounded>"
        f"<lower>{lower}</lower>" + (f"<upper>{upper}</upper>" if bounded else "")
    )


def attribute(name: str, children: str, lower: int = 1, many: tuple[int, int | None] | None = None) -> str:
    """A single attribute, or a container one when `many` gives its cardinality."""
    kind = "C_MULTIPLE_ATTRIBUTE" if many else "C_SINGLE_ATTRIBUTE"
    cardinality = (
        f"<cardinality><is_ordered>false</is_ordered><is_unique>false</is_unique><interval>{interval(*many)}</interval></cardinality>"
        if many
        else ""
    )
    return (
        f'<attributes xsi:type="{kind}"><rm_attribute_name>{name}</rm_attribute_name>'
        f"<existence>{interval(lower, 1)}</existence><match_negated>false</match_negated>{children}{cardinality}</attributes>"
    )


def node(rm_type: str, node_id: str, attributes: str = "", lower: int = 1, upper: int | None = 1) -> str:
    return (
        f'<children xsi:type="C_COMPLEX_OBJECT"><rm_type_name>{rm_type}</rm_type_name>'
        f"<occurrences>{interval(lower, upper)}</occurrences><node_id>{node_id}</node_id>{attributes}</children>"
    )


def definitions(archetype: str, used: list[str]) -> str:
    known = terms(fetch(archetype))
    rows = "".join(
        f'<term_definitions code="{code}">'
        + "".join(f'<items id="{key}">{escape(value)}</items>' for key, value in known[code].items())
        + "</term_definitions>"
        for code in used
    )
    return f"<archetype_id><value>{archetype}</value></archetype_id>{rows}"


def root(rm_type: str, archetype: str, attributes: str, used: list[str], lower: int = 0, upper: int | None = 1) -> str:
    return (
        f'<children xsi:type="C_ARCHETYPE_ROOT"><rm_type_name>{rm_type}</rm_type_name>'
        f"<occurrences>{interval(lower, upper)}</occurrences><node_id>at0000</node_id>"
        f"{attributes}{definitions(archetype, used)}</children>"
    )


def element(node_id: str, value_type: str, lower: int = 0) -> str:
    return node("ELEMENT", node_id, attribute("value", node(value_type, "")), lower=lower)


def stay() -> str:
    tree = node(
        "ITEM_TREE",
        "at0001",
        attribute("items", "".join(element(code, kind) for code, kind in STAY), lower=0, many=(0, None)),
    )
    return root(
        "ADMIN_ENTRY",
        "openEHR-EHR-ADMIN_ENTRY.episode_institution.v0",
        attribute("data", tree),
        ["at0000", "at0001", *(code for code, _ in STAY)],
        lower=1,
    )


def synopsis() -> str:
    tree = node("ITEM_TREE", "at0001", attribute("items", element("at0002", "DV_TEXT", lower=1), many=(1, None)))
    return root(
        "EVALUATION",
        "openEHR-EHR-EVALUATION.clinical_synopsis.v1",
        attribute("data", tree),
        ["at0000", "at0001", "at0002"],
        lower=1,
    )


def medication_order() -> str:
    details = node(
        "CLUSTER",
        "at0113",
        attribute("items", element(ORDER_START, "DV_DATE_TIME"), many=(1, None)),
        lower=0,
    )
    tree = node(
        "ITEM_TREE",
        "at0002",
        attribute("items", "".join(element(code, kind, lower) for code, kind, lower in ORDER) + details, many=(1, None)),
    )
    return root(
        "INSTRUCTION",
        "openEHR-EHR-INSTRUCTION.medication_order.v3",
        attribute("activities", node("ACTIVITY", "at0001", attribute("description", tree)), many=(1, 1)),
        ["at0000", "at0001", "at0002", *(code for code, _, _ in ORDER), "at0113", ORDER_START],
        upper=None,
    )


def section(name: str, items: str) -> str:
    fixed = (
        '<children xsi:type="C_PRIMITIVE_OBJECT"><rm_type_name>STRING</rm_type_name>'
        f"<occurrences>{interval(1, 1)}</occurrences><node_id></node_id>"
        f'<item xsi:type="C_STRING"><list>{escape(name)}</list></item></children>'
    )
    return (
        '<children xsi:type="C_ARCHETYPE_ROOT"><rm_type_name>SECTION</rm_type_name>'
        f"<occurrences>{interval(0, 1)}</occurrences><node_id>at0000</node_id>"
        + attribute("items", items, many=(1, None))
        + attribute("name", node("DV_TEXT", "", attribute("value", fixed)))
        + "<archetype_id><value>openEHR-EHR-SECTION.adhoc.v1</value></archetype_id>"
        '<term_definitions code="at0000">'
        f'<items id="text">{escape(name)}</items><items id="description">A generic section header which should be '
        "renamed in a template to suit a specific clinical context.</items></term_definitions></children>"
    )


def from_eps(archetype: str) -> str:
    """The first entry of this archetype in the EPS template, as it stands."""
    document = minidom.parse(str(EPS))
    for candidate in document.getElementsByTagName("children"):
        if candidate.getAttribute("xsi:type") != "C_ARCHETYPE_ROOT":
            continue
        for child in candidate.childNodes:
            if child.nodeName == "archetype_id" and archetype in child.toxml():
                return re.sub(r">\s+<", "><", candidate.toxml())
    raise SystemExit(f"{EPS.name} holds no {archetype}")


def template() -> str:
    category = attribute(
        "category",
        node(
            "DV_CODED_TEXT",
            "",
            attribute(
                "defining_code",
                '<children xsi:type="C_CODE_PHRASE"><rm_type_name>CODE_PHRASE</rm_type_name>'
                f"<occurrences>{interval(1, 1)}</occurrences><node_id></node_id>"
                "<terminology_id><value>openehr</value></terminology_id><code_list>433</code_list></children>",
            ),
        ),
    )
    context = attribute("context", node("EVENT_CONTEXT", "", attribute("other_context", node("ITEM_TREE", "at0001"))))
    content = attribute(
        "content",
        stay()
        + section("Hospital discharge diagnoses", from_eps("openEHR-EHR-EVALUATION.problem_diagnosis.v1"))
        + section("Significant procedures", from_eps("openEHR-EHR-ACTION.procedure.v1"))
        + section("Discharge medication", medication_order())
        + section("Allergies and intolerances", "".join(from_eps(a) for a in ALLERGIES))
        + section("Hospital course", synopsis()),
        many=(1, None),
    )
    text = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<template xmlns="http://schemas.openehr.org/v1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
        "<language><terminology_id><value>ISO_639-1</value></terminology_id><code_string>en</code_string></language>"
        '<description><original_author id="name">EHDS Integration Hub</original_author>'
        "<lifecycle_state>in_development</lifecycle_state>"
        '<other_details id="original_publisher">EHDS Integration Hub</other_details>'
        '<other_details id="original_language">ISO_639-1::en</other_details>'
        f'<other_details id="sem_ver">{VERSION}</other_details>'
        '<other_details id="licence">This work is licensed under the Creative Commons Attribution-ShareAlike 4.0 '
        "International License. To view a copy of this license, visit http://creativecommons.org/licenses/by-sa/4.0/."
        "</other_details><details><language><terminology_id><value>ISO_639-1</value></terminology_id>"
        "<code_string>en</code_string></language><purpose>A hospital discharge report for exchange as an EHDS "
        "discharge report (Regulation (EU) 2025/327, Art. 14(1)(f)), mapped to the HL7 Europe Hospital Discharge "
        "Report 1.0.0.</purpose><use>Draft: hospital stay, discharge diagnoses, significant procedures, discharge "
        "medication, allergies and hospital course. Built by scripts/openehr/discharge_template.py from published archetypes.</use></details></description>"
        f"<uid><value>{UID}</value></uid><template_id><value>{TEMPLATE_ID}</value></template_id>"
        f"<concept>{TEMPLATE_ID}</concept><definition><rm_type_name>COMPOSITION</rm_type_name>"
        f"<occurrences>{interval(1, 1)}</occurrences><node_id>at0000</node_id>{category}{context}{content}"
        f"{definitions('openEHR-EHR-COMPOSITION.transfer_summary.v1', ['at0000', 'at0001'])}</definition></template>"
    )
    pretty = minidom.parseString(text.encode()).toprettyxml(indent="  ", encoding="UTF-8").decode()
    # Python versions differ in how they write quotes and carriage returns in text.
    pretty = pretty.replace("&quot;", '"').replace("&#13;", "").replace("\r", "")
    return "\n".join(line for line in pretty.splitlines() if line.strip()) + "\n"


def main() -> int:
    built = template()
    if "--check" in sys.argv[1:]:
        if not OUT.exists() or OUT.read_text() != built:
            print(f"{OUT.relative_to(ROOT)} is not what this script builds; run it without --check")
            return 1
        print(f"{OUT.relative_to(ROOT)} is what this script builds")
        return 0
    OUT.write_text(built)
    print(f"wrote {OUT.relative_to(ROOT)} ({len(built)} characters)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
