# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""The FHIR to OMOP IG the hub tests against (#1432): its manifest and routing.

ig.json pins hl7.fhir.uv.omop by version and sha256 and says which of its R4
StructureMaps (the ones ending in V4) a FHIR resource goes to. This module
reads that file and answers two questions:

- route(resource): which map, if any, a resource is sent to, by the same
  resource type, category and code tests the maps' own where clauses make;
- verify_package(tgz): whether a downloaded package is the pinned one and
  still has every map ig.json names, and whether the findings ig.json records
  about the maps still hold.

    python3 scripts/fhir-omop/ig.py verify path/to/package.tgz

Standard library only, like scripts/eehrxf.
"""

from __future__ import annotations

import hashlib
import json
import sys
import tarfile
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
MANIFEST = HERE / "ig.json"


def load_manifest(path: Path = MANIFEST) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def _codes(resource: dict[str, Any], field: str) -> set[str]:
    """Every coding.code under resource[field], a CodeableConcept or a list of them."""
    value = resource.get(field)
    concepts = value if isinstance(value, list) else [value] if value else []
    return {
        c.get("code")
        for cc in concepts
        if isinstance(cc, dict)
        for c in cc.get("coding", [])
        if isinstance(c, dict) and c.get("code")
    }


def route(resource: dict[str, Any], manifest: dict[str, Any] | None = None) -> str | None:
    """The name of the map a resource goes to, or None when no rule matches."""
    manifest = manifest or load_manifest()
    rtype = resource.get("resourceType")
    categories = _codes(resource, "category")
    codes = _codes(resource, "code")
    for rule in manifest["routing"]["rules"]:
        if rule["resourceType"] != rtype:
            continue
        if "category" in rule and not categories & set(rule["category"]):
            continue
        if "codes" in rule and not codes & set(rule["codes"]):
            continue
        if "notCodes" in rule and codes & set(rule["notCodes"]):
            continue
        return rule["map"]
    return None


def unmapped_reason(resource: dict[str, Any], manifest: dict[str, Any] | None = None) -> str:
    manifest = manifest or load_manifest()
    return manifest["routing"]["unmapped"].get(
        resource.get("resourceType", ""), "No map in the IG for this resource type."
    )


def _read_package(tgz: Path) -> dict[str, dict[str, Any]]:
    """The JSON resources of a FHIR package, by file name under package/."""
    out: dict[str, dict[str, Any]] = {}
    with tarfile.open(tgz, "r:gz") as tar:
        for member in tar.getmembers():
            name = member.name
            if not member.isfile() or not name.startswith("package/") or not name.endswith(".json"):
                continue
            if "/" in name[len("package/") :]:
                continue  # examples and other sub folders
            handle = tar.extractfile(member)
            if handle is None:
                continue
            try:
                out[name[len("package/") :]] = json.loads(handle.read().decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                continue
    return out


def verify_package(tgz: Path, manifest: dict[str, Any] | None = None) -> list[str]:
    """Problems with a downloaded package against ig.json; empty when it matches."""
    manifest = manifest or load_manifest()
    pinned = manifest["package"]
    problems: list[str] = []

    digest = hashlib.sha256(tgz.read_bytes()).hexdigest()
    if digest != pinned["sha256"]:
        problems.append(f"sha256 {digest}, ig.json pins {pinned['sha256']}")

    files = _read_package(tgz)
    meta = files.get("package.json", {})
    for key in ("name", "version"):
        if meta.get(key) != pinned[key]:
            problems.append(f"package.json {key} {meta.get(key)!r}, ig.json pins {pinned[key]!r}")
    if meta.get("fhirVersions") and pinned["fhirVersion"] not in meta["fhirVersions"]:
        problems.append(f"fhirVersions {meta['fhirVersions']}, ig.json says {pinned['fhirVersion']}")

    maps = {
        r.get("url"): r for r in files.values() if r.get("resourceType") == "StructureMap"
    }
    for name, spec in manifest["maps"].items():
        if spec["url"] not in maps:
            problems.append(f"{name}: {spec['url']} is not in the package")

    # A finding ig.json records about the maps that no longer holds is a stale
    # claim: the report would repeat it to readers.
    rs = maps.get("http://hl7.org/fhir/uv/omop/StructureMap/RecordSetMapV4")
    if rs is not None and not any(
        not u.endswith("V4") for u in rs.get("import", [])
    ):
        problems.append("finding recordset-v4-imports-r5 no longer holds: RecordSetMapV4 imports V4 maps")
    return problems


def main(argv: list[str]) -> int:
    if len(argv) != 3 or argv[1] != "verify":
        print(__doc__, file=sys.stderr)
        return 2
    problems = verify_package(Path(argv[2]))
    for p in problems:
        print(f"ig.json: {p}")
    if not problems:
        m = load_manifest()["package"]
        print(f"ig.json: {m['name']}#{m['version']} matches ({len(load_manifest()['maps'])} maps)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
