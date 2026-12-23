# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Do freshEHR's EHDS mappings still fit the Xt-EHR logical models? (#1386)

ADR-116 takes the freshEHR/Nictiz European Patient Summary templates and
mappings as the baseline for an openEHR source. freshEHR mapped them to the
Xt-EHR EHDS Logical Information Models 0.2.1, the first preview
(2025-10-10). Xt-EHR released 1.0.0 on 2026-04-13, and the draft Art. 15
implementing act names its models (Annex IV: EHDSPatientSummary).

This script reads every `mapTargetFhirPath` annotation in freshEHR's EHDS
templates and checks each against both releases:

- valid: the element is in 0.2.1 and in 1.0.0.
- moved: gone from 1.0.0, with a successor there (renamed model, renamed
  element, or an element that took over its meaning). The successors are our
  reading of the 1.0.0 definitions, listed in SUCCESSORS and RULES below;
  Xt-EHR publishes no element-level change log.
- removed: gone from 1.0.0 with no successor.
- not in 0.2.1: the annotation names no element of the version it was
  written for.

For the valid ones it reports cardinality and binding changes. Then it lists
what 1.0.0 obliges a producer to be able to populate (the `*Obligations`
profiles, `SHALL:able-to-populate`) in the models freshEHR maps, and which
of those no annotation covers.

    python3 scripts/openehr/xtehr_drift.py

Downloads go to ~/.cache/mvhd/xtehr (MVHD_CACHE overrides it). Inputs are
pinned: freshEHR's commit and the sha256 of each Xt-EHR package. The report
goes to scripts/openehr/report/xtehr-drift.{json,md}.
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import sys
import tarfile
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "report"

FRESHEHR_REPO = "freshehr/EHDS"
FRESHEHR_COMMIT = "1a38396ecfeb058cd08a4e1cfe01502b4082fa3e"
XTEHR_BASE = "https://www.xt-ehr.eu/fhir/models"
MAPPED = "0.2.1"
CURRENT = "1.0.0"
PACKAGES = {
    "0.2.1": "5d9a1298f484e76e77d6b6463f11291bd6297414f924710b4df0f41c0aa9b406",
    "1.0.0": "a4853e58a869468464847e2eafa50fb07349e6da1e99456a0d93aae27848e1f8",
}
PRODUCER = "https://www.xt-ehr.eu/specifications/fhir/actor-producer"
OBLIGATION = "http://hl7.org/fhir/StructureDefinition/obligation"

# Models 1.0.0 renamed.
MODEL_RENAMES = {
    "EHDSDosaging": "EHDSDosage",
    "EHDSMedicationStatement": "EHDSMedicationUse",
}

# Prefix rewrites, applied after the model rename, first match wins.
RULES = [
    ("EHDSDosage.timing.repeat.", "EHDSDosage.dosageDetails.repeat."),
    ("EHDSDosage.", "EHDSDosage.dosageDetails."),
]

# Elements 1.0.0 renamed, merged or dropped, read from the 1.0.0 short
# definitions. None: no element in 1.0.0 carries it; the note says what is
# closest.
SUCCESSORS: dict[str, tuple[str | None, str]] = {
    "EHDSAllergyIntolerance.description": (
        "EHDSAllergyIntolerance.note",
        "free text moved to note",
    ),
    "EHDSAllergyIntolerance.reaction.date": (
        "EHDSAllergyIntolerance.reaction.onset",
        "renamed",
    ),
    "EHDSAllergyIntolerance.status": (
        "EHDSAllergyIntolerance.header.status",
        "the header's status (1..1) now carries the clinical status",
    ),
    "EHDSAllergyIntolerance.typeOfPropensity": (
        None,
        "allergy or intolerance is no longer a separate element",
    ),
    "EHDSCondition.problemStatus": (
        "EHDSCondition.header.status",
        "the header's status (1..1) now carries the clinical status",
    ),
    "EHDSDevice.identifier": (
        "EHDSDevice.instanceIdentifier",
        "split into instanceIdentifier and udi",
    ),
    "EHDSDeviceUse.startDate": (
        "EHDSDeviceUse.periodOfUse",
        "start and end merged into one period",
    ),
    "EHDSDeviceUse.endDate": (
        "EHDSDeviceUse.periodOfUse",
        "start and end merged into one period",
    ),
    "EHDSMedication.packSize": (
        "EHDSMedication.item.amount",
        "the items' combined amount is the package size",
    ),
    "EHDSMedication.identifyingCode.identifyingCodeCodeableConcept": (
        "EHDSMedication.identifyingCode[x]",
        "the choice element, written as a slice name",
    ),
    "EHDSMedicationDispense.comment": ("EHDSMedicationDispense.note", "renamed"),
    "EHDSMedicationDispense.substitution.substitutionOccurred": (
        "EHDSMedicationDispense.substitutionOccurred",
        "moved up out of substitution",
    ),
    "EHDSMedicationDispense.substitution.reason": (
        None,
        "the dispense no longer records why it substituted",
    ),
    "EHDSMedicationPrescription.prescriptionItem.comment": (
        "EHDSMedicationPrescription.prescriptionItem.note",
        "renamed",
    ),
    "EHDSMedicationPrescription.prescriptionItem.preparationInstructions": (
        None,
        "no preparation instructions in 1.0.0",
    ),
    "EHDSProcedure.date[x]": ("EHDSProcedure.procedureDate[x]", "renamed"),
    "EHDSMedicationStatement.medicationReason": (
        "EHDSMedicationUse.reason[x]",
        "renamed",
    ),
    "EHDSDosaging.text": (
        "EHDSDosage.renderedDosageInstruction",
        "free text dosage is now the rendered instruction",
    ),
    "EHDSDosaging.asNeededFor": (
        None,
        "only asNeeded remains; the coded reason is gone",
    ),
    "EHDSDosaging.timing": (
        "EHDSDosage.dosageDetails.repeat",
        "timing flattened into repeat",
    ),
    "EHDSDosaging.timing.event": (
        None,
        "no exact administration times in 1.0.0; repeat.timeOfDay is the closest",
    ),
    "EHDSDosaging.timing.repeat.eventTime.offset": (
        None,
        "eventTime is a single element in 1.0.0",
    ),
    "EHDSDosaging.timing.repeat.eventTime.when": (
        "EHDSDosage.dosageDetails.repeat.eventTime",
        "eventTime is a single element in 1.0.0",
    ),
}


# Pure functions ------------------------------------------------------------


def mapped_paths(templates: dict[str, object]) -> dict[str, dict]:
    """Every EHDS logical-model path an annotation names, with its templates.

    `templates` maps a template file name to its parsed JSON. Paths rooted
    in a FHIR resource (freshEHR's EPS mappings) are left out: only the
    EHDS* models are Xt-EHR's.
    """
    found: dict[str, dict] = {}

    def walk(node: object, name: str) -> None:
        if isinstance(node, dict):
            path = node.get("mapTargetFhirPath")
            if isinstance(path, str) and path.strip().startswith("EHDS"):
                entry = found.setdefault(
                    path.strip(), {"templates": set(), "cardinality": set()}
                )
                entry["templates"].add(name)
                if node.get("mapTargetCardinality"):
                    entry["cardinality"].add(str(node["mapTargetCardinality"]))
            for value in node.values():
                walk(value, name)
        elif isinstance(node, list):
            for value in node:
                walk(value, name)

    for name, doc in templates.items():
        walk(doc, name)
    return {
        p: {
            "templates": sorted(e["templates"]),
            "cardinality": sorted(e["cardinality"]),
        }
        for p, e in sorted(found.items())
    }


def model_elements(definitions: list[dict]) -> dict[str, dict[str, dict]]:
    """The logical models of a package: model name to path to element facts."""
    models: dict[str, dict[str, dict]] = {}
    for sd in definitions:
        if sd.get("kind") != "logical" or sd.get("derivation") == "constraint":
            continue
        elements = {}
        for e in sd.get("snapshot", {}).get("element", []):
            elements[e["path"]] = {
                "cardinality": f"{e.get('min')}..{e.get('max')}",
                "binding": (e.get("binding") or {}).get("valueSet", ""),
                "types": sorted(t.get("code", "") for t in e.get("type", [])),
            }
        models[sd["name"]] = elements
    return models


def producer_obligations(definitions: list[dict]) -> dict[str, list[str]]:
    """Per model, the paths a producer SHALL be able to populate in 1.0.0.

    Read from the `<Model>Obligations` profiles; the laboratory ones
    (`<Model>LaboratoryObligations`) are another context and left out.
    """
    out: dict[str, list[str]] = {}
    for sd in definitions:
        name = sd.get("name", "")
        if not name.endswith("Obligations") or name.endswith("LaboratoryObligations"):
            continue
        model = name[: -len("Obligations")]
        paths = []
        for e in sd.get("differential", {}).get("element", []):
            for ext in e.get("extension", []):
                if ext.get("url") != OBLIGATION:
                    continue
                parts = {x.get("url"): x for x in ext.get("extension", [])}
                code = (parts.get("code") or {}).get("valueCode", "")
                actor = (parts.get("actor") or {}).get("valueCanonical", "")
                if actor == PRODUCER and code.startswith("SHALL:") and "populate" in code:
                    paths.append(e["path"])
                    break
        out[model] = sorted(set(paths))
    return out


def model_of(path: str) -> str:
    return path.split(".", 1)[0]


def successor(path: str, current: dict[str, dict[str, dict]]) -> tuple[str | None, str]:
    """Where a 0.2.1 path went in 1.0.0, and why we think so."""
    if path in SUCCESSORS:
        return SUCCESSORS[path]
    model = model_of(path)
    renamed = MODEL_RENAMES.get(model)
    if renamed is None:
        return None, "no successor found"
    candidate = renamed + path[len(model) :]
    note = f"model renamed to {renamed}"
    for old, new in RULES:
        if candidate.startswith(old) and candidate not in current.get(renamed, {}):
            candidate = new + candidate[len(old) :]
            break
    if candidate in current.get(renamed, {}):
        return candidate, note
    return None, note + "; no element of that name"


def classify(
    mapped: dict[str, dict],
    old: dict[str, dict[str, dict]],
    new: dict[str, dict[str, dict]],
) -> list[dict]:
    rows = []
    for path, facts in mapped.items():
        model = model_of(path)
        in_old = path in old.get(model, {})
        in_new = path in new.get(model, {})
        row = {"path": path, "templates": facts["templates"]}
        if in_old and in_new:
            row["status"] = "valid"
            a, b = old[model][path], new[model][path]
            changes = {
                k: [a[k], b[k]]
                for k in ("cardinality", "binding", "types")
                if a[k] != b[k]
            }
            if changes:
                row["changes"] = changes
        else:
            target, note = successor(path, new)
            if target and target in new.get(model_of(target), {}):
                row["status"] = "moved" if in_old else "not in 0.2.1"
                row["successor"] = target
            else:
                row["status"] = "removed" if in_old else "not in 0.2.1"
            row["note"] = note
        rows.append(row)
    return rows


def coverage(
    rows: list[dict],
    obligations: dict[str, list[str]],
    current: dict[str, dict[str, dict]],
) -> dict[str, dict]:
    """Per 1.0.0 model freshEHR maps: obliged paths with no annotation.

    An annotation covers an obliged path when its own path, or its
    successor, is that path or lies below it. A path whose type is another
    model freshEHR maps (the patient summary's `problems.problem` is an
    EHDSCondition) is covered too: freshEHR embeds that model's template.
    Not in the header, where author[x] may be a device. `header.*` is
    counted apart: freshEHR maps no header element itself.
    """
    reached: dict[str, set[str]] = {}
    for row in rows:
        target = row["path"] if row["status"] == "valid" else row.get("successor")
        if not target:
            continue
        reached.setdefault(model_of(target), set()).add(target)
    out = {}
    for model in sorted(reached):
        obliged = obligations.get(model)
        if obliged is None:
            continue
        hit = reached[model]

        def covered(p: str) -> bool:
            if any(h == p or h.startswith(p + ".") for h in hit):
                return True
            if ".header" in p:
                # header.author[x] may be an EHDSDevice: no section slot.
                return False
            types = current.get(model, {}).get(p, {}).get("types", [])
            return any(t.rsplit("/", 1)[-1] in reached for t in types)

        body = [p for p in obliged if p != model and ".header" not in p]
        header = [p for p in obliged if ".header" in p]
        out[model] = {
            "obliged": len(body),
            "covered": sum(1 for p in body if covered(p)),
            "missing": [p for p in body if not covered(p)],
            "header": len(header),
            "headerCovered": sum(1 for p in header if covered(p)),
        }
    return out


def summary(rows: list[dict]) -> dict[str, int]:
    out = {"mapped": len(rows)}
    for status in ("valid", "moved", "removed", "not in 0.2.1"):
        out[status] = sum(1 for r in rows if r["status"] == status)
    out["valid with changes"] = sum(1 for r in rows if r.get("changes"))
    return out


def markdown(report: dict) -> str:
    s = report["summary"]
    lines = [
        "# freshEHR's EHDS mappings against Xt-EHR 1.0.0",
        "",
        "Generated by `scripts/openehr/xtehr_drift.py` (#1386). Do not edit.",
        "",
        f"freshEHR's templates ([{FRESHEHR_REPO}](https://github.com/{FRESHEHR_REPO}/tree/{FRESHEHR_COMMIT}),"
        f" commit `{FRESHEHR_COMMIT[:8]}`) annotate each element with the Xt-EHR logical model path it maps to."
        f" They were written for [{MAPPED}]({XTEHR_BASE}/{MAPPED}/), the first preview."
        f" This checks every annotation against [{CURRENT}]({XTEHR_BASE}/{CURRENT}/), the release.",
        "",
        "| Mapped paths | Valid | Moved | Removed | Not in 0.2.1 | Valid, but changed |",
        "| ---: | ---: | ---: | ---: | ---: | ---: |",
        f"| {s['mapped']} | {s['valid']} | {s['moved']} | {s['removed']} | {s['not in 0.2.1']} | {s['valid with changes']} |",
        "",
        "Successors are our reading of the 1.0.0 definitions: Xt-EHR publishes no element-level change log.",
        "",
    ]
    for status, title in (
        ("removed", "Removed in 1.0.0, no successor"),
        ("moved", "Moved in 1.0.0"),
        ("not in 0.2.1", "Not in 0.2.1 either"),
    ):
        part = [r for r in report["paths"] if r["status"] == status]
        if not part:
            continue
        lines += [f"## {title}", "", "| Path | 1.0.0 | Note |", "| --- | --- | --- |"]
        for r in part:
            lines.append(f"| `{r['path']}` | {('`' + r['successor'] + '`') if r.get('successor') else 'none'} | {r['note']} |")
        lines.append("")
    changed = [r for r in report["paths"] if r.get("changes")]
    if changed:
        lines += ["## Valid, but changed", "", "| Path | What | 0.2.1 | 1.0.0 |", "| --- | --- | --- | --- |"]
        for r in changed:
            for what, (a, b) in r["changes"].items():
                a = ", ".join(a) if isinstance(a, list) else a
                b = ", ".join(b) if isinstance(b, list) else b
                lines.append(f"| `{r['path']}` | {what} | {a or 'none'} | {b or 'none'} |")
        lines.append("")
    lines += [
        "## What 1.0.0 obliges a producer to populate",
        "",
        "From the `*Obligations` profiles (`SHALL:able-to-populate` for the producer), in the models freshEHR maps."
        " An element whose type is a model freshEHR maps counts as covered."
        " Header elements are counted apart: freshEHR maps none itself, only the statuses that moved there.",
        "",
        "| Model | Obliged | Covered | Header obliged | Header covered |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for model, c in report["coverage"].items():
        lines.append(f"| {model} | {c['obliged']} | {c['covered']} | {c['header']} | {c['headerCovered']} |")
    lines.append("")
    for model, c in report["coverage"].items():
        if c["missing"]:
            lines.append(f"- {model}: " + ", ".join(f"`{p.split('.', 1)[1]}`" for p in c["missing"]))
    lines.append("")
    return "\n".join(lines)


# I/O -----------------------------------------------------------------------


def cache_dir() -> Path:
    root = Path(os.environ.get("MVHD_CACHE") or Path.home() / ".cache" / "mvhd")
    path = root / "xtehr"
    path.mkdir(parents=True, exist_ok=True)
    return path


def fetch(url: str, dest: Path) -> bytes:
    if not dest.exists():
        req = urllib.request.Request(url, headers={"User-Agent": "mvhd-xtehr-drift"})
        with urllib.request.urlopen(req, timeout=60) as r:
            dest.write_bytes(r.read())
    return dest.read_bytes()


def package(version: str) -> list[dict]:
    data = fetch(f"{XTEHR_BASE}/{version}/package.tgz", cache_dir() / f"xtehr-{version}.tgz")
    digest = hashlib.sha256(data).hexdigest()
    if PACKAGES[version] != digest:
        raise SystemExit(f"Xt-EHR {version} package changed: sha256 {digest}")
    out = []
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        for m in tar.getmembers():
            if m.isfile() and Path(m.name).name.startswith("StructureDefinition-") and m.name.endswith(".json"):
                f = tar.extractfile(m)
                if f:
                    out.append(json.loads(f.read()))
    return out


def templates() -> dict[str, object]:
    tree_url = f"https://api.github.com/repos/{FRESHEHR_REPO}/git/trees/{FRESHEHR_COMMIT}?recursive=1"
    tree = json.loads(fetch(tree_url, cache_dir() / f"freshehr-{FRESHEHR_COMMIT[:8]}-tree.json"))
    out = {}
    for item in tree["tree"]:
        path = item["path"]
        name = Path(path).name
        if item["type"] != "blob" or not (name.startswith("EHDS ") and name.endswith(".t.json")):
            continue
        raw = f"https://raw.githubusercontent.com/{FRESHEHR_REPO}/{FRESHEHR_COMMIT}/" + urllib.parse.quote(path)
        safe = path.replace("/", "__")
        data = fetch(raw, cache_dir() / f"freshehr-{FRESHEHR_COMMIT[:8]}-{safe}")
        out[path] = json.loads(data.decode("utf-8-sig"))
    return out


def run() -> dict:
    old_defs, new_defs = package(MAPPED), package(CURRENT)
    mapped = mapped_paths(templates())
    current = model_elements(new_defs)
    rows = classify(mapped, model_elements(old_defs), current)
    return {
        "freshehr": {"repo": FRESHEHR_REPO, "commit": FRESHEHR_COMMIT},
        "xtehr": {"mapped": MAPPED, "current": CURRENT, "base": XTEHR_BASE},
        "summary": summary(rows),
        "paths": rows,
        "coverage": coverage(rows, producer_obligations(new_defs), current),
    }


def main() -> int:
    report = run()
    (OUT / "xtehr-drift.json").write_text(json.dumps(report, indent=2) + "\n")
    (OUT / "xtehr-drift.md").write_text(markdown(report))
    s = report["summary"]
    print(
        f"{s['mapped']} mapped paths: {s['valid']} valid, {s['moved']} moved, "
        f"{s['removed']} removed, {s['not in 0.2.1']} not in 0.2.1"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
