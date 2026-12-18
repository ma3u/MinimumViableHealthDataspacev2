#!/usr/bin/env python3
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Turn a NeDRex disease module into an OMOP cohort definition (#1167).

The question for the NeDRex call on 19 January 2027 is whether a NeDRex
disease module can become a cohort definition that any secure processing
environment runs the same way. This script answers it for the hub:

1. Read the module from the graph: the root disorder and every MONDO subtype
   below it (neo4j/seed-nedrex.cypher), the hub SNOMED CT concepts that map to
   them, with their OMOP standard concept ids (neo4j/seed-omop-concept-ids.cypher),
   and the drugs NeDRex lists as indicated for them.
2. Write an OHDSI cohort definition (the Circe JSON that ATLAS imports and
   CohortGenerator runs): concept set 0 is the condition, concept set 1 the
   indicated drugs as RxNorm ingredients. Entry is the first condition
   occurrence; one inclusion rule asks for an exposure to an indicated drug.
   Both concept sets include descendants, so in an OMOP CDM the ingredient
   reaches every clinical drug that contains it.
3. Write a provenance file next to it: the NeDRex release and its licence, the
   disorders, which drugs had no RxNorm ingredient, and which indications were
   left out because only CTD lists them (curated literature, much of it
   hypotheses; DrugCentral is approved use).
4. With --run, run the definition on the hub's OMOP layer and print aggregate
   counts only, every count below 5 shown as "<5", as a processing
   environment would release them.

NeDRex drugs carry DrugBank and DrugCentral ids, never RxNorm, so the drugs go
by name to an RxNorm ingredient. The names were looked up once in the OHDSI
vocabulary service and pinned in scripts/nedrex/rxnorm-ingredients.json (exact
name, standard, valid ingredient only; anything else is recorded as no match,
not guessed). Where the international name (INN) differs from the US one
RxNorm uses, the file names the alias it looked up instead (acetylsalicylic
acid is aspirin). --refresh-ingredients looks up the names the file lacks.

The graph is read over Neo4j's HTTP API, standard library only:

    python3 -I scripts/nedrex/build_cohort.py mondo.0008383
    python3 -I scripts/nedrex/build_cohort.py mondo.0008383 --run

writes scripts/nedrex/cohorts/mondo-0008383.json and
scripts/nedrex/cohorts/mondo-0008383.provenance.json.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
COHORT_DIR = ROOT / "scripts" / "nedrex" / "cohorts"
INGREDIENTS = ROOT / "scripts" / "nedrex" / "rxnorm-ingredients.json"
OHDSI_VOCABULARY = "https://api.ohdsi.org/WebAPI/vocabulary"
DEFAULT_NEO4J = "http://localhost:7474/db/neo4j/tx/commit"
SMALL_CELL = 5

CONDITION_SET = 0
DRUG_SET = 1

Q_RELEASE = "MATCH (r:NeDRexRelease) RETURN r.version AS version, r.doi AS doi, r.licence AS licence, r.attribution AS attribution"
Q_DISORDERS = (
    "MATCH (root:NeDRexDisorder {nedrexId: $root})<-[:SUBTYPE_OF*0..]-(d:NeDRexDisorder) "
    "RETURN DISTINCT d.nedrexId AS id, d.name AS name, d.icd10 AS icd10, d.snomedCodes AS snomed "
    "ORDER BY id"
)
Q_CONDITIONS = (
    "MATCH (root:NeDRexDisorder {nedrexId: $root})<-[:SUBTYPE_OF*0..]-(d:NeDRexDisorder)"
    "<-[m:MAPS_TO_DISORDER]-(s:SnomedConcept) "
    "RETURN DISTINCT s.conceptId AS code, s.omopConceptId AS conceptId, "
    "s.omopConceptName AS conceptName, d.nedrexId AS disorder, m.route AS route ORDER BY code"
)
Q_DRUGS = (
    "MATCH (root:NeDRexDisorder {nedrexId: $root})<-[:SUBTYPE_OF*0..]-(d:NeDRexDisorder)"
    "<-[i:INDICATED_FOR]-(dr:NeDRexDrug) "
    "RETURN dr.nedrexId AS id, dr.name AS name, any(x IN collect(i.drugCentral) WHERE x) AS drugCentral, "
    "collect(DISTINCT d.nedrexId) AS disorders ORDER BY name"
)


class Neo4j:
    """The smallest client for Neo4j's transactional HTTP endpoint."""

    def __init__(self, url: str, user: str, password: str) -> None:
        self.url = url
        token = base64.b64encode(f"{user}:{password}".encode()).decode()
        self.headers = {"Content-Type": "application/json", "Authorization": f"Basic {token}"}

    def query(self, statement: str, **params: object) -> list[dict]:
        body = json.dumps({"statements": [{"statement": statement, "parameters": params}]}).encode()
        req = urllib.request.Request(self.url, data=body, headers=self.headers, method="POST")
        with urllib.request.urlopen(req, timeout=60) as resp:  # noqa: S310 (local graph URL)
            answer = json.load(resp)
        if answer.get("errors"):
            raise RuntimeError(answer["errors"][0].get("message", "Neo4j error"))
        result = answer["results"][0]
        return [dict(zip(result["columns"], row["row"])) for row in result["data"]]


def fetch_module(db: Neo4j, root: str) -> dict:
    disorders = db.query(Q_DISORDERS, root=root)
    if not disorders:
        raise SystemExit(f"{root} is not a NeDRexDisorder in the graph; run neo4j/seed-nedrex.cypher")
    release = db.query(Q_RELEASE)
    return {
        "root": root,
        "release": release[0] if release else {},
        "disorders": disorders,
        "conditions": db.query(Q_CONDITIONS, root=root),
        "drugs": db.query(Q_DRUGS, root=root),
    }


def file_stem(root: str) -> str:
    return root.replace(".", "-")


def _concept(concept_id: int, name: str, domain: str, vocabulary: str, code: str, cls: str) -> dict:
    return {
        "CONCEPT_ID": concept_id,
        "CONCEPT_NAME": name,
        "STANDARD_CONCEPT": "S",
        "INVALID_REASON": "V",
        "CONCEPT_CODE": code,
        "DOMAIN_ID": domain,
        "VOCABULARY_ID": vocabulary,
        "CONCEPT_CLASS_ID": cls,
    }


def _item(concept: dict) -> dict:
    return {"concept": concept, "isExcluded": False, "includeDescendants": True, "includeMapped": False}


def select_drugs(module: dict, ingredients: dict, ctd: bool = False) -> tuple[list[dict], list[str], list[str]]:
    """The drugs that go into the concept set, the ones with no RxNorm ingredient,
    and the ones left out because only CTD lists the indication."""
    chosen: dict[int, dict] = {}
    unmapped: list[str] = []
    ctd_only: list[str] = []
    for drug in module["drugs"]:
        if not drug["drugCentral"] and not ctd:
            ctd_only.append(drug["name"])
            continue
        key = drug["name"].lower()
        if key not in ingredients:
            raise LookupError(f"{drug['name']} was never looked up; run with --refresh-ingredients")
        hit = ingredients[key]
        if not hit:
            unmapped.append(drug["name"])
            continue
        entry = chosen.setdefault(hit["conceptId"], {**hit, "nedrex": []})
        entry["nedrex"].append(drug["id"])
    return sorted(chosen.values(), key=lambda c: c["conceptName"]), sorted(unmapped), sorted(ctd_only)


def build_definition(module: dict, ingredients: dict, ctd: bool = False) -> dict:
    """The OHDSI Circe cohort expression for the module."""
    conditions = sorted(
        {c["conceptId"]: c for c in module["conditions"] if c.get("conceptId")}.values(),
        key=lambda c: c["conceptId"],
    )
    drugs, _, _ = select_drugs(module, ingredients, ctd)
    root_name = next(d["name"] for d in module["disorders"] if d["id"] == module["root"])
    return {
        "ConceptSets": [
            {
                "id": CONDITION_SET,
                "name": f"{root_name} (NeDRex {module['root']}, its MONDO subtypes and their OMOP descendants)",
                "expression": {
                    "items": [
                        _item(_concept(c["conceptId"], c["conceptName"], "Condition", "SNOMED", c["code"], "Disorder"))
                        for c in conditions
                    ]
                },
            },
            {
                "id": DRUG_SET,
                "name": f"Drugs NeDRex lists as indicated for {root_name} ({'DrugCentral and CTD' if ctd else 'DrugCentral'})",
                "expression": {
                    "items": [
                        _item(_concept(d["conceptId"], d["conceptName"], "Drug", "RxNorm", d["conceptCode"], "Ingredient"))
                        for d in drugs
                    ]
                },
            },
        ],
        "PrimaryCriteria": {
            "CriteriaList": [{"ConditionOccurrence": {"CodesetId": CONDITION_SET}}],
            "ObservationWindow": {"PriorDays": 0, "PostDays": 0},
            "PrimaryCriteriaLimit": {"Type": "First"},
        },
        "QualifiedLimit": {"Type": "First"},
        "ExpressionLimit": {"Type": "First"},
        "InclusionRules": [
            {
                "name": "Exposed to a drug NeDRex lists as indicated",
                "description": "At least one drug exposure, at any time, to an ingredient in concept set 1.",
                "expression": {
                    "Type": "ALL",
                    "CriteriaList": [
                        {
                            "Criteria": {"DrugExposure": {"CodesetId": DRUG_SET}},
                            "StartWindow": {
                                "Start": {"Coeff": -1},
                                "End": {"Coeff": 1},
                                "UseIndexEnd": False,
                                "UseEventEnd": False,
                            },
                            "RestrictVisit": False,
                            "IgnoreObservationPeriod": True,
                            "Occurrence": {"Type": 2, "Count": 1},
                        }
                    ],
                    "DemographicCriteriaList": [],
                    "Groups": [],
                },
            }
        ],
        "EndStrategy": {"DateOffset": {"DateField": "StartDate", "Offset": 0}},
        "CensoringCriteria": [],
        "CollapseSettings": {"CollapseType": "ERA", "EraPad": 0},
        "CensorWindow": {},
        "cdmVersionRange": ">=5.0.0",
    }


def build_provenance(module: dict, ingredients: dict, ctd: bool = False) -> dict:
    drugs, unmapped, ctd_only = select_drugs(module, ingredients, ctd)
    hub_codes = {c["code"] for c in module["conditions"]}
    return {
        "description": (
            "How scripts/nedrex/build_cohort.py built the cohort definition next to this file from a "
            "NeDRex disease module (#1167). Not part of the Circe expression."
        ),
        "root": module["root"],
        "nedrex": module["release"],
        "omopVocabulary": "OHDSI vocabulary service, api.ohdsi.org/WebAPI/vocabulary",
        "indicationSources": "DrugCentral and CTD" if ctd else "DrugCentral only",
        "disorders": [
            {"id": d["id"], "name": d["name"], "icd10": d["icd10"], "snomed": d["snomed"]}
            for d in module["disorders"]
        ],
        "conditions": module["conditions"],
        "drugs": [
            {"conceptId": d["conceptId"], "name": d["conceptName"], "nedrex": sorted(d["nedrex"])} for d in drugs
        ],
        "drugsWithoutRxNormIngredient": unmapped,
        "drugsLeftOutCtdOnly": ctd_only,
        "disordersWithoutHubCode": sorted(
            d["id"] for d in module["disorders"] if not set(d["snomed"] or []) & hub_codes
        ),
    }


def dumps(data: object) -> str:
    return json.dumps(data, indent=2, ensure_ascii=False, sort_keys=False) + "\n"


# ── Running it on the hub's OMOP layer ──────────────────────────────────────

Q_RUN_ENTRY = (
    "MATCH (p:OMOPPerson)-[:HAS_CONDITION_OCCURRENCE]->(c:OMOPConditionOccurrence) "
    "WHERE c.conditionConceptId IN $conditions RETURN DISTINCT p.personId AS person, "
    "p.genderConceptId AS gender"
)
Q_RUN_EXPOSURES = (
    "MATCH (p:OMOPPerson)-[:HAS_DRUG_EXPOSURE]->(:OMOPDrugExposure)-[:CODED_BY]->(r:RxNormConcept) "
    "WHERE p.personId IN $persons AND r.omopConceptName IS NOT NULL "
    "RETURN DISTINCT p.personId AS person, toLower(r.omopConceptName) AS drug"
)
GENDER = {8507: "male", 8532: "female"}


def contains_ingredient(drug_name: str, ingredient: str) -> bool:
    """The hub has no concept_ancestor table, so a clinical drug reaches its
    ingredient by name, the way the RxNorm clinical drug name spells it."""
    return re.search(rf"(?<![a-z]){re.escape(ingredient.lower())}(?![a-z])", drug_name) is not None


def suppress(n: int) -> int | str:
    return f"<{SMALL_CELL}" if 0 < n < SMALL_CELL else n


def run_definition(db: Neo4j, definition: dict) -> dict:
    sets = {cs["id"]: [i["concept"] for i in cs["expression"]["items"]] for cs in definition["ConceptSets"]}
    condition_ids = [c["CONCEPT_ID"] for c in sets[CONDITION_SET]]
    entry = db.query(Q_RUN_ENTRY, conditions=condition_ids)
    persons = sorted({r["person"] for r in entry})
    exposures = db.query(Q_RUN_EXPOSURES, persons=persons) if persons else []
    by_ingredient: dict[str, set] = {}
    for concept in sets[DRUG_SET]:
        name = concept["CONCEPT_NAME"]
        by_ingredient[name] = {e["person"] for e in exposures if contains_ingredient(e["drug"], name)}
    exposed = set().union(*by_ingredient.values()) if by_ingredient else set()
    genders: dict[str, int] = {}
    for r in {(r["person"], r["gender"]) for r in entry}:
        key = GENDER.get(r[1], "other or unknown")
        genders[key] = genders.get(key, 0) + 1
    return {
        "entry": suppress(len(persons)),
        "afterInclusionRule": suppress(len(exposed)),
        "byGender": {k: suppress(v) for k, v in sorted(genders.items())},
        "byIngredient": {k: suppress(len(v)) for k, v in sorted(by_ingredient.items()) if v},
        "ingredientsNobodyTakes": sorted(k for k, v in by_ingredient.items() if not v),
        "smallCellThreshold": SMALL_CELL,
    }


# ── Ingredient lookup in the OHDSI vocabulary ───────────────────────────────


def lookup_ingredient(name: str) -> dict | None:
    body = json.dumps(
        {"QUERY": name, "VOCABULARY_ID": ["RxNorm"], "CONCEPT_CLASS_ID": ["Ingredient"], "STANDARD_CONCEPT": "S"}
    ).encode()
    req = urllib.request.Request(
        f"{OHDSI_VOCABULARY}/search", data=body, headers={"Content-Type": "application/json"}, method="POST"
    )
    with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310 (fixed OHDSI URL)
        hits = json.load(resp)
    for h in hits:
        if h["CONCEPT_NAME"].lower() == name.lower() and h.get("INVALID_REASON") == "V":
            return {"conceptId": h["CONCEPT_ID"], "conceptName": h["CONCEPT_NAME"], "conceptCode": h["CONCEPT_CODE"]}
    return None


def load_ingredients(path: Path = INGREDIENTS) -> dict:
    """Every name looked up so far; None where no ingredient has that name."""
    return json.loads(path.read_text(encoding="utf-8"))["ingredients"]


def refresh_ingredients(names: list[str], path: Path = INGREDIENTS) -> int:
    data = json.loads(path.read_text(encoding="utf-8"))
    added = 0
    aliases = data.get("aliases", {})
    for name in sorted({n.lower() for n in names}):
        if data["ingredients"].get(name) or (name in data["ingredients"] and name not in aliases):
            continue
        hit = lookup_ingredient(aliases.get(name, name))
        data["ingredients"][name] = {**hit, "via": aliases[name]} if hit and name in aliases else hit
        added += 1
    data["ingredients"] = dict(sorted(data["ingredients"].items()))
    path.write_text(dumps(data), encoding="utf-8")
    return added


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    ap.add_argument("root", help="the module's root disorder, a NeDRex id such as mondo.0008383")
    ap.add_argument("--ctd", action="store_true", help="also take indications only CTD lists")
    ap.add_argument("--run", action="store_true", help="run the definition on the hub's OMOP layer")
    ap.add_argument("--refresh-ingredients", action="store_true", help="look up missing drug names in OHDSI")
    ap.add_argument("--neo4j", default=os.environ.get("NEO4J_HTTP_URL", DEFAULT_NEO4J))
    ap.add_argument("--out", type=Path, default=COHORT_DIR)
    args = ap.parse_args(argv)

    db = Neo4j(args.neo4j, os.environ.get("NEO4J_USER", "neo4j"), os.environ.get("NEO4J_PASSWORD", "healthdataspace"))
    module = fetch_module(db, args.root)
    if args.refresh_ingredients:
        names = [d["name"] for d in module["drugs"] if d["drugCentral"] or args.ctd]
        print(f"looked up {refresh_ingredients(names)} new drug names in the OHDSI vocabulary")
    ingredients = load_ingredients()

    try:
        definition = build_definition(module, ingredients, args.ctd)
        provenance = build_provenance(module, ingredients, args.ctd)
    except LookupError as e:
        print(e, file=sys.stderr)
        return 2
    args.out.mkdir(parents=True, exist_ok=True)
    stem = file_stem(args.root) + ("-ctd" if args.ctd else "")
    (args.out / f"{stem}.json").write_text(dumps(definition), encoding="utf-8")
    (args.out / f"{stem}.provenance.json").write_text(dumps(provenance), encoding="utf-8")
    sets = definition["ConceptSets"]
    print(
        f"wrote {args.out / (stem + '.json')}: {len(provenance['disorders'])} disorders, "
        f"{len(sets[CONDITION_SET]['expression']['items'])} condition concepts, "
        f"{len(sets[DRUG_SET]['expression']['items'])} drug ingredients, "
        f"{len(provenance['drugsWithoutRxNormIngredient'])} drugs without an RxNorm ingredient, "
        f"{len(provenance['drugsLeftOutCtdOnly'])} CTD-only indications left out"
    )
    if args.run:
        print(dumps(run_definition(db, definition)), end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
