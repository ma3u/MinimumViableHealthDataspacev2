# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Diff two OMOP CDM exports table by table (#1432, Stage 2 of discussion #1428).

    python3 scripts/fhir-omop/compare.py --left DIR --right DIR [--out report.json] [--strict]

Each directory holds one CSV per CDM table (person.csv, measurement.csv, ...),
keyed by the ADR-098 integer of the FHIR record the row came from: the hub's
graph export on one side, the IG's StructureMaps (normalised by cdm.py) on the
other. For each table the report counts the rows on each side, the rows only
one side has, and per compared column (cdm.TABLES) the matched rows whose
values differ, with a few examples.

Report-only by default, like the draft IGs of scripts/eehrxf (#1172): every
difference is written down and the exit code is 0. --strict exits 1 when any
table differs, for a run that means to gate.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

from cdm import TABLES, Tables, read_tables  # noqa: E402

EXAMPLES = 5


def _same(column: str, a: str, b: str) -> bool:
    a, b = (a or "").strip(), (b or "").strip()
    if column.endswith("_date"):
        return a[:10] == b[:10]
    if a == b:
        return True
    try:
        return abs(float(a) - float(b)) < 1e-9
    except ValueError:
        return False


def compare_table(table: str, left: list[dict[str, str]], right: list[dict[str, str]]) -> dict[str, Any]:
    spec = TABLES.get(table, {"key": None, "compare": []})
    key = spec["key"]
    result: dict[str, Any] = {"left": len(left), "right": len(right)}
    if key is None:
        result["note"] = "not a table the comparison knows; counted only"
        return result

    lmap = {r.get(key, ""): r for r in left}
    rmap = {r.get(key, ""): r for r in right}
    only_left = sorted(set(lmap) - set(rmap))
    only_right = sorted(set(rmap) - set(lmap))
    matched = sorted(set(lmap) & set(rmap))

    differences: dict[str, dict[str, Any]] = {}
    agreeing = 0
    for k in matched:
        clean = True
        for col in spec["compare"]:
            a, b = lmap[k].get(col, ""), rmap[k].get(col, "")
            if col.endswith("_concept_id") and not (a.strip().isdigit() and b.strip().isdigit()):
                continue
            if col.endswith("_concept_id") and "0" in (a.strip(), b.strip()):
                # 0 is "no standard concept yet" (ADR-103): nothing to compare.
                continue
            if not _same(col, a, b):
                clean = False
                d = differences.setdefault(col, {"count": 0, "examples": []})
                d["count"] += 1
                if len(d["examples"]) < EXAMPLES:
                    d["examples"].append({key: k, "left": a, "right": b})
        agreeing += clean

    total = len(set(lmap) | set(rmap))
    def filled(rows: list[dict[str, str]]) -> set[str]:
        # A concept id of 0 is "no concept" (ADR-103): not a filled column.
        return {
            c
            for r in rows
            for c, v in r.items()
            if v not in ("", None) and not (c.endswith("_concept_id") and v.strip() == "0")
        }

    lcols, rcols = filled(left), filled(right)
    result.update(
        {
            # CDM columns only one side fills: coverage, not disagreement.
            "columnsOnlyLeft": sorted(lcols - rcols) if left and right else [],
            "columnsOnlyRight": sorted(rcols - lcols) if left and right else [],
            "matched": len(matched),
            "agreeing": agreeing,
            "onlyLeft": {"count": len(only_left), "examples": only_left[:EXAMPLES]},
            "onlyRight": {"count": len(only_right), "examples": only_right[:EXAMPLES]},
            "differences": differences,
            "agreement": round(agreeing / total, 4) if total else 1.0,
        }
    )
    return result


def compare(left: Tables, right: Tables, labels: tuple[str, str] = ("left", "right")) -> dict[str, Any]:
    tables = {t: compare_table(t, left.get(t, []), right.get(t, [])) for t in sorted(set(left) | set(right))}
    differing = [
        t
        for t, r in tables.items()
        if r.get("differences") or r.get("onlyLeft", {}).get("count") or r.get("onlyRight", {}).get("count")
    ]
    return {
        "left": labels[0],
        "right": labels[1],
        "tables": tables,
        "summary": {"tables": len(tables), "differing": differing},
    }


def render(report: dict[str, Any]) -> str:
    lines = [f"{'table':<22}{report['left']:>8}{report['right']:>8}{'matched':>9}{'agree':>8}  differences"]
    for t, r in report["tables"].items():
        diffs = ", ".join(f"{c} {d['count']}" for c, d in r.get("differences", {}).items())
        extra = []
        if r.get("onlyLeft", {}).get("count"):
            extra.append(f"only {report['left']} {r['onlyLeft']['count']}")
        if r.get("onlyRight", {}).get("count"):
            extra.append(f"only {report['right']} {r['onlyRight']['count']}")
        detail = "; ".join(x for x in [diffs, *extra] if x) or "none"
        agree = f"{r['agreement']:.0%}" if "agreement" in r else "-"
        lines.append(f"{t:<22}{r['left']:>8}{r['right']:>8}{r.get('matched', 0):>9}{agree:>8}  {detail}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--left", type=Path, required=True, help="CDM CSV directory, the hub's graph export")
    ap.add_argument("--right", type=Path, required=True, help="CDM CSV directory, the IG's output")
    ap.add_argument("--left-label", default="graph")
    ap.add_argument("--right-label", default="ig")
    ap.add_argument("--out", type=Path, help="write the JSON report here")
    ap.add_argument("--strict", action="store_true", help="exit 1 when any table differs")
    args = ap.parse_args(argv)

    for d in (args.left, args.right):
        if not d.is_dir():
            print(f"compare: {d} is not a directory", file=sys.stderr)
            return 2
    report = compare(read_tables(args.left), read_tables(args.right), (args.left_label, args.right_label))
    print(render(report))
    if args.out:
        args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        print(f"report: {args.out}")
    return 1 if args.strict and report["summary"]["differing"] else 0


if __name__ == "__main__":
    sys.exit(main())
