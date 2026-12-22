# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""The OMOP vocabulary subset Eos needs, from the public OHDSI service (#1386 A9, ADR-116 decision 9).

Eos (path 2, openEHR to OMOP CDM) looks every concept up in the OMOP
database: by id for the ones it fixes (0, the visit and type concepts), by
vocabulary and code for each coded value of a composition, and through
"Maps to" when that concept is not standard. With no vocabulary it converts
nothing. ADR-116 decision 9: a subset built from the public OHDSI vocabulary
service, never an Athena download (it needs an account and carries
vocabularies the hub may not redistribute).

The repository holds only what to ask for:
services/openehr/vocabulary/manifest.json, concept ids and (vocabulary,
code) pairs. The concepts themselves, names included, are fetched when the
subset is built and cached outside the repository (~/.cache/mvhd/
omop-vocabulary), because the SNOMED CT licence question of #1384 is open.

    python3 scripts/openehr/vocabulary.py discover   # learn the manifest from Eos
    python3 scripts/openehr/vocabulary.py load       # build and load it into omop-db
    python3 scripts/openehr/vocabulary.py check      # load, run Eos, write the report

discover and check need the openEHR overlay with the round trip's
compositions. They wipe the OMOP clinical tables of omop-db (the overlay's
own, never the hub's), restart Eos, and log omop-db's statements while Eos
runs (switched off again at the end): every concept Eos asks for is read
from that log, so the manifest is what Eos uses, not what we guess.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
REPORT = HERE / "report"
MANIFEST = ROOT / "services" / "openehr" / "vocabulary" / "manifest.json"
CACHE = Path.home() / ".cache" / "mvhd" / "omop-vocabulary"
OHDSI = "https://api.ohdsi.org/WebAPI/vocabulary"
MAPS_TO = "Non-standard to Standard map (OMOP)"
UNITS = "UCUM"  # the service's name for "Maps to"
OMOP_DB = "health-dataspace-omop-db"
EOS = "health-dataspace-eos"
EOS_URL = "http://localhost:8103"

# The OMOP CDM tables Eos writes, wiped before each run; the vocabulary
# tables are left to load().
CLINICAL = [
    "fact_relationship", "measurement", "observation", "condition_occurrence", "drug_exposure",
    "procedure_occurrence", "device_exposure", "specimen", "death", "note", "note_nlp",
    "visit_detail", "visit_occurrence", "observation_period", "payer_plan_period", "cost",
    "condition_era", "drug_era", "dose_era", "episode_event", "episode", "person_visit",
    "ehr_to_person", "person",
]
# The tables a report counts, and the concept columns in each.
COUNTED = ["person", "visit_occurrence", "condition_occurrence", "measurement", "observation",
           "procedure_occurrence", "drug_exposure", "device_exposure", "specimen", "death"]


# The standard concept of each clinical row: 0 there means the subset lacks
# the code or its "Maps to".
STANDARD_COLUMNS = [
    ("condition_occurrence", "condition_concept_id"),
    ("measurement", "measurement_concept_id"),
    ("observation", "observation_concept_id"),
    ("procedure_occurrence", "procedure_concept_id"),
]


# ── pure helpers (unit-tested) ─────────────────────────────────────────────


def day(epoch_ms) -> str:
    """The service's dates are epoch milliseconds; the CDM's are dates."""
    if epoch_ms is None:
        return "1970-01-01"
    return dt.datetime.fromtimestamp(int(epoch_ms) / 1000, tz=dt.timezone.utc).date().isoformat()


def row(concept: dict) -> dict:
    """A concept from the service as a row of the CDM's concept table."""
    invalid = concept.get("INVALID_REASON")
    return {
        "concept_id": int(concept["CONCEPT_ID"]),
        "concept_name": concept["CONCEPT_NAME"],
        "domain_id": concept["DOMAIN_ID"],
        "vocabulary_id": concept["VOCABULARY_ID"],
        "concept_class_id": concept["CONCEPT_CLASS_ID"],
        "standard_concept": concept.get("STANDARD_CONCEPT") if concept.get("STANDARD_CONCEPT") in ("S", "C") else None,
        "concept_code": concept["CONCEPT_CODE"],
        "valid_start_date": day(concept.get("VALID_START_DATE")),
        "valid_end_date": day(concept.get("VALID_END_DATE")),
        "invalid_reason": None if invalid in (None, "V") else invalid,
    }


def exact(hits: list[dict], vocabulary: str, code: str) -> list[dict]:
    """The search is a text search; only the concept with this very code counts."""
    return [h for h in hits if h.get("VOCABULARY_ID") == vocabulary and h.get("CONCEPT_CODE") == code]


def maps_to(related: list[dict]) -> list[int]:
    """The standard concepts a non-standard one maps to, from /concept/{id}/related."""
    out = []
    for r in related:
        for rel in r.get("RELATIONSHIPS", []):
            if rel.get("RELATIONSHIP_NAME") == MAPS_TO and rel.get("RELATIONSHIP_DISTANCE") == 1:
                out.append(int(r["CONCEPT_ID"]))
    return sorted(set(out))


LOG_LINE = re.compile(r"\[(\d+)\] (LOG|DETAIL):\s+(.*)$")
PARAM = re.compile(r"\$(\d+) = (?:'((?:[^']|'')*)'|NULL)")


def statements(log: str) -> list[tuple[str, dict[int, str]]]:
    """Each executed statement in a Postgres log with log_statement = all,
    with the parameters of the DETAIL line after it (same backend)."""
    out: list[tuple[str, dict[int, str]]] = []
    last: dict[str, int] = {}
    for line in log.splitlines():
        m = LOG_LINE.search(line)
        if not m:
            continue
        pid, kind, text = m.groups()
        if kind == "LOG" and text.startswith("execute "):
            out.append((text.split(": ", 1)[1] if ": " in text else text, {}))
            last[pid] = len(out) - 1
        elif kind == "DETAIL" and text.startswith("Parameters:") and pid in last:
            params = {int(n): (v or "").replace("''", "'") for n, v in PARAM.findall(text)}
            out[last.pop(pid)][1].update(params)
    return out


def asked(log: str) -> dict:
    """The concepts Eos asked omop-db for: ids, and (vocabulary, code) pairs."""
    ids: set[int] = set()
    codes: set[tuple[str, str]] = set()
    for sql, params in statements(log):
        low = sql.lower()
        if "from public.concept " not in low + " ":
            continue
        if re.search(r"\.concept_id\s*=\s*\$1", low) and 1 in params:
            ids.add(int(params[1]))
            continue
        voc = re.search(r"\.vocabulary_id\s*=\s*\$(\d+)", low)
        code = re.search(r"\.concept_code\s*=\s*\$(\d+)", low)
        if voc and code:
            codes.add((params.get(int(voc.group(1)), ""), params.get(int(code.group(1)), "")))
        elif code:
            codes.add(("", params.get(int(code.group(1)), "")))
    return {"ids": sorted(ids), "codes": sorted(codes)}


def merge(manifest: dict, found: dict) -> tuple[dict, int]:
    """The manifest with what a run asked for added; and how much was new."""
    ids = set(manifest.get("ids", [])) | set(found["ids"])
    codes = {tuple(c) for c in manifest.get("codes", [])} | {tuple(c) for c in found["codes"]}
    new = len(ids) - len(manifest.get("ids", [])) + len(codes) - len(manifest.get("codes", []))
    return {**manifest, "ids": sorted(ids), "codes": [list(c) for c in sorted(codes)]}, new


def subset(manifest: dict, fetch) -> dict:
    """The concept and concept_relationship rows of the manifest.

    fetch(kind, arg) answers ("concept", id), ("code", (vocabulary, code)) and
    ("related", id) from the service. A code the service does not know is
    listed, not guessed: Eos then uses concept 0, as OHDSI says it should.
    """
    concepts: dict[int, dict] = {}
    relationships: set[tuple[int, int, str]] = set()
    unknown: list[list[str]] = []

    def add(concept: dict) -> None:
        r = row(concept)
        concepts[r["concept_id"]] = r
        if r["standard_concept"] is None and r["concept_id"] != 0:
            for target in maps_to(fetch("related", r["concept_id"])):
                if target not in concepts:
                    hit = fetch("concept", target)
                    if hit:
                        concepts[target] = row(hit)
                relationships.add((r["concept_id"], target, "Maps to"))
                relationships.add((target, r["concept_id"], "Mapped from"))

    for cid in manifest.get("ids", []):
        hit = fetch("concept", int(cid))
        if hit:
            add(hit)
        else:
            unknown.append(["id", str(cid)])
    for vocabulary, code in manifest.get("codes", []):
        # Eos looks a unit up by code alone when the quantity names no units
        # system; openEHR units are UCUM (DV_QUANTITY.units), so the subset
        # answers such a lookup from UCUM only.
        voc = vocabulary or UNITS
        hits = exact(fetch("code", (voc, code)), voc, code)
        if hits:
            for h in hits:
                add(h)
        else:
            unknown.append([voc, code])
    return {
        "concepts": [concepts[k] for k in sorted(concepts)],
        "relationships": [list(r) for r in sorted(relationships)],
        "unknown": unknown,
    }


def sql(sub: dict) -> str:
    """The subset as one transaction for psql: the vocabulary tables replaced."""

    def lit(v) -> str:
        if v is None:
            return "NULL"
        if isinstance(v, int):
            return str(v)
        return "'" + str(v).replace("'", "''") + "'"

    cols = ["concept_id", "concept_name", "domain_id", "vocabulary_id", "concept_class_id",
            "standard_concept", "concept_code", "valid_start_date", "valid_end_date", "invalid_reason"]
    lines = ["BEGIN;", "DELETE FROM concept_relationship;", "DELETE FROM concept;"]
    for c in sub["concepts"]:
        lines.append(f"INSERT INTO concept ({', '.join(cols)}) VALUES ({', '.join(lit(c[k]) for k in cols)});")
    for a, b, rel in sub["relationships"]:
        lines.append(
            "INSERT INTO concept_relationship (concept_id_1, concept_id_2, relationship_id, valid_start_date,"
            f" valid_end_date, invalid_reason) VALUES ({a}, {b}, {lit(rel)}, '1970-01-01', '2099-12-31', NULL);"
        )
    lines.append("COMMIT;")
    return "\n".join(lines) + "\n"


def zero_share(counts: dict) -> dict:
    """Per table and concept column: rows, and how many hold concept 0."""
    return {
        f"{t}.{c}": {"rows": v["rows"], "zero": v["zero"]}
        for t, cols in counts.items()
        for c, v in cols.items()
    }


# ── the service, cached ────────────────────────────────────────────────────


def _request(method: str, path: str, body: dict | None = None):
    key = hashlib.sha256(f"{method} {path} {json.dumps(body, sort_keys=True)}".encode()).hexdigest()[:24]
    cached = CACHE / "requests" / f"{key}.json"
    if cached.exists():
        return json.loads(cached.read_text())
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(f"{OHDSI}{path}", data=data, method=method,
                                 headers={"Content-Type": "application/json", "Accept": "application/json"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:  # noqa: S310 (fixed OHDSI URL)
                payload = json.loads(resp.read() or b"null")
            break
        except urllib.error.HTTPError as err:
            if err.code == 404:
                payload = None
                break
            if attempt == 3:
                raise
        except urllib.error.URLError:
            if attempt == 3:
                raise
        time.sleep(2 * (attempt + 1))
    cached.parent.mkdir(parents=True, exist_ok=True)
    cached.write_text(json.dumps(payload))
    return payload


def fetch(kind: str, arg):
    if kind == "concept":
        hit = _request("GET", f"/concept/{arg}")
        return hit if hit and "CONCEPT_ID" in hit else None
    if kind == "code":
        vocabulary, code = arg
        return _request("POST", "/search", {"QUERY": code, "VOCABULARY_ID": [vocabulary]}) or []
    if kind == "related":
        return _request("GET", f"/concept/{arg}/related") or []
    raise ValueError(kind)


# ── the overlay ────────────────────────────────────────────────────────────


def psql(query: str, container: str = OMOP_DB, stdin: str | None = None) -> str:
    cmd = ["docker", "exec", "-i", container, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-qtA"]
    if stdin is None:
        cmd += ["-c", query]
    run = subprocess.run(cmd, input=stdin, capture_output=True, text=True)
    if run.returncode != 0:
        raise SystemExit(f"psql in {container}: {run.stderr.strip()[:500]}")
    return run.stdout


def load(manifest: dict, container: str = OMOP_DB) -> dict:
    """The subset in omop-db; the clinical tables emptied first, since their
    rows refer to the concepts."""
    sub = subset(manifest, fetch)
    reset(container)
    psql("", container, stdin=sql(sub))
    return sub


def reset(container: str = OMOP_DB) -> None:
    """The overlay's OMOP clinical tables emptied and Eos's sequences restarted."""
    tables = psql("SELECT tablename FROM pg_tables WHERE schemaname = 'public';", container).split()
    present = [t for t in CLINICAL if t in tables]
    seqs = psql("SELECT sequencename FROM pg_sequences WHERE schemaname = 'public';", container).split()
    statements_ = [f"TRUNCATE {', '.join(present)};"] + [f"ALTER SEQUENCE {s} RESTART;" for s in seqs]
    psql("", container, stdin="\n".join(statements_) + "\n")


def logging(on: bool, container: str = OMOP_DB) -> None:
    psql("ALTER SYSTEM SET log_statement = 'all';" if on else "ALTER SYSTEM RESET log_statement;", container)
    psql("SELECT pg_reload_conf();", container)


def restart_eos(container: str = EOS, url: str = EOS_URL) -> None:
    """Eos reads concept 0 once, when it starts, so it starts after each load."""
    subprocess.run(["docker", "restart", container], capture_output=True, check=True)
    for _ in range(120):
        state = subprocess.run(["docker", "inspect", "-f", "{{.State.Health.Status}}", container],
                               capture_output=True, text=True).stdout.strip()
        if state == "healthy":
            return
        time.sleep(2)
    raise SystemExit(f"{container} did not become healthy")


def post(url: str):
    req = urllib.request.Request(url, data=b"", method="POST", headers={"Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=900) as resp:  # noqa: S310 (local Eos)
            return resp.status, json.loads(resp.read() or b"null")
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read() or b"null")


def run_eos(container: str = OMOP_DB, url: str = EOS_URL) -> dict:
    """Persons, then compositions, with omop-db's statements logged; what Eos asked for."""
    reset(container)
    restart_eos()
    since = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    logging(True, container)
    try:
        person = post(f"{url}/person")
        ehr = post(f"{url}/ehr")
    finally:
        logging(False, container)
    log = subprocess.run(["docker", "logs", "--since", since, container],
                         capture_output=True, text=True).stderr
    eos_log = subprocess.run(["docker", "logs", "--since", since, EOS], capture_output=True, text=True)
    errors = sorted({m.group(1).strip() for m in re.finditer(
        r"(?:Exception|ERROR)[^:\n]*:\s*([^\n]{0,200})", eos_log.stdout + eos_log.stderr)})
    return {
        "person": {"status": person[0], "count": len(person[1]) if isinstance(person[1], list) else None},
        "ehr": {"status": ehr[0], "body": ehr[1] if ehr[0] == 200 else str(ehr[1])[:300]},
        "asked": asked(log),
        "errors": errors,
    }


def counts(container: str = OMOP_DB) -> dict:
    out: dict = {}
    for table in COUNTED:
        cols = psql(
            "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' "
            f"AND table_name = '{table}' AND column_name LIKE '%\\_concept\\_id' ORDER BY ordinal_position;",
            container,
        ).split()
        total = int(psql(f"SELECT count(*) FROM {table};", container).strip() or 0)
        out[table] = {"_rows": total}
        for col in cols:
            zero = int(psql(f"SELECT count(*) FROM {table} WHERE {col} = 0;", container).strip() or 0)
            out[table][col] = {"rows": total, "zero": zero}
    return out


# ── commands ──────────────────────────────────────────────────────────────


def read_manifest() -> dict:
    if MANIFEST.exists():
        return json.loads(MANIFEST.read_text())
    return {"source": OHDSI, "ids": [0], "codes": []}


def write_manifest(manifest: dict) -> None:
    MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n")


def discover(rounds: int = 10) -> dict:
    manifest = read_manifest()
    for n in range(1, rounds + 1):
        load(manifest)
        result = run_eos()
        manifest, new = merge(manifest, result["asked"])
        print(f"round {n}: {len(manifest['ids'])} ids, {len(manifest['codes'])} codes, {new} new; "
              f"ehr {result['ehr']['status']}", flush=True)
        if new == 0:
            break
    write_manifest(manifest)
    return manifest


def check() -> dict:
    manifest = read_manifest()
    sub = load(manifest)
    result = run_eos()
    found = result["asked"]
    held_ids = {c["concept_id"] for c in sub["concepts"]}
    listed = {tuple(c) for c in manifest["codes"]}
    report = {
        "manifest": {"ids": len(manifest["ids"]), "codes": len(manifest["codes"])},
        "subset": {"concepts": len(sub["concepts"]), "relationships": len(sub["relationships"]),
                   "unknown": sub["unknown"],
                   "vocabularies": sorted({c["vocabulary_id"] for c in sub["concepts"]})},
        "eos": {"person": result["person"], "ehr": result["ehr"], "errors": result["errors"]},
        "notInManifest": {
            "ids": [i for i in found["ids"] if i not in set(manifest["ids"]) and i not in held_ids],
            "codes": [list(c) for c in found["codes"] if c not in listed],
        },
        "counts": counts(),
    }
    report["verdicts"] = verdicts(report)
    return report


def verdicts(report: dict) -> list[dict]:
    rows = {t: v["_rows"] for t, v in report["counts"].items()}
    clinical = sum(n for t, n in rows.items() if t not in ("person", "visit_occurrence"))
    checks = [
        ("Eos converts the compositions (POST /ehr answers 200)", report["eos"]["ehr"]["status"] == 200,
         str(report["eos"]["ehr"]["body"])[:160]),
        ("Every concept Eos asked for is in the manifest",
         not report["notInManifest"]["ids"] and not report["notInManifest"]["codes"],
         f"{len(report['notInManifest']['ids'])} ids, {len(report['notInManifest']['codes'])} codes missing"),
        ("Clinical rows reach the OMOP tables", clinical > 0,
         ", ".join(f"{t} {n}" for t, n in rows.items() if n)),
        ("Every condition, measurement, observation and procedure gets a standard concept",
         all(report["counts"][t][c]["zero"] == 0 for t, c in STANDARD_COLUMNS if report["counts"][t]["_rows"]),
         ", ".join(f"{t} {report['counts'][t][c]['zero']} of {report['counts'][t]['_rows']} at 0"
                   for t, c in STANDARD_COLUMNS if report["counts"][t]["_rows"])),
    ]
    return [{"check": name, "passed": bool(ok), "observed": obs} for name, ok, obs in checks]


def markdown(report: dict) -> str:
    lines = [
        "# OMOP vocabulary subset for Eos",
        "",
        "Written by `scripts/openehr/vocabulary.py check` (#1386 A9, ADR-116 decision 9). The",
        "subset is built from the public OHDSI vocabulary service; the repository holds only",
        "[`manifest.json`](../../../services/openehr/vocabulary/manifest.json), ids and codes.",
        "",
        f"- Manifest: {report['manifest']['ids']} concept ids, {report['manifest']['codes']} codes",
        f"- Subset: {report['subset']['concepts']} concepts, {report['subset']['relationships']} relationships, "
        f"vocabularies {', '.join(report['subset']['vocabularies'])}",
        f"- Codes the service does not know: {len(report['subset']['unknown'])}"
        + ("" if not report["subset"]["unknown"] else " (" + ", ".join(f"`{v}` {c}" for v, c in report["subset"]["unknown"]) + ")"),
        "",
        "| Check | Result | Observed |",
        "| ----- | ------ | -------- |",
    ]
    for v in report["verdicts"]:
        lines.append(f"| {v['check']} | {'pass' if v['passed'] else 'FAIL'} | {v['observed']} |")
    lines += ["", "## Rows and concept 0", "", "| Column | Rows | Concept 0 |", "| ------ | ---- | --------- |"]
    for table, cols in report["counts"].items():
        for col, v in cols.items():
            if col != "_rows" and v["rows"]:
                lines.append(f"| `{table}.{col}` | {v['rows']} | {v['zero']} |")
    if report["eos"]["errors"]:
        lines += ["", "## What Eos logged as errors", ""] + [f"- `{e}`" for e in report["eos"]["errors"]]
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("discover", help="learn the manifest from what Eos asks for")
    sub.add_parser("load", help="build the subset and load it into omop-db")
    sub.add_parser("check", help="load, run Eos, write the report")
    args = parser.parse_args()
    if args.command == "discover":
        discover()
        return 0
    if args.command == "load":
        s = load(read_manifest())
        print(f"{len(s['concepts'])} concepts, {len(s['relationships'])} relationships loaded")
        return 0
    report = check()
    REPORT.mkdir(parents=True, exist_ok=True)
    (REPORT / "vocabulary.json").write_text(json.dumps(report, indent=2) + "\n")
    (REPORT / "vocabulary.md").write_text(markdown(report))
    print(markdown(report))
    return 0 if all(v["passed"] for v in report["verdicts"]) else 1


if __name__ == "__main__":
    sys.exit(main())
