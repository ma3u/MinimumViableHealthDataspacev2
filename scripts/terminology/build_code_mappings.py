#!/usr/bin/env python3
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Build neo4j/seed-code-mappings.cypher: versioned code mappings in L5 (#1219, ADR-103).

Art. 6 of the draft EEHRxF implementing act (Ares(2026)10884928) wants the
original code and the mapped code kept side by side, with source and target
versions, the degree of equivalence and who validated the mapping. This script
writes one `CodeMapping` node per mapping, and the facts the annex bindings ask
for beside the codes the hub already holds:

1. RxNorm to ATC for every prescription code the hub seeds. The ATC code is the
   one RxNorm itself carries on the product's ingredient (the `ATC` property,
   UMLS restriction level 0); where an ingredient has several, the table
   ATC_CHOICE picks the one for the product's route. tx.fhir.org confirms the
   code exists in the ATC release it serves and gives its name.
2. RxNorm dose form to EDQM Standard Terms. RxNorm names the dose form of each
   product (`related.json?tty=DF`); EDQM_FORM maps the eight forms the hub
   uses, each code confirmed on tx.fhir.org.
3. SNOMED CT to Orphacode for the hub's rare diseases. Orphadata no longer
   ships SNOMED CT cross-references, so ORPHA lists the matches by name; the
   script confirms the Orphanet name and an exact (E) MONDO mapping in
   Orphadata's product 1 (CC BY 4.0), and that the SNOMED CT concept is active.
4. SNOMED CT Global Patient Set membership for every SNOMED CT code the hub
   seeds, from HL7 THO's enumeration of the GPS (CC BY 4.0). The current GPS
   needs a registered download from SNOMED International; THO's 2020-09-30
   release is the one that is public. A code that is not in it may be in a
   later GPS, so the property says which release was checked.
5. The ICD-10 edition of every ICD10Code the seeds write.

Network access to rxnav.nlm.nih.gov, tx.fhir.org, terminology.hl7.org and
orphadata.com. The two large source files are downloaded into an empty
directory first (never committed):

    curl -sL -o gps.json https://terminology.hl7.org/ValueSet-snomed-intl-gps.json
    curl -sL -o en_product1.xml https://www.orphadata.com/data/xml/en_product1.xml

then, from the repository root:

    python3 -I scripts/terminology/build_code_mappings.py /path/to/that/dir

Nobody has reviewed these mappings by hand: `validatedBy` says what checked
them, and `reviewStatus` is 'unreviewed' until a terminologist has.
"""

from __future__ import annotations

import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "neo4j" / "seed-code-mappings.cypher"

RXNORM = "http://www.nlm.nih.gov/research/umls/rxnorm"
ATC = "http://www.whocc.no/atc"
EDQM = "http://standardterms.edqm.eu"
SNOMED = "http://snomed.info/sct"
ORPHA = "http://www.orpha.net"
SNOMED_INT = "http://snomed.info/sct/900000000000207008/version/20260701"

RXNAV = "https://rxnav.nlm.nih.gov/REST/"
TX = "https://tx.fhir.org/r4/"

# ── Curated choices; every code is checked against its source below ─────────

# Ingredient RxCUI -> the ATC code for the route of the hub's products, where
# RxNorm gives the ingredient more than one. An ingredient with one ATC code
# needs no entry.
ATC_CHOICE = {
    "8640": "H02AB07",  # prednisone, oral tablet: corticosteroid for systemic use (not A07EA03, intestinal)
    "5640": "M01AE01",  # ibuprofen, oral tablet: anti-inflammatory
    "435": "R03AC02",  # albuterol, inhaled: selective beta-2 agonist
    "2551": "J01MA02",  # ciprofloxacin, coded as the ingredient: the systemic antibacterial
    "1191": "B01AC06",  # aspirin 81 mg: platelet aggregation inhibitor
    "4337": "N02AB03",  # fentanyl, transdermal: opioid analgesic (not N01AH01, anaesthetic)
    "7258": "M01AE02",  # naproxen, oral tablet: anti-inflammatory
    "3498": "R06AA02",  # diphenhydramine, oral tablet: antihistamine for systemic use
    # The Synthea prescriptions on the hub (hub-codes.json, rxnormSynthea):
    "5492": "D07AA02",  # hydrocortisone, topical cream: weak dermatological corticosteroid
    "19831": "R03BA02",  # budesonide, inhalation suspension: inhaled glucocorticoid
    "2194": "J01DC02",  # cefuroxime, oral tablet: systemic antibacterial
    "4917": "C01DA02",  # nitroglycerin, mucosal spray: organic nitrate for angina
    "7514": "G03AC01",  # norethindrone 0.35 mg pack: progestogen-only contraceptive
    "4550": "J01XX01",  # fosfomycin, oral granules: systemic antibacterial
    "41126": "R03BA05",  # fluticasone, metered dose inhaler: inhaled glucocorticoid
    "20610": "R06AE07",  # cetirizine, oral tablet: antihistamine for systemic use
    "42316": "L04AD02",  # tacrolimus, oral tablet: calcineurin inhibitor
    "3992": "C01CA24",  # epinephrine, auto-injector: adrenergic for anaphylaxis
    "214558": "G03AA07",  # levonorgestrel / ethinyl estradiol, monophasic pack (Levora)
    "214559": "G03AB09",  # norgestimate / ethinyl estradiol, triphasic pack (Trinessa)
}
# Products whose ingredient alone is not the ATC code: a combination takes the
# multiple-ingredient concept's code, levothyroxine its precise ingredient's.
ATC_FROM = {
    "1246304": "389132",
    "966221": "40144",
    # Synthea combinations: the multiple-ingredient concept carries the code.
    "198335": "10831",  # sulfamethoxazole / trimethoprim
    "748856": "840781",  # drospirenone / ethinyl estradiol pack
    "748879": "214558",  # Levora 0.15/30 pack
    "751905": "214559",  # Trinessa 28 day pack
    "978950": "994203",  # dienogest / estradiol valerate pack
    "1534809": "352377",  # norelgestromin / ethinyl estradiol patch
    "1656356": "1656339",  # sacubitril / valsartan
    "896209": "284635",  # fluticasone / salmeterol
}
# Products RxNorm gives no ATC code at all, mapped by the WHO name of the
# substance; tx.fhir.org confirms the code and its name like every other.
ATC_BY_NAME = {
    "562251": "J01CR02",  # amoxicillin / clavulanate: amoxicillin and beta-lactamase inhibitor
    "1546356": "B01AE07",  # dabigatran (ingredient): dabigatran etexilate
    "106892": "A10AD01",  # Humulin 70/30: insulin (human), intermediate combined with fast-acting
    "617296": "J01CR02",  # amoxicillin / clavulanate 500/125
    "904419": "M05BA04",  # alendronic acid
    "856987": "N02AJ22",  # hydrocodone / paracetamol
    "1049221": "N02AJ17",  # oxycodone / paracetamol
    "1049625": "N02AJ17",  # oxycodone / paracetamol [Percocet]
    "1367439": "G02BB01",  # etonogestrel / ethinyl estradiol vaginal ring
}
# Products left unmapped on purpose, with the reason. ATC classes a
# paracetamol, dextromethorphan and doxylamine cold medicine in R05X, a group
# with no substance-level code, and this builder maps to substance level only.
ATC_NONE = {
    "1043400": "cold medicine: R05X has no level-5 code",
}

# RxNorm dose form (DF) -> EDQM pharmaceutical dose form, with how the two
# compare in the R4 ConceptMap sense: `narrower` means the EDQM term is the
# more specific one (an "Oral Tablet" in RxNorm may be film-coated, EDQM's
# "Tablet" is not).
EDQM_FORM = {
    "317541": ("10219000", "narrower"),  # Oral Tablet -> Tablet
    "316945": ("10226000", "equivalent"),  # Extended Release Oral Tablet -> Prolonged-release tablet
    "10312": ("10225000", "equivalent"),  # Delayed Release Oral Tablet -> Gastro-resistant tablet
    "316965": ("10210000", "narrower"),  # Oral Capsule -> Capsule, hard
    "316995": ("10212000", "narrower"),  # Delayed Release Oral Capsule -> Gastro-resistant capsule, hard
    "721654": ("11107000", "narrower"),  # Metered Dose Inhaler -> Pressurised inhalation, suspension
    "346161": ("11101000", "equivalent"),  # Inhalation Solution -> Nebuliser solution
    "316949": ("11201000", "equivalent"),  # Injectable Solution -> Solution for injection
    "1649570": ("50060200", "inexact"),  # Auto-Injector -> Solution for injection in pre-filled pen
    "1649571": ("50060200", "equivalent"),  # Pen Injector -> Solution for injection in pre-filled pen
    "316987": ("10519000", "equivalent"),  # Transdermal System -> Transdermal patch
    # The Synthea prescriptions on the hub:
    "316982": ("10502000", "equivalent"),  # Topical Cream -> Cream
    "316950": ("11202000", "equivalent"),  # Injectable Suspension -> Suspension for injection
    "91058": ("10228000", "equivalent"),  # Chewable Tablet -> Chewable tablet
    "2107948": ("11102000", "equivalent"),  # Inhalation Suspension -> Nebuliser suspension
    "316968": ("10105000", "equivalent"),  # Oral Solution -> Oral solution
    "346163": ("10308000", "narrower"),  # Mucosal Spray -> Oromucosal spray
    "1540453": ("10112000", "equivalent"),  # Granules for Oral Solution -> Granules for oral solution
    "744995": ("11109000", "equivalent"),  # Dry Powder Inhaler -> Inhalation powder
    "2199220": ("10915000", "equivalent"),  # Vaginal System -> Vaginal delivery system
    "316943": ("10215000", "narrower"),  # Extended Release Oral Capsule -> Prolonged-release capsule, hard
}

# SNOMED CT -> Orphacode, matched by name (Orphadata carries no SNOMED CT).
ORPHA_MATCH = {
    "90935002": "448",  # Hemophilia (clinical group)
    "56717001": "3389",  # Tuberculosis
    "398254007": "275555",  # Preeclampsia
}

# ICD-10 codes the seeds write beside the graph generator's ICD10 table
# (scripts/generate-graph-seed.py), which writes them with the ICD-10-CM system:
# the synthetic seed's E11.9, I10, J45.9 and the pharmacovigilance seed's N39.0
# and M66.9 (neo4j/insert-synthetic-schema-data.cypher, issue-19-demo-seed.cypher).
ICD10_EXTRA = ["J45.9", "N39.0", "M66.9"]
ICD10_SYSTEM = {
    "WHO": "http://hl7.org/fhir/sid/icd-10",
    "CM": "http://hl7.org/fhir/sid/icd-10-cm",
}


def get(url: str) -> dict:
    accept = "application/fhir+json" if url.startswith(TX) else "application/json"
    req = urllib.request.Request(url, headers={"Accept": accept})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def rxnav(path: str) -> dict:
    return get(RXNAV + path)


def tx_lookup(system: str, code: str) -> tuple[str, str]:
    """(display, version) of a code on tx.fhir.org, or an exception."""
    q = urllib.parse.urlencode({"system": system, "code": code})
    d = get(f"{TX}CodeSystem/$lookup?{q}")
    params = {p["name"]: p for p in d.get("parameter", [])}
    if "display" not in params:
        raise SystemExit(f"{system}|{code} is unknown to tx.fhir.org")
    if params.get("inactive", {}).get("valueBoolean"):
        raise SystemExit(f"{system}|{code} is inactive")
    return params["display"]["valueString"], params["version"]["valueString"]


def atc_of(rxcui: str) -> list[str]:
    g = rxnav(f"rxcui/{rxcui}/property.json?propName=ATC").get("propConceptGroup")
    return [p["propValue"] for p in g["propConcept"]] if g else []


def related(rxcui: str, ttys: str) -> dict[str, list[tuple[str, str]]]:
    groups = rxnav(f"rxcui/{rxcui}/related.json?tty={ttys}")["relatedGroup"].get(
        "conceptGroup", []
    )
    return {
        g["tty"]: [(c["rxcui"], c["name"]) for c in g.get("conceptProperties", [])]
        for g in groups
    }


def hub_rxcuis() -> list[str]:
    """The RxCUIs neo4j/seed-omop-concept-ids.cypher maps, every RxNorm code a
    seed or migration writes, and the Synthea codes on the hub (hub-codes.json). A code neo4j/migrate-rxnorm-codes.cypher moves
    away from still codes the prescriptions that really are that drug."""
    omop = (ROOT / "neo4j" / "seed-omop-concept-ids.cypher").read_text()
    drugs = omop[omop.index("// ── Drugs") :]
    seeded = set(re.findall(r"\{code: '(\d+)', omop", drugs))
    # And the Synthea prescriptions on the hub that no seed writes.
    synthea = json.loads((ROOT / "scripts" / "terminology" / "hub-codes.json").read_text())[
        "rxnormSynthea"
    ]
    return sorted(seeded | set(synthea), key=int)


def hub_icd10() -> list[str]:
    gen = (ROOT / "scripts" / "generate-graph-seed.py").read_text()
    table = gen[gen.index("ICD10 = [") : gen.index("\n]", gen.index("ICD10 = ["))]
    codes = re.findall(r'\(\s*"([A-Z]\d\d(?:\.\d+)?)"', table)
    return sorted(set(codes) | set(ICD10_EXTRA))


def tx_known(system: str, code: str) -> bool:
    q = urllib.parse.urlencode({"system": system, "code": code})
    try:
        d = get(f"{TX}CodeSystem/$lookup?{q}")
    except urllib.error.HTTPError as e:
        if e.code in (400, 404, 422):
            return False
        raise
    return any(p["name"] == "display" for p in d.get("parameter", []))


def hub_snomed() -> list[str]:
    return json.loads((ROOT / "scripts" / "terminology" / "hub-codes.json").read_text())[
        "snomed"
    ]


def q(v) -> str:
    """A Cypher literal."""
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, int):
        return str(v)
    return "'" + str(v).replace("\\", "\\\\").replace("'", "\\'") + "'"


def row(d: dict) -> str:
    return "  {" + ", ".join(f"{k}: {q(v)}" for k, v in d.items()) + "}"


def mapping_id(src_sys: str, src: str, tgt_sys: str, tgt: str, tgt_ver: str) -> str:
    short = {RXNORM: "rxnorm", ATC: "atc", EDQM: "edqm", SNOMED: "sct", ORPHA: "orpha"}
    return f"{short[src_sys]}:{src}->{short[tgt_sys]}:{tgt}@{tgt_ver}"


def main(srcdir: Path) -> None:
    today = date.today().isoformat()
    rx_version = rxnav("version.json")["version"]  # e.g. 02-Nov-2026
    checked_by = "scripts/terminology/build_code_mappings.py"

    # ── 1 and 2: medicines ──────────────────────────────────────────────────
    atc_rows, form_rows, df_rows, edqm_rows, atc_codes = [], [], [], {}, {}
    for rx in hub_rxcuis():
        props = rxnav(f"rxcui/{rx}/properties.json").get("properties")
        if not props:
            # 261222 and 1598339 are no longer active RxCUIs; nothing to map.
            print(f"note: RxNav has no active concept {rx}; not mapped", file=sys.stderr)
            continue
        name, tty = props["name"], props["tty"]
        if rx in ATC_NONE:
            print(f"note: {rx} {name} not mapped: {ATC_NONE[rx]}", file=sys.stderr)
            continue
        rel = related(rx, "IN+MIN+PIN+DF")
        if rx in ATC_BY_NAME:
            source, pick = rx, ATC_BY_NAME[rx]
            mapped_by = f"MVHD (ADR-103), by the WHO name of the substance; RxNorm {rx_version} carries no ATC code"
        else:
            source = ATC_FROM.get(rx)
            if source is None:
                ins = [rx] if tty == "IN" else [c for c, _ in rel.get("IN", [])]
                if len(ins) != 1:
                    raise SystemExit(f"{rx} {name}: {len(ins)} ingredients, add it to ATC_FROM")
                source = ins[0]
            codes = atc_of(source)
            if not codes:
                raise SystemExit(f"{rx} {name}: RxNorm gives RxCUI {source} no ATC code, add it to ATC_BY_NAME")
            pick = ATC_CHOICE.get(source) if len(codes) > 1 else codes[0]
            if pick is None or pick not in codes:
                raise SystemExit(f"{rx} {name}: ATC {codes} of {source}, choose in ATC_CHOICE")
            mapped_by = f"NLM RxNorm {rx_version}, ATC property of RxCUI {source}"
        display, atc_version = tx_lookup(ATC, pick)
        atc_codes[pick] = display
        # A product is wider in ATC (every strength and form of the substance);
        # an ingredient coded without a route is not the same as one route's code.
        equivalence = "inexact" if tty == "IN" else "wider"
        atc_rows.append(
            {
                "mappingId": mapping_id(RXNORM, rx, ATC, pick, atc_version),
                "source": rx,
                "sourceDisplay": name,
                "sourceVersion": f"RxNorm {rx_version}",
                "target": pick,
                "targetDisplay": display,
                "targetVersion": atc_version,
                "equivalence": equivalence,
                "mappedBy": mapped_by,
            }
        )
        # A clinical drug (SCD) or branded drug (SBD) has a dose form; an
        # ingredient or a drug component (SCDC, 316672) has none of its own.
        for df, df_name in rel.get("DF", []) if tty in ("SCD", "SBD") else []:
            df_rows.append({"product": rx, "doseForm": df, "display": df_name})
            if df not in EDQM_FORM:
                raise SystemExit(f"{rx} {name}: dose form {df} {df_name} has no EDQM_FORM entry")

    for df, (edqm, equivalence) in sorted(EDQM_FORM.items(), key=lambda kv: int(kv[0])):
        if not any(r["doseForm"] == df for r in df_rows):
            continue
        df_name = next(r["display"] for r in df_rows if r["doseForm"] == df)
        display, edqm_version = tx_lookup(EDQM, edqm)
        edqm_rows[edqm] = display
        form_rows.append(
            {
                "mappingId": mapping_id(RXNORM, df, EDQM, edqm, edqm_version),
                "source": df,
                "sourceDisplay": df_name,
                "sourceVersion": f"RxNorm {rx_version}",
                "target": edqm,
                "targetDisplay": display,
                "targetVersion": edqm_version,
                "equivalence": equivalence,
                "mappedBy": "MVHD (ADR-103), RxNorm dose form to EDQM pharmaceutical dose form",
            }
        )

    # ── 3: rare diseases ────────────────────────────────────────────────────
    orpha_found: dict[str, tuple[str, str, bool]] = {}
    xml = srcdir / "en_product1.xml"
    root_attrs: dict[str, str] = {}
    wanted = set(ORPHA_MATCH.values())
    for event, el in ET.iterparse(xml, events=("start", "end")):
        if event == "start" and el.tag == "JDBOR":
            root_attrs = dict(el.attrib)
            continue
        if event != "end" or el.tag != "Disorder":
            continue
        code = el.findtext("OrphaCode")
        if code in wanted:
            exact_mondo = any(
                r.findtext("Source") == "MONDO"
                and (r.findtext("DisorderMappingRelation/Name") or "").startswith("E ")
                for r in el.iter("ExternalReference")
            )
            orpha_found[code] = (
                el.findtext("Name"),
                el.findtext("DisorderType/Name"),
                exact_mondo,
            )
        el.clear()
    orpha_version = root_attrs["date"][:10]
    orpha_rows = []
    for sct, orpha in ORPHA_MATCH.items():
        if orpha not in orpha_found or not orpha_found[orpha][2]:
            raise SystemExit(f"ORPHA:{orpha} missing or without an exact MONDO mapping")
        sct_display, sct_version = tx_lookup(SNOMED, sct)
        if sct_version != SNOMED_INT:
            print(f"note: tx.fhir.org serves SNOMED CT {sct_version}", file=sys.stderr)
        oname, otype, _ = orpha_found[orpha]
        orpha_rows.append(
            {
                "mappingId": mapping_id(SNOMED, sct, ORPHA, orpha, orpha_version),
                "source": sct,
                "sourceDisplay": sct_display,
                "sourceVersion": sct_version,
                "target": orpha,
                "targetDisplay": oname,
                "targetType": otype,
                "targetVersion": orpha_version,
                "equivalence": "equivalent",
                "mappedBy": f"name match against Orphanet nomenclature {orpha_version} (Orphadata product 1, CC BY 4.0)",
            }
        )

    # ── 4: SNOMED CT Global Patient Set ─────────────────────────────────────
    gps = json.loads((srcdir / "gps.json").read_text())
    gps_release = gps["version"]  # 20200930
    gps_codes = {c["code"] for c in gps["compose"]["include"][0]["concept"]}
    snomed = hub_snomed()
    in_gps = [c for c in snomed if c in gps_codes]
    not_gps = [c for c in snomed if c not in gps_codes]

    validated_by = f"{checked_by} on {today}: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov"
    common = {"validatedBy": validated_by, "validatedOn": today, "reviewStatus": "unreviewed"}

    lines = [HEADER.format(rx_version=rx_version, gps=gps_release, orpha=orpha_version, today=today)]

    lines.append("// ── 1. ATC codes and the RxNorm to ATC mappings ──────────────────────────────")
    lines.append("UNWIND [")
    lines.append(",\n".join(row({**r, **common}) for r in atc_rows))
    lines.append(ATC_CYPHER)

    lines.append("// ── 2. RxNorm dose forms and their EDQM Standard Terms ──────────────────────")
    lines.append("UNWIND [")
    lines.append(",\n".join(row(r) for r in df_rows))
    lines.append(DOSE_FORM_CYPHER)
    lines.append("UNWIND [")
    lines.append(",\n".join(row({**r, **common}) for r in form_rows))
    lines.append(EDQM_CYPHER)

    lines.append("// ── 3. Orphacodes for the hub's rare diseases ───────────────────────────────")
    lines.append("UNWIND [")
    lines.append(",\n".join(row({**r, **common}) for r in orpha_rows))
    lines.append(ORPHA_CYPHER)

    lines.append(f"// ── 4. SNOMED CT Global Patient Set, release {gps_release} ────────────────────────")
    lines.append(f"UNWIND {json.dumps(in_gps).replace(chr(34), chr(39))} AS code")
    lines.append(GPS_CYPHER.format(flag="true", release=gps_release))
    lines.append(f"UNWIND {json.dumps(not_gps).replace(chr(34), chr(39))} AS code")
    lines.append(GPS_CYPHER.format(flag="false", release=gps_release))

    # ── 5: ICD-10 edition ───────────────────────────────────────────────────
    # One ICD10Code node per code (the constraint), so a code both editions
    # define (E11.9, I10) is one node: inWho/inCm say where tx.fhir.org knows
    # it, edition which one the graph means. The generator's table is ICD-10-CM
    # (it writes that system); a code of the other seeds is WHO's where WHO has it.
    generator = set(re.findall(r'\(\s*"([A-Z]\d\d(?:\.\d+)?)"', (ROOT / "scripts" / "generate-graph-seed.py").read_text()))
    icd_rows = []
    for code in hub_icd10():
        in_who = tx_known(ICD10_SYSTEM["WHO"], code)
        in_cm = tx_known(ICD10_SYSTEM["CM"], code)
        if not (in_who or in_cm):
            raise SystemExit(f"ICD-10 {code} is in neither edition on tx.fhir.org")
        edition = "CM" if code in generator or not in_who else "WHO"
        icd_rows.append({"code": code, "edition": edition, "system": ICD10_SYSTEM[edition], "inWho": in_who, "inCm": in_cm})

    lines.append("// ── 5. ICD-10 edition: WHO ICD-10 or ICD-10-CM ──────────────────────────────")
    lines.append("UNWIND [")
    lines.append(",\n".join(row(r) for r in icd_rows))
    lines.append(ICD10_CYPHER.format(today=today))

    OUT.write_text("\n".join(lines).rstrip() + "\n")
    print(
        f"wrote {OUT.relative_to(ROOT)}: {len(atc_rows)} ATC, {len(form_rows)} EDQM, "
        f"{len(orpha_rows)} Orphacode mappings; {len(in_gps)} of {len(snomed)} SNOMED CT codes in GPS {gps_release}"
    )


HEADER = """// ==============================================================================
// Versioned code mappings in L5 (#1219, ADR-103). GENERATED: do not edit by hand.
//
// Written by scripts/terminology/build_code_mappings.py on {today}, which says
// where each code was read and checked. Art. 6 of the draft EEHRxF implementing
// act wants the original code and the mapped code side by side, with both
// versions, the degree of equivalence and who validated the mapping:
//
//   (:CodeMapping {{mappingId, sourceSystem, sourceVersion, sourceCode,
//                  targetSystem, targetVersion, targetCode, equivalence,
//                  mappedBy, validatedBy, validatedOn, reviewStatus}})
//     -[:FROM_CODE]->(source concept)   -[:TO_CODE]->(target concept)
//
// equivalence uses the R4 ConceptMap values (wider: the target means more than
// the source). Sources: NLM RxNorm {rx_version} (its ATC property, UMLS
// restriction level 0), ATC and EDQM Standard Terms as tx.fhir.org serves them,
// Orphanet nomenclature {orpha} (CC BY 4.0), the SNOMED CT GPS {gps} as HL7 THO
// enumerates it (CC BY 4.0). Every statement matches a literal label on its
// constrained key, so each lookup is an index seek. A medicine's mapping is
// written only where its RxNorm concept is in the graph: the Synthea codes
// exist on the hub, not on a freshly seeded graph. Idempotent.
//
// neo4j/seed.sh runs it after neo4j/seed-omop-concept-ids.cypher. By hand:
//
//   docker exec -i health-dataspace-neo4j \\
//     cypher-shell -u neo4j -p healthdataspace < neo4j/seed-code-mappings.cypher
// ==============================================================================
"""

ATC_CYPHER = """] AS m
MATCH (r:RxNormConcept {rxcui: m.source})
MERGE (a:AtcCode {code: m.target})
SET a.display = m.targetDisplay, a.system = 'http://www.whocc.no/atc',
    a.version = m.targetVersion, a.level = 5
MERGE (cm:CodeMapping {mappingId: m.mappingId})
SET cm.sourceSystem = 'http://www.nlm.nih.gov/research/umls/rxnorm',
    cm.sourceVersion = m.sourceVersion,
    cm.sourceCode = m.source, cm.sourceDisplay = m.sourceDisplay,
    cm.targetSystem = 'http://www.whocc.no/atc', cm.targetVersion = m.targetVersion,
    cm.targetCode = m.target, cm.targetDisplay = m.targetDisplay,
    cm.equivalence = m.equivalence, cm.mappedBy = m.mappedBy,
    cm.validatedBy = m.validatedBy, cm.validatedOn = date(m.validatedOn),
    cm.reviewStatus = m.reviewStatus
MERGE (cm)-[:TO_CODE]->(a)
MERGE (cm)-[:FROM_CODE]->(r);
"""

DOSE_FORM_CYPHER = """] AS m
MATCH (r:RxNormConcept {rxcui: m.product})
MERGE (df:RxNormConcept {rxcui: m.doseForm})
  ON CREATE SET df.code = m.doseForm
SET df.display = m.display, df.tty = 'DF',
    df.system = 'http://www.nlm.nih.gov/research/umls/rxnorm'
MERGE (r)-[:HAS_DOSE_FORM]->(df);
"""

EDQM_CYPHER = """] AS m
MATCH (df:RxNormConcept {rxcui: m.source})
MERGE (f:EdqmDoseForm {code: m.target})
SET f.display = m.targetDisplay, f.system = 'http://standardterms.edqm.eu',
    f.version = m.targetVersion
MERGE (cm:CodeMapping {mappingId: m.mappingId})
SET cm.sourceSystem = 'http://www.nlm.nih.gov/research/umls/rxnorm',
    cm.sourceVersion = m.sourceVersion,
    cm.sourceCode = m.source, cm.sourceDisplay = m.sourceDisplay,
    cm.targetSystem = 'http://standardterms.edqm.eu', cm.targetVersion = m.targetVersion,
    cm.targetCode = m.target, cm.targetDisplay = m.targetDisplay,
    cm.targetElement = 'Medication.form',
    cm.equivalence = m.equivalence, cm.mappedBy = m.mappedBy,
    cm.validatedBy = m.validatedBy, cm.validatedOn = date(m.validatedOn),
    cm.reviewStatus = m.reviewStatus
MERGE (cm)-[:TO_CODE]->(f)
MERGE (cm)-[:FROM_CODE]->(df);
"""

ORPHA_CYPHER = """] AS m
MERGE (o:OrphaCode {code: m.target})
SET o.display = m.targetDisplay, o.system = 'http://www.orpha.net',
    o.version = m.targetVersion, o.disorderType = m.targetType
MERGE (cm:CodeMapping {mappingId: m.mappingId})
SET cm.sourceSystem = 'http://snomed.info/sct', cm.sourceVersion = m.sourceVersion,
    cm.sourceCode = m.source, cm.sourceDisplay = m.sourceDisplay,
    cm.targetSystem = 'http://www.orpha.net', cm.targetVersion = m.targetVersion,
    cm.targetCode = m.target, cm.targetDisplay = m.targetDisplay,
    cm.equivalence = m.equivalence, cm.mappedBy = m.mappedBy,
    cm.validatedBy = m.validatedBy, cm.validatedOn = date(m.validatedOn),
    cm.reviewStatus = m.reviewStatus
MERGE (cm)-[:TO_CODE]->(o)
// The rare disease's own SNOMED CT concept, created when no patient's
// condition brought it in: without it the mapping has no FROM_CODE and the
// explorer cannot show the chain (Tuberculosis on the hub, 2026-11-30). The
// key is a string, as every terminology key is (#1231).
WITH cm, m
MERGE (s:SnomedConcept {conceptId: m.source})
ON CREATE SET s.display = m.sourceDisplay, s.name = m.sourceDisplay + ' (SNOMED)',
              s.active = true
MERGE (cm)-[:FROM_CODE]->(s);
"""

GPS_CYPHER = """MATCH (s:SnomedConcept {{conceptId: code}})
SET s.snomedGps = {flag}, s.snomedGpsRelease = '{release}';
"""

ICD10_CYPHER = """] AS m
MATCH (i:ICD10Code {{code: m.code}})
SET i.edition = m.edition, i.system = m.system,
    i.inWhoIcd10 = m.inWho, i.inIcd10Cm = m.inCm, i.editionCheckedOn = date('{today}');
"""

if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(Path(sys.argv[1]))
