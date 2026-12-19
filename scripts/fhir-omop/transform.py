# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Run the FHIR to OMOP IG's R4 StructureMaps on FHIR Bundles (#1432, step 2).

    python3 scripts/fhir-omop/transform.py --matchbox http://localhost:8097/matchboxv3/fhir \
        --out scripts/fhir-omop/out/ig scripts/eehrxf/samples/synthea-sample.json

Each resource of each Bundle goes to the map ig.json routes it to, through
Matchbox's POST StructureMap/$transform?source=<map url>. What the map returns
is normalised by cdm.py into keyed CDM rows (ADR-098), one CSV per table under
--out, next to run.json: per map how many resources were sent, how many came
back with rows, empty or as an error, the first errors, and every note the
normalisation made. Resources no map takes are counted by type with the reason
from ig.json.

Matchbox runs from docker-compose.omop.yml, or any Matchbox with
hl7.fhir.uv.omop#2.0.0 installed. Standard library only.
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from pathlib import Path
from typing import Any, Callable

sys.path.insert(0, str(Path(__file__).resolve().parent))

import cdm  # noqa: E402
import ig  # noqa: E402

Post = Callable[[str, dict[str, Any]], tuple[int, Any]]
ERRORS_KEPT = 5


def http_post(base: str, timeout: float = 60) -> Post:
    """POST a resource to <base>/StructureMap/$transform?source=<map url>."""

    def post(map_url: str, resource: dict[str, Any]) -> tuple[int, Any]:
        url = f"{base.rstrip('/')}/StructureMap/$transform?source={urllib.parse.quote(map_url, safe='')}"
        req = urllib.request.Request(
            url,
            data=json.dumps(resource).encode(),
            method="POST",
            headers={"Content-Type": "application/fhir+json", "Accept": "application/fhir+json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                body = resp.read().decode("utf-8")
                return resp.status, json.loads(body) if body.strip() else None
        except urllib.error.HTTPError as err:
            body = err.read().decode("utf-8", "replace")
            try:
                return err.code, json.loads(body)
            except json.JSONDecodeError:
                return err.code, body
        except (urllib.error.URLError, TimeoutError) as err:
            return 0, str(err)

    return post


# --adapt: changes to the input that let the maps run on data they otherwise
# refuse. Each is a finding about the maps (ig.json, findings), and a run with
# any of them is labelled adapted in run.json, never presented as the IG's
# output on the data as received.
ADAPTATIONS = ("keys", "dates")

# Fields whose dateTime a map casts to 'date', which fails on a value with a
# time ("DateType does not support SECOND precision"), measured 2026-12-19.
DATE_FIELDS = {
    "Condition": ["onsetDateTime", "abatementDateTime", "recordedDate"],
    "Procedure": ["performedDateTime", "performedPeriod.start", "performedPeriod.end"],
    "MedicationStatement": ["effectiveDateTime", "effectivePeriod.start", "effectivePeriod.end"],
}

REFERENCE_FIELDS = {"subject": "Patient", "patient": "Patient", "encounter": "Encounter"}


def _bare_id(reference: str) -> str:
    if reference.startswith("urn:uuid:"):
        return reference[len("urn:uuid:") :]
    return reference.rsplit("/", 1)[-1]


def adapt(resource: dict[str, Any], what: tuple[str, ...], key_map: dict[str, int] | None = None) -> dict[str, Any]:
    """A copy of resource with the adaptations applied.

    keys: the identifier the maps cast to an integer becomes the int32
    surrogate of the resource's ADR-098 key, and a subject, patient or
    encounter reference becomes '<Type>/<surrogate>', so the maps' integer
    casts succeed; key_map collects surrogate to ADR-098 key for the way back.
    dates: the date fields above keep their date.
    """
    out = json.loads(json.dumps(resource))
    rtype, rid = out["resourceType"], out.get("id", "")
    key_map = key_map if key_map is not None else {}

    def surrogate(reference: str) -> str:
        short = str(cdm.int32_surrogate(reference))
        key_map[short] = cdm.cdm_id(reference)
        return short

    if "keys" in what:
        out["identifier"] = [
            {"system": "https://ehds.mabu.red/fhir/omop-key", "value": surrogate(f"{rtype}/{rid}")}
        ]
        for field, target in REFERENCE_FIELDS.items():
            ref = (out.get(field) or {}).get("reference") if isinstance(out.get(field), dict) else None
            if ref:
                out[field]["reference"] = f"{target}/{surrogate(f'{target}/{_bare_id(ref)}')}"
        # MeasurementMapV4 casts performer to provider_id, an integer too.
        for performer in out.get("performer") or []:
            ref = performer.get("reference") if isinstance(performer, dict) else None
            if ref and "/" in ref:
                ptype = ref.split("/")[-2]
                performer["reference"] = f"{ptype}/{surrogate(f'{ptype}/{_bare_id(ref)}')}"
    if "dates" in what:
        for path in DATE_FIELDS.get(rtype, []):
            head, _, tail = path.partition(".")
            holder, key = (out.get(head), tail) if tail else (out, head)
            if isinstance(holder, dict) and isinstance(holder.get(key), str):
                holder[key] = holder[key][:10]
    return out


def resources_of(bundle: dict[str, Any]) -> list[dict[str, Any]]:
    # The Klarbefund golden fixtures wrap their Bundle: {"bundle": {...}, ...}.
    if "resourceType" not in bundle and isinstance(bundle.get("bundle"), dict):
        bundle = bundle["bundle"]
    if bundle.get("resourceType") != "Bundle":
        return [bundle]
    return [e["resource"] for e in bundle.get("entry", []) if isinstance(e.get("resource"), dict)]


def _issue_text(body: Any) -> str:
    if isinstance(body, dict) and body.get("resourceType") == "OperationOutcome":
        return "; ".join(
            (i.get("diagnostics") or (i.get("details") or {}).get("text") or i.get("code") or "")
            for i in body.get("issue", [])
        )[:400]
    return str(body)[:400]


def _has_rows(output: Any) -> bool:
    if not isinstance(output, dict):
        return False
    return any(
        k != "resourceType" and v not in (None, "", [], {}) for k, v in output.items()
    )


def run(
    resources: list[dict[str, Any]],
    post: Post,
    manifest: dict[str, Any] | None = None,
    adaptations: tuple[str, ...] = (),
) -> tuple[cdm.Tables, dict[str, Any]]:
    manifest = manifest or ig.load_manifest()
    key_map: dict[str, int] | None = {} if "keys" in adaptations else None
    tables: cdm.Tables = {}
    per_map: dict[str, dict[str, Any]] = {}
    unmapped: Counter[str] = Counter()
    notes: Counter[str] = Counter()

    for resource in resources:
        name = ig.route(resource, manifest)
        if name is None:
            unmapped[resource.get("resourceType", "?")] += 1
            continue
        spec = manifest["maps"][name]
        stat = per_map.setdefault(name, {"sent": 0, "rows": 0, "empty": 0, "errors": 0, "firstErrors": []})
        stat["sent"] += 1
        status, body = post(spec["url"], adapt(resource, adaptations, key_map) if adaptations else resource)
        if status != 200:
            stat["errors"] += 1
            if len(stat["firstErrors"]) < ERRORS_KEPT:
                stat["firstErrors"].append(f"{resource['resourceType']}/{resource.get('id')}: HTTP {status}: {_issue_text(body)}")
            continue
        if not _has_rows(body):
            stat["empty"] += 1
            continue
        rows, row_notes = cdm.normalise_ig_output(
            resource, body, spec["table"], spec.get("componentCodes", ()), key_map=key_map
        )
        cdm.merge(tables, rows)
        stat["rows"] += sum(len(v) for v in rows.values())
        for n in row_notes:
            # Notes name values; count them by their shape, not by patient.
            notes[n.split(":")[0] + ": " + n.rsplit(", ", 1)[-1].split(" is ")[-1]] += 1

    summary = {
        "package": f"{manifest['package']['name']}#{manifest['package']['version']}",
        "resources": len(resources),
        "adapted": list(adaptations),
        "maps": per_map,
        "unmapped": {
            t: {"count": c, "reason": ig.unmapped_reason({"resourceType": t}, manifest)}
            for t, c in sorted(unmapped.items())
        },
        "notes": dict(sorted(notes.items())),
    }
    return tables, summary


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("bundles", nargs="+", type=Path, help="FHIR Bundle or resource JSON files")
    ap.add_argument("--matchbox", required=True, help="Matchbox FHIR base, e.g. http://localhost:8097/matchboxv3/fhir")
    ap.add_argument("--out", type=Path, required=True, help="directory for <table>.csv and run.json")
    ap.add_argument(
        "--adapt",
        default="",
        help=f"comma-separated input adaptations, any of {', '.join(ADAPTATIONS)}; the run is labelled adapted",
    )
    args = ap.parse_args(argv)
    adaptations = tuple(a for a in args.adapt.split(",") if a)
    unknown = set(adaptations) - set(ADAPTATIONS)
    if unknown:
        ap.error(f"unknown adaptation {sorted(unknown)}")

    resources: list[dict[str, Any]] = []
    for path in args.bundles:
        resources += resources_of(json.loads(path.read_text(encoding="utf-8")))
    tables, summary = run(resources, http_post(args.matchbox), adaptations=adaptations)
    cdm.write_tables(args.out, tables)
    (args.out / "run.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")

    label = f", adapted: {', '.join(adaptations)}" if adaptations else ", as received"
    print(f"{summary['resources']} resources, {summary['package']}{label}")
    for name, s in summary["maps"].items():
        print(f"  {name:<30} sent {s['sent']:>4}  rows {s['rows']:>4}  empty {s['empty']:>4}  errors {s['errors']:>4}")
    for t, u in summary["unmapped"].items():
        print(f"  unmapped {t}: {u['count']}")
    print(f"written: {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
