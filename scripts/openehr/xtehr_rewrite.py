# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Bring freshEHR's EHDS template annotations to Xt-EHR 1.0.0 (#1386).

`xtehr_drift.py` found that freshEHR's templates name the Xt-EHR logical
models 0.2.1, and which of their paths moved in 1.0.0. This script writes
the change: for every annotation whose `mapTargetFhirPath` is valid or has
a successor in 1.0.0 it sets

- `mapTargetFhirPath` to the 1.0.0 path,
- `mapTargetName` to the new element name, when it was the old one,
- `mapTargetCardinality` to the 1.0.0 cardinality, when it was 0.2.1's,
- `mapTargetDefinition` to the 1.0.0 text, when it was 0.2.1's (the
  `definition`, or the `short` where that is what freshEHR copied).

Values freshEHR wrote by hand stay as they are, and so does
`mapTargetBindings`, which is their prose. A path with no successor
(removed) keeps its annotation: dropping a mapping is freshEHR's call, so
the report lists those for them.

Only the changed string values are replaced in the raw text, so a file
keeps the formatting freshEHR's tooling gave it and the patch shows the
annotations and nothing else.

    python3 scripts/openehr/xtehr_rewrite.py [--out DIR]

Writes scripts/openehr/report/freshehr-xtehr-1.0.0.patch (applies with
`git apply` in a checkout of freshEHR's pinned commit) and
scripts/openehr/report/xtehr-rewrite.{json,md}. With --out, also the
rewritten templates. Inputs are the pinned ones of xtehr_drift.py.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import xtehr_drift as drift  # noqa: E402

OUT = drift.OUT
KEYS = ("mapTargetFhirPath", "mapTargetName", "mapTargetCardinality", "mapTargetDefinition")


# Positions of string values -------------------------------------------------


class _Scanner:
    """A JSON reader that keeps where each string value of an object sits.

    `objects` collects, for every object, its string members as
    key -> (start, end, value), start and end being the offsets of the
    quoted literal in the text.
    """

    def __init__(self, text: str) -> None:
        self.s = text
        self.i = 0
        self.objects: list[dict[str, tuple[int, int, str]]] = []
        self._decoder = json.JSONDecoder()

    def ws(self) -> None:
        while self.i < len(self.s) and self.s[self.i] in " \t\r\n":
            self.i += 1

    def string(self) -> tuple[int, int, str]:
        start = self.i
        value, end = json.decoder.scanstring(self.s, self.i + 1)
        self.i = end
        return start, end, value

    def value(self) -> None:
        self.ws()
        c = self.s[self.i]
        if c == "{":
            self.obj()
        elif c == "[":
            self.i += 1
            self.ws()
            if self.s[self.i] == "]":
                self.i += 1
                return
            while True:
                self.value()
                self.ws()
                c = self.s[self.i]
                self.i += 1
                if c == "]":
                    return
                if c != ",":
                    raise ValueError(f"expected , or ] at {self.i - 1}")
        elif c == '"':
            self.string()
        else:
            _, end = self._decoder.raw_decode(self.s, self.i)
            self.i = end

    def obj(self) -> None:
        self.i += 1
        members: dict[str, tuple[int, int, str]] = {}
        self.objects.append(members)
        self.ws()
        if self.s[self.i] == "}":
            self.i += 1
            return
        while True:
            self.ws()
            _, _, key = self.string()
            self.ws()
            if self.s[self.i] != ":":
                raise ValueError(f"expected : at {self.i}")
            self.i += 1
            self.ws()
            if self.s[self.i] == '"':
                members[key] = self.string()
            else:
                self.value()
            self.ws()
            c = self.s[self.i]
            self.i += 1
            if c == "}":
                return
            if c != ",":
                raise ValueError(f"expected , or }} at {self.i - 1}")


def string_members(text: str) -> list[dict[str, tuple[int, int, str]]]:
    scanner = _Scanner(text)
    scanner.value()
    scanner.ws()
    if scanner.i != len(text):
        raise ValueError(f"trailing text at {scanner.i}")
    return scanner.objects


# Pure functions ------------------------------------------------------------


def element_texts(definitions: list[dict]) -> dict[str, dict[str, str]]:
    """Path to the `short` and `definition` of every logical-model element."""
    out: dict[str, dict[str, str]] = {}
    for sd in definitions:
        if sd.get("kind") != "logical" or sd.get("derivation") == "constraint":
            continue
        for e in sd.get("snapshot", {}).get("element", []):
            out[e["path"]] = {
                "short": e.get("short") or "",
                "definition": e.get("definition") or "",
            }
    return out


def element_name(path: str) -> str:
    return path.rsplit(".", 1)[-1]


def _bare(name: str) -> str:
    return name[:-3] if name.endswith("[x]") else name


def new_name(old_path: str, target: str, written: str) -> str | None:
    """The new mapTargetName, when the written one was the old element's."""
    old = element_name(old_path)
    if written == old:
        return element_name(target)
    if written == _bare(old):
        return _bare(element_name(target))
    return None


def plan(
    annotation: dict[str, str],
    old: dict[str, dict[str, dict]],
    new: dict[str, dict[str, dict]],
    old_text: dict[str, dict[str, str]],
    new_text: dict[str, dict[str, str]],
) -> tuple[dict[str, str], dict]:
    """What to change in one annotation, and how its path fared.

    Returns the new values by key (only those that change) and a record
    with the path's status: valid, moved, removed or unknown.
    """
    raw = annotation.get("mapTargetFhirPath", "")
    path = raw.strip()
    record: dict = {"path": path}
    if not path.startswith("EHDS"):
        record["status"] = "not EHDS"
        return {}, record
    model = drift.model_of(path)
    in_old = path in old.get(model, {})
    if path in new.get(model, {}):
        target = path
        record["status"] = "valid"
    else:
        target, note = drift.successor(path, new)
        if not target or target not in new.get(drift.model_of(target), {}):
            record["status"] = "removed" if in_old else "unknown"
            record["note"] = note
            return {}, record
        record["status"] = "moved"
        record["successor"] = target
        record["note"] = note

    changes: dict[str, str] = {}
    if raw != target:
        changes["mapTargetFhirPath"] = target

    name = annotation.get("mapTargetName")
    if name is not None and target != path:
        renamed = new_name(path, target, name)
        if renamed is not None and renamed != name:
            changes["mapTargetName"] = renamed

    card = annotation.get("mapTargetCardinality")
    new_card = new[drift.model_of(target)][target]["cardinality"]
    if card is not None and in_old and card == old[model][path]["cardinality"] and card != new_card:
        changes["mapTargetCardinality"] = new_card

    text = annotation.get("mapTargetDefinition")
    if text is not None and path in old_text and target in new_text:
        for field in ("definition", "short"):
            if text == old_text[path][field]:
                if new_text[target][field] and new_text[target][field] != text:
                    changes["mapTargetDefinition"] = new_text[target][field]
                break
    return changes, record


def rewrite(
    text: str,
    old: dict[str, dict[str, dict]],
    new: dict[str, dict[str, dict]],
    old_text: dict[str, dict[str, str]],
    new_text: dict[str, dict[str, str]],
) -> tuple[str, list[dict]]:
    """The template text with its annotations at 1.0.0, and what changed."""
    edits: list[tuple[int, int, str]] = []
    records = []
    for members in string_members(text):
        if "mapTargetFhirPath" not in members:
            continue
        annotation = {k: v[2] for k, v in members.items()}
        changes, record = plan(annotation, old, new, old_text, new_text)
        if record["status"] == "not EHDS":
            continue
        record["changes"] = {k: [annotation.get(k), v] for k, v in changes.items()}
        records.append(record)
        for key, value in changes.items():
            start, end, _ = members[key]
            edits.append((start, end, json.dumps(value, ensure_ascii=False)))
    for start, end, literal in sorted(edits, reverse=True):
        text = text[:start] + literal + text[end:]
    return text, records


def check(
    mapped: dict[str, dict], new: dict[str, dict[str, dict]]
) -> tuple[dict, list[dict], list[dict]]:
    """The rewritten templates against 1.0.0 alone.

    Every path should name a 1.0.0 element now; those that do not are the
    ones left for freshEHR. A cardinality that differs from 1.0.0's is one
    freshEHR wrote by hand (it narrows or widens the model on purpose, or
    it is out of date): listed, not changed.
    """
    left, differs = [], []
    for path, facts in mapped.items():
        element = new.get(drift.model_of(path), {}).get(path)
        if element is None:
            _, note = drift.successor(path, new)
            left.append({"path": path, "templates": facts["templates"], "note": note})
        elif facts["cardinality"] and facts["cardinality"] != [element["cardinality"]]:
            differs.append(
                {
                    "path": path,
                    "templates": facts["templates"],
                    "written": facts["cardinality"],
                    "model": element["cardinality"],
                }
            )
    result = {
        "mapped": len(mapped),
        "in 1.0.0": len(mapped) - len(left),
        "not in 1.0.0": len(left),
        "cardinality differs": len(differs),
    }
    return result, left, differs


def summarise(per_template: dict[str, list[dict]]) -> dict:
    statuses: dict[str, int] = {}
    keys: dict[str, int] = {k: 0 for k in KEYS}
    for records in per_template.values():
        for r in records:
            statuses[r["status"]] = statuses.get(r["status"], 0) + 1
            for k in r["changes"]:
                keys[k] += 1
    return {
        "annotations": sum(len(r) for r in per_template.values()),
        "templates changed": sum(
            1 for r in per_template.values() if any(x["changes"] for x in r)
        ),
        "by status": dict(sorted(statuses.items())),
        "values changed": keys,
    }


def markdown(report: dict) -> str:
    s = report["summary"]
    after = report["after"]
    f = report["freshehr"]
    lines = [
        "# freshEHR's EHDS templates at Xt-EHR 1.0.0",
        "",
        f"Written by `scripts/openehr/xtehr_rewrite.py` (#1386) from freshEHR "
        f"[`{f['commit'][:8]}`](https://github.com/{f['repo']}/tree/{f['commit']}) "
        f"and the Xt-EHR logical models {report['xtehr']['mapped']} and "
        f"{report['xtehr']['current']}. The change is "
        "[`freshehr-xtehr-1.0.0.patch`](freshehr-xtehr-1.0.0.patch); the paths and "
        "their successors are those of [`xtehr-drift.md`](xtehr-drift.md).",
        "",
        "## Summary",
        "",
        f"- Annotations naming an EHDS model: {s['annotations']}, in "
        f"{len(report['templates'])} templates; {s['templates changed']} templates change.",
        "- Annotations by status: "
        + ", ".join(f"{k} {v}" for k, v in s["by status"].items())
        + ".",
        "- Values changed: "
        + ", ".join(f"`{k}` {v}" for k, v in s["values changed"].items())
        + ".",
        f"- The rewritten templates against 1.0.0: {after['in 1.0.0']} of "
        f"{after['mapped']} distinct paths name a 1.0.0 element; "
        f"{after['not in 1.0.0']} do not (below); {after['cardinality differs']} "
        "carry a cardinality other than the model's.",
        "",
        "Cardinality and definition change only where freshEHR had copied "
        "0.2.1's; a value written by hand stays. `mapTargetBindings` stays.",
        "",
        "## Left for freshEHR",
        "",
        "These paths have no element in 1.0.0. Their annotations are unchanged: "
        "whether to drop the mapping or map the node elsewhere is freshEHR's call.",
        "",
        "| Path | Templates | Closest in 1.0.0 |",
        "| --- | --- | --- |",
    ]
    for row in report["left"]:
        lines.append(
            f"| `{row['path']}` | {', '.join(row['templates'])} | {row['note']} |"
        )
    lines += [
        "",
        "## Cardinality other than the model's",
        "",
    ]
    if report["cardinality differs"]:
        lines += [
            "freshEHR wrote these by hand; the rewrite leaves them. A narrower one "
            "is a template constraint, a wider one breaks the model.",
            "",
            "| Path | Templates | Written | 1.0.0 |",
            "| --- | --- | --- | --- |",
        ]
        for row in report["cardinality differs"]:
            lines.append(
                f"| `{row['path']}` | {', '.join(row['templates'])} | "
                f"{', '.join(row['written'])} | {row['model']} |"
            )
    else:
        lines.append("None: every annotated cardinality is the 1.0.0 model's.")
    lines += [
        "",
        "## Not in the patch",
        "",
        "- The mapping CSVs in `Mappings/` name the same paths. freshEHR generates "
        "them from the templates' Web Template export, so they follow once the "
        "templates are exported again.",
        "- The README says the mappings are to 0.2.1.",
        "- freshEHR edits the templates in a modelling tool. Applied there, the "
        "change survives the next export; applied to the files alone, an export "
        "from an older copy would undo it.",
        "",
        "## Changes per template",
        "",
        "| Template | Annotations | Changed | Paths moved |",
        "| --- | ---: | ---: | ---: |",
    ]
    for name, records in report["templates"].items():
        changed = sum(1 for r in records if r["changes"])
        moved = sum(1 for r in records if r["status"] == "moved")
        lines.append(f"| {name} | {len(records)} | {changed} | {moved} |")
    lines += [
        "",
        "## Moved paths",
        "",
        "| 0.2.1 | 1.0.0 | Why |",
        "| --- | --- | --- |",
    ]
    seen = set()
    for records in report["templates"].values():
        for r in records:
            if r["status"] == "moved" and r["path"] not in seen:
                seen.add(r["path"])
                lines.append(f"| `{r['path']}` | `{r['successor']}` | {r['note']} |")
    lines.append("")
    return "\n".join(lines)


# I/O ----------------------------------------------------------------------


def raw_templates() -> dict[str, str]:
    """freshEHR's EHDS templates at the pinned commit, as text."""
    tree_url = (
        f"https://api.github.com/repos/{drift.FRESHEHR_REPO}/git/trees/"
        f"{drift.FRESHEHR_COMMIT}?recursive=1"
    )
    cache = drift.cache_dir()
    commit = drift.FRESHEHR_COMMIT
    tree = json.loads(drift.fetch(tree_url, cache / f"freshehr-{commit[:8]}-tree.json"))
    out = {}
    for item in tree["tree"]:
        path = item["path"]
        name = Path(path).name
        if item["type"] != "blob" or not (name.startswith("EHDS ") and name.endswith(".t.json")):
            continue
        url = (
            f"https://raw.githubusercontent.com/{drift.FRESHEHR_REPO}/{commit}/"
            + urllib.parse.quote(path)
        )
        safe = path.replace("/", "__")
        out[path] = drift.fetch(url, cache / f"freshehr-{commit[:8]}-{safe}").decode("utf-8")
    return dict(sorted(out.items()))


def git_patch(before: dict[str, str], after: dict[str, str]) -> str:
    """A patch for `git apply` in freshEHR's checkout, made by git itself."""
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)

        def git(*args: str) -> str:
            return subprocess.run(
                ["git", "-c", "core.autocrlf=false", *args],
                cwd=root,
                check=True,
                capture_output=True,
                text=True,
            ).stdout

        git("init", "-q")
        for path, text in before.items():
            (root / path).parent.mkdir(parents=True, exist_ok=True)
            (root / path).write_text(text, encoding="utf-8")
        git("add", "-A")
        for path, text in after.items():
            (root / path).write_text(text, encoding="utf-8")
        return git("diff", "--no-color", "--no-ext-diff", "-U3")


def run(out_dir: Path | None = None) -> dict:
    old_defs, new_defs = drift.package(drift.MAPPED), drift.package(drift.CURRENT)
    old, new = drift.model_elements(old_defs), drift.model_elements(new_defs)
    old_text, new_text = element_texts(old_defs), element_texts(new_defs)

    before = raw_templates()
    after: dict[str, str] = {}
    per_template: dict[str, list[dict]] = {}
    for path, text in before.items():
        rewritten, records = rewrite(text, old, new, old_text, new_text)
        json.loads(rewritten)  # raises if the result no longer parses
        after[path] = rewritten
        if records:
            per_template[path] = records

    # The drift check, run again on the result.
    after_check, left, differs = check(
        drift.mapped_paths({p: json.loads(t) for p, t in after.items()}), new
    )

    if out_dir:
        for path, text in after.items():
            dest = out_dir / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(text, encoding="utf-8")

    return {
        "freshehr": {"repo": drift.FRESHEHR_REPO, "commit": drift.FRESHEHR_COMMIT},
        "xtehr": {"mapped": drift.MAPPED, "current": drift.CURRENT},
        "summary": summarise(per_template),
        "after": after_check,
        "left": left,
        "cardinality differs": differs,
        "templates": per_template,
        "patch": git_patch(before, after),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--out", type=Path, help="also write the rewritten templates here")
    args = parser.parse_args()
    report = run(args.out)
    patch = report.pop("patch")
    (OUT / "freshehr-xtehr-1.0.0.patch").write_text(patch, encoding="utf-8")
    (OUT / "xtehr-rewrite.json").write_text(json.dumps(report, indent=2) + "\n")
    (OUT / "xtehr-rewrite.md").write_text(markdown(report))
    s, a = report["summary"], report["after"]
    print(
        f"{s['annotations']} annotations, {s['templates changed']} templates changed; "
        f"after: {a['in 1.0.0']} of {a['mapped']} paths in 1.0.0, "
        f"{a['not in 1.0.0']} left for freshEHR"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
