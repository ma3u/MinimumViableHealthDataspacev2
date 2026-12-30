# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""FHIR -> openEHR -> FHIR round trip for the hub's EEHRxF documents (#1386 A2).

Every document in scripts/eehrxf/samples/documents, and the reference
hospital discharge report the hub does not write itself (REFERENCES), goes
through the openEHR overlay (docker-compose.openehr.yml):

1. openFHIR maps it to an openEHR composition (`/openfhir/toopenehr`).
2. EHRbase stores it in the patient's EHR, held by AlphaKlinik Berlin.
3. The stored composition is read back from EHRbase.
4. openFHIR maps it to FHIR again (`/openfhir/tofhir`).
5. The two FHIR versions are compared, field by field, per resource type.

The comparison goes to scripts/openehr/report/roundtrip.{json,md}, every
stored composition to scripts/openehr/compositions/, and what openFHIR made of
it to scripts/eehrxf/samples/openehr/, where scripts/eehrxf/validate.py
checks it against the EEHRxF profiles as the source `openehr` (#1386 A5).
Standard library only:

    docker compose -f docker-compose.openehr.yml up -d --build --wait
    python3 scripts/openehr/roundtrip.py

Exit code 1 when a step fails (a mapping refused, a commit rejected). Fields
lost on the way are findings, not failures: the report lists them.
"""

from __future__ import annotations

import base64
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCUMENTS = ROOT / "scripts" / "eehrxf" / "samples" / "documents"
TEMPLATES_DIR = ROOT / "services" / "openehr" / "templates"
OUT = Path(__file__).resolve().parent
REPORT = OUT / "report"
COMPOSITIONS = OUT / "compositions"
# openFHIR's FHIR for each composition, the EEHRxF validator's `openehr` source.
SAMPLES = ROOT / "scripts" / "eehrxf" / "samples" / "openehr"

OPENFHIR = os.environ.get("OPENFHIR_URL", "http://localhost:8102")
# The CDR's openEHR REST base (ITS-REST, ".../rest/openehr/v1"). Every call to
# the CDR goes through it, so any CDR can stand in for EHRbase (#1386 A10):
# OPENEHR_REST_URL names the base, EHRBASE_URL the overlay's EHRbase.
EHRBASE = os.environ.get("OPENEHR_REST_URL") or (
    os.environ.get("EHRBASE_URL", "http://localhost:8101/ehrbase") + "/rest/openehr/v1"
)
USER = os.environ.get("OPENEHR_USER", "ehrbase-user")
PASSWORD = os.environ.get("OPENEHR_PASSWORD", "ehrbase-local")

# The holder of every EHR (#1386: "the holder is AlphaKlinik Berlin").
SUBJECT_NAMESPACE = "alpha-klinik-berlin"
# Reference examples, not records the hub holds. Their EHRs sit in a namespace
# of their own, so path 1 never takes them into the graph.
REFERENCE_NAMESPACE = "reference-examples"
REFERENCES = [ROOT / "scripts" / "eehrxf" / "samples" / "reference" / "hospital-discharge-report.json"]
PATIENT_RECORD_SYSTEM = "https://ehds.mabu.red/fhir/sid/patient-record"

# Composition.type (LOINC) -> openEHR template id and its file.
TEMPLATES = {
    "60591-5": ("EPS Patient Summary", "EPS Patient Summary.opt"),
    "11502-2": ("KDS_Laborbericht", "KDS_Laborbericht.opt"),
    "34105-7": ("Hospital Discharge Report", "Hospital Discharge Report.opt"),
}

DISCHARGE_TEMPLATE = "Hospital Discharge Report"

# Fields that differ on every run or only point elsewhere. `text` is ignored
# only as a narrative (an object); CodeableConcept.text and note text count.
IGNORED_KEYS = {"id", "meta", "fullUrl", "reference", "request"}

# The EPS template fixes the absence statement of each section to one text.
# Keyed by the section's LOINC code; used only by adapt().
ABSENCE_STATEMENTS = {
    "48765-2": "No information about allergies",
    "11450-4": "No information about current problems",
    "47519-4": "No information about past history of procedures",
    "46264-8": "No information about medical devices",
}
# list-empty-reason codes that mean "no information", as the statements say.
NO_INFORMATION = {"unavailable", "notasked", "notstarted"}

CODE_FIELDS = ("code", "vaccineCode", "medicationCodeableConcept", "type")


# ── pure helpers (unit-tested) ─────────────────────────────────────────────


def composition_of(bundle: dict) -> dict | None:
    """The bundle's first Composition, or None."""
    for entry in bundle.get("entry", []):
        resource = entry.get("resource", {})
        if resource.get("resourceType") == "Composition":
            return resource
    return None


def template_for(bundle: dict) -> tuple[str, str] | None:
    """The (template id, file) a document maps to, by its Composition.type."""
    composition = composition_of(bundle)
    if composition is None:
        return None
    for coding in composition.get("type", {}).get("coding", []):
        if coding.get("code") in TEMPLATES:
            return TEMPLATES[coding["code"]]
    return None


def subject_id(bundle: dict) -> str | None:
    """The hub's patient record id (P1, P2, ...), stable across documents."""
    for entry in bundle.get("entry", []):
        resource = entry.get("resource", {})
        if resource.get("resourceType") != "Patient":
            continue
        for identifier in resource.get("identifier", []):
            if identifier.get("system") == PATIENT_RECORD_SYSTEM:
                return identifier.get("value")
        return resource.get("id")
    return None


def flatten(value, path: str = "") -> set[tuple[str, str]]:
    """Leaves of a FHIR resource as (path, value), list positions dropped."""
    leaves: set[tuple[str, str]] = set()
    if isinstance(value, dict):
        for key, child in value.items():
            if key in IGNORED_KEYS or (key == "text" and isinstance(child, dict)):
                continue
            leaves |= flatten(child, f"{path}.{key}" if path else key)
    elif isinstance(value, list):
        for child in value:
            leaves |= flatten(child, path)
    elif isinstance(value, bool):
        leaves.add((path, json.dumps(value)))
    elif isinstance(value, (int, float)):
        leaves.add((path, repr(float(value))))  # 132 and 132.0 are the same value
    elif value is not None:
        leaves.add((path, str(value)))
    return leaves


def match_key(resource: dict) -> str | None:
    """The first code of a resource, used to pair it with its round-tripped twin."""
    for field in CODE_FIELDS:
        concept = resource.get(field)
        if isinstance(concept, list):
            concept = concept[0] if concept else None
        if isinstance(concept, dict):
            for coding in concept.get("coding", []):
                if coding.get("code"):
                    return f"{field}:{coding['code']}"
    return None


def by_type(bundle: dict) -> dict[str, list[dict]]:
    grouped: dict[str, list[dict]] = defaultdict(list)
    for entry in bundle.get("entry", []):
        resource = entry.get("resource")
        if isinstance(resource, dict) and resource.get("resourceType"):
            grouped[resource["resourceType"]].append(resource)
    return grouped


def pair(sources: list[dict], results: list[dict]) -> list[tuple[dict | None, dict | None]]:
    """Pair resources by their first code, the rest by position."""
    pairs: list[tuple[dict | None, dict | None]] = []
    left = list(results)
    unmatched = []
    for source in sources:
        key = match_key(source)
        twin = next((r for r in left if key is not None and match_key(r) == key), None)
        if twin is None:
            unmatched.append(source)
        else:
            left.remove(twin)
            pairs.append((source, twin))
    for source in unmatched:
        pairs.append((source, left.pop(0) if left else None))
    pairs.extend((None, r) for r in left)
    return pairs


def compare(source: dict, result: dict) -> dict:
    """Per resource type: counts in and out, and per field kept/changed/lost/added."""
    report: dict[str, dict] = {}
    sources, results = by_type(source), by_type(result)
    for rtype in sorted(set(sources) | set(results)):
        fields: dict[str, Counter] = defaultdict(Counter)
        examples: dict[str, list] = {}
        for before, after in pair(sources.get(rtype, []), results.get(rtype, [])):
            in_leaves = flatten(before) if before else set()
            out_leaves = flatten(after) if after else set()
            in_paths = {p for p, _ in in_leaves}
            out_paths = {p for p, _ in out_leaves}
            for path in in_paths:
                if path not in out_paths:
                    fields[path]["lost"] += 1
                    examples.setdefault(path, sorted(v for p, v in in_leaves if p == path)[:1] + [None])
                elif {v for p, v in in_leaves if p == path} <= {v for p, v in out_leaves if p == path}:
                    fields[path]["kept"] += 1
                else:
                    fields[path]["changed"] += 1
                    examples.setdefault(
                        path,
                        [
                            sorted(v for p, v in in_leaves if p == path)[0],
                            sorted(v for p, v in out_leaves if p == path)[0],
                        ],
                    )
            for path in out_paths - in_paths:
                fields[path]["added"] += 1
                examples.setdefault(path, [None] + sorted(v for p, v in out_leaves if p == path)[:1])
        report[rtype] = {
            "in": len(sources.get(rtype, [])),
            "out": len(results.get(rtype, [])),
            "fields": {
                path: {**dict(counts), "example": examples.get(path)}
                for path, counts in sorted(fields.items())
            },
        }
    return report


def adapt(bundle: dict) -> tuple[dict, list[str]]:
    """The document with the changes the mappings need, and what was changed.

    An empty section whose emptyReason has a code but no text becomes an
    openEHR EVALUATION.absence.v2 without its mandatory absence statement,
    which EHRbase refuses (422), and the EPS template allows one fixed text
    per section. The FHIR is valid; for an emptyReason that means "no
    information" the adaptation sets emptyReason.text to that fixed text.
    """
    adapted = json.loads(json.dumps(bundle))
    notes: list[str] = []

    def walk(sections: list[dict]) -> None:
        for section in sections:
            reason = section.get("emptyReason")
            codes = {c.get("code") for c in (reason or {}).get("coding", [])}
            section_code = next(
                (c.get("code") for c in section.get("code", {}).get("coding", []) if c.get("code") in ABSENCE_STATEMENTS),
                None,
            )
            if (
                not section.get("entry")
                and isinstance(reason, dict)
                and not reason.get("text")
                and codes & NO_INFORMATION
                and section_code
            ):
                reason["text"] = ABSENCE_STATEMENTS[section_code]
                notes.append(f"{section.get('title', 'section')}: emptyReason.text = {reason['text']!r}")
            walk(section.get("section", []))

    composition = composition_of(adapted)
    if composition is not None:
        walk(composition.get("section", []))
    return adapted, notes


ISO_DATETIME = re.compile(r"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})?$")
UID = re.compile(r"^[0-9a-f-]{36}::[^:]+::\d+$")


def parse_time(value: str) -> datetime | None:
    """An ISO date-time without its fraction of a second, UTC when no zone is given."""
    match = ISO_DATETIME.match(value)
    if not match:
        return None
    zone = match.group(3) or "+00:00"
    return datetime.fromisoformat(match.group(1) + ("+00:00" if zone == "Z" else zone))


def mask(value, since: datetime):
    """Replace what differs on every run: version uids and times stamped during the run."""
    if isinstance(value, dict):
        return {key: mask(child, since) for key, child in value.items()}
    if isinstance(value, list):
        return [mask(child, since) for child in value]
    if isinstance(value, str):
        if UID.match(value):
            return "<version uid>"
        stamped = parse_time(value)
        if stamped is not None and stamped >= since:
            return "<time of the run>"
    return value


UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def as_sample(result: dict, source: dict, since: datetime) -> dict:
    """openFHIR's FHIR for one composition, made the same on every run.

    Two things change from run to run. openFHIR names each entry with a fresh
    urn:uuid; every uuid the source document does not carry is numbered in
    order of first appearance instead. And the composition's start time is the
    moment it was committed, which openFHIR writes to Composition.date and
    Bundle.timestamp; a time stamped during the run becomes the source
    document's own date, the time the composition would carry had the CDR made
    it when the document was written. Nothing else is touched, so the
    validator sees what openFHIR wrote.
    """
    known = set(UUID.findall(json.dumps(source)))
    composition = composition_of(source) or {}
    written = composition.get("date") or source.get("timestamp")
    numbers: dict[str, str] = {}

    def fix(value):
        if isinstance(value, dict):
            return {key: fix(child) for key, child in value.items()}
        if isinstance(value, list):
            return [fix(child) for child in value]
        if isinstance(value, str):
            stamped = parse_time(value)
            if stamped is not None and stamped >= since and written:
                return written

            def number(match: re.Match) -> str:
                uuid = match.group(0)
                if uuid in known:
                    return uuid
                if uuid not in numbers:
                    numbers[uuid] = f"00000000-0000-4000-8000-{len(numbers) + 1:012d}"
                return numbers[uuid]

            return UUID.sub(number, value)
        return value

    return fix(result)


def summarise(per_type: dict) -> dict[str, int]:
    totals: Counter = Counter()
    for entry in per_type.values():
        for counts in entry["fields"].values():
            for outcome in ("kept", "changed", "lost", "added"):
                totals[outcome] += counts.get(outcome, 0)
    return dict(totals)


# ── HTTP ──────────────────────────────────────────────────────────────────


class StepError(Exception):
    pass


def http(method: str, url: str, body=None, headers=None, auth=False):
    data = None
    headers = dict(headers or {})
    if body is not None:
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        headers.setdefault("Content-Type", "application/json")
    if auth:
        token = base64.b64encode(f"{USER}:{PASSWORD}".encode()).decode()
        headers["Authorization"] = f"Basic {token}"
    request = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            raw = response.read()
            return response.status, raw, dict(response.headers)
    except urllib.error.HTTPError as error:
        return error.code, error.read(), dict(error.headers)


def ensure_template(template_id: str, file_name: str) -> str:
    status, _, _ = http(
        "GET",
        f"{EHRBASE}/definition/template/adl1.4/{urllib.parse.quote(template_id)}",
        headers={"Accept": "application/xml"},
        auth=True,
    )
    if status == 200:
        return "present"
    opt = (TEMPLATES_DIR / file_name).read_bytes()
    status, raw, _ = http(
        "POST",
        f"{EHRBASE}/definition/template/adl1.4",
        body=opt,
        headers={"Content-Type": "application/xml", "Accept": "application/xml"},
        auth=True,
    )
    if status not in (200, 201, 204, 409):
        raise StepError(f"template {template_id}: HTTP {status} {raw[:300]!r}")
    return "uploaded"


def ensure_ehr(subject: str, namespace: str = SUBJECT_NAMESPACE) -> str:
    query = urllib.parse.urlencode({"subject_id": subject, "subject_namespace": namespace})
    status, raw, _ = http("GET", f"{EHRBASE}/ehr?{query}", headers={"Accept": "application/json"}, auth=True)
    if status == 200:
        return json.loads(raw)["ehr_id"]["value"]
    status_body = {
        "_type": "EHR_STATUS",
        "archetype_node_id": "openEHR-EHR-EHR_STATUS.generic.v1",
        "name": {"_type": "DV_TEXT", "value": "EHR status"},
        "subject": {
            "_type": "PARTY_SELF",
            "external_ref": {
                "_type": "PARTY_REF",
                "id": {"_type": "GENERIC_ID", "value": subject, "scheme": "id_scheme"},
                "namespace": namespace,
                "type": "PERSON",
            },
        },
        "is_modifiable": True,
        "is_queryable": True,
    }
    status, raw, _ = http(
        "POST",
        f"{EHRBASE}/ehr",
        body=status_body,
        headers={"Accept": "application/json", "Prefer": "return=representation"},
        auth=True,
    )
    if status != 201:
        raise StepError(f"EHR for {subject}: HTTP {status} {raw[:300]!r}")
    return json.loads(raw)["ehr_id"]["value"]


def to_openehr(bundle: dict, template_id: str) -> dict:
    query = urllib.parse.urlencode({"templateId": template_id, "format": "canonical"})
    status, raw, _ = http("POST", f"{OPENFHIR}/openfhir/toopenehr?{query}", body=bundle)
    if status != 200:
        raise StepError(f"toopenehr: HTTP {status} {raw[:300]!r}")
    return json.loads(raw)


def commit(ehr_id: str, composition: dict) -> str:
    status, raw, headers = http(
        "POST",
        f"{EHRBASE}/ehr/{ehr_id}/composition",
        body=composition,
        headers={"Accept": "application/json", "Prefer": "return=minimal"},
        auth=True,
    )
    if status not in (201, 204):
        raise StepError(f"commit: HTTP {status} {raw[:500]!r}")
    location = headers.get("Location") or headers.get("location") or ""
    return location.rstrip("/").rsplit("/", 1)[-1]


def clear(ehr_id: str) -> int:
    """Delete the compositions an earlier run left in this EHR (local test data only)."""
    aql = f"SELECT c/uid/value FROM EHR e[ehr_id/value='{ehr_id}'] CONTAINS COMPOSITION c"
    status, raw, _ = http("POST", f"{EHRBASE}/query/aql", body={"q": aql}, headers={"Accept": "application/json"}, auth=True)
    if status != 200:
        raise StepError(f"list compositions: HTTP {status} {raw[:300]!r}")
    deleted = 0
    for row in json.loads(raw).get("rows", []):
        uid = row[0]
        status, raw, _ = http("DELETE", f"{EHRBASE}/ehr/{ehr_id}/composition/{uid}", auth=True)
        if status not in (204, 409):
            raise StepError(f"delete {uid}: HTTP {status} {raw[:300]!r}")
        deleted += 1
    return deleted


def read_back(ehr_id: str, uid: str) -> dict:
    status, raw, _ = http(
        "GET",
        f"{EHRBASE}/ehr/{ehr_id}/composition/{uid}",
        headers={"Accept": "application/json"},
        auth=True,
    )
    if status != 200:
        raise StepError(f"read back: HTTP {status} {raw[:300]!r}")
    return json.loads(raw)


def to_fhir(composition: dict, template_id: str, ehr_id: str) -> dict:
    query = urllib.parse.urlencode({"templateId": template_id, "ehrId": ehr_id})
    status, raw, _ = http("POST", f"{OPENFHIR}/openfhir/tofhir?{query}", body=composition)
    if status != 200:
        raise StepError(f"tofhir: HTTP {status} {raw[:300]!r}")
    return json.loads(raw)


# ── report ────────────────────────────────────────────────────────────────


def markdown(results: list[dict]) -> str:
    lines = [
        "# FHIR -> openEHR -> FHIR round trip",
        "",
        "Written by `scripts/openehr/roundtrip.py` (#1386 A2). Each of the hub's EEHRxF",
        "documents, and a reference hospital discharge report the hub does not write",
        "itself, went through openFHIR into EHRbase and back. A field is *kept* when",
        "every value it had is still there, *changed* when it is there with other",
        "values, *lost* when it is gone and *added* when only the result has it.",
        "Fields are counted once per resource; sections are compared as one list.",
        "",
        "*As received* is what EHRbase said to the document as the hub wrote it;",
        "*adapted* means it was refused and sent again with the change `adapt()`",
        "describes (an empty section's emptyReason.text set to the fixed absence",
        "statement the EPS template allows).",
        "",
        "| Document | Template | As received | Kept | Changed | Lost | Added | Error |",
        "| --- | --- | --- | ---: | ---: | ---: | ---: | --- |",
    ]
    for result in results:
        totals = result.get("totals", {})
        received = result.get("as_received", "")
        received = "committed" if received == "committed" else ("refused, adapted" if result.get("adapted") else "")
        lines.append(
            f"| `{result['document']}` | {result.get('template') or 'none'} | {received} | "
            f"{totals.get('kept', 0)} | {totals.get('changed', 0)} | {totals.get('lost', 0)} | "
            f"{totals.get('added', 0)} | {result.get('error') or ''} |"
        )
    by_template: dict[str, dict[str, dict]] = defaultdict(dict)
    for result in results:
        for rtype, entry in result.get("per_type", {}).items():
            merged = by_template[result["template"]].setdefault(
                rtype, {"in": 0, "out": 0, "fields": defaultdict(Counter), "example": {}}
            )
            merged["in"] += entry["in"]
            merged["out"] += entry["out"]
            for path, counts in entry["fields"].items():
                for outcome in ("kept", "changed", "lost", "added"):
                    merged["fields"][path][outcome] += counts.get(outcome, 0)
                merged["example"].setdefault(path, counts.get("example"))
    for template, types in sorted(by_template.items()):
        lines += ["", f"## {template}", ""]
        lines += [
            "| Resource type | In | Out | Fields kept | Changed | Lost | Added |",
            "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
        ]
        for rtype, merged in sorted(types.items()):
            sums = Counter()
            for counts in merged["fields"].values():
                sums.update({k: 1 for k, v in counts.items() if v})
            lines.append(
                f"| {rtype} | {merged['in']} | {merged['out']} | {sums['kept']} | "
                f"{sums['changed']} | {sums['lost']} | {sums['added']} |"
            )
        for rtype, merged in sorted(types.items()):
            for outcome in ("lost", "changed", "added"):
                paths = [p for p, c in sorted(merged["fields"].items()) if c[outcome] and not c["kept"]]
                if not paths:
                    continue
                lines += ["", f"**{rtype}, {outcome}:**", ""]
                for path in paths:
                    example = merged["example"].get(path)
                    shown = (
                        f" (`{example[0]}` -> `{example[1]}`)"
                        if outcome == "changed" and example
                        else f" (`{(example or [None, None])[0 if outcome == 'lost' else 1]}`)"
                    )
                    lines.append(f"- `{path}`{shown[:160]}")
    return "\n".join(lines) + "\n"


def documents() -> list[Path]:
    """The hub's own documents that stand for records of its graph.

    Not its discharge report sample (#1386, ADR-138): that is written for the
    validator from a fictional stay no seeded persona had, so path 1 and the
    hub seed must not add it to a persona's record. The reference example
    takes that template through the round trip."""
    found = []
    for path in sorted(DOCUMENTS.glob("*.json")):
        bundle = json.loads(path.read_text())
        if bundle.get("resourceType") != "Bundle" or bundle.get("type") != "document":
            continue
        if (template_for(bundle) or ("",))[0] != DISCHARGE_TEMPLATE:
            found.append(path)
    return found


def round_trip(compositions_dir: Path, samples_dir: Path, references: bool = False) -> tuple[list[dict], int]:
    """Every document through the CDR and back; (results, failed steps).

    With `references`, the reference examples go too, after the hub's own.

    Writes each stored composition to `compositions_dir` and openFHIR's FHIR
    for it to `samples_dir`. The results are masked like the files.
    """
    compositions_dir.mkdir(parents=True, exist_ok=True)
    samples_dir.mkdir(parents=True, exist_ok=True)
    results = []
    failed = 0
    cleared: set[str] = set()
    since = datetime.now(timezone.utc) - timedelta(seconds=5)
    for path in documents() + (REFERENCES if references else []):
        namespace = REFERENCE_NAMESPACE if path in REFERENCES else SUBJECT_NAMESPACE
        bundle = json.loads(path.read_text())
        result: dict = {"document": path.name}
        results.append(result)
        target = template_for(bundle)
        if target is None:
            result["error"] = "no template for this document type"
            continue
        template_id, file_name = target
        result["template"] = template_id
        try:
            # Whether this run uploaded it depends on what EHRbase held before,
            # so it goes to the log, not the committed report (CI starts empty).
            print(f"{template_id}: {ensure_template(template_id, file_name)}", file=sys.stderr)
            result["template_in_ehrbase"] = True
            subject = subject_id(bundle)
            if subject is None:
                raise StepError("no Patient in the document")
            result["subject"] = f"{namespace}::{subject}"
            ehr_id = ensure_ehr(subject, namespace)
            if ehr_id not in cleared:
                clear(ehr_id)
                cleared.add(ehr_id)
            try:
                uid = commit(ehr_id, to_openehr(bundle, template_id))
                result["as_received"] = "committed"
            except StepError as error:
                adapted, notes = adapt(bundle)
                if not notes:
                    raise
                result["as_received"] = str(error)
                result["adapted"] = notes
                uid = commit(ehr_id, to_openehr(adapted, template_id))
            stored = read_back(ehr_id, uid)
            (compositions_dir / path.name).write_text(json.dumps(mask(stored, since), indent=2, ensure_ascii=False) + "\n")
            back = to_fhir(stored, template_id, ehr_id)
            (samples_dir / path.name).write_text(
                json.dumps(as_sample(back, bundle, since), indent=2, ensure_ascii=False) + "\n"
            )
            per_type = compare(bundle, back)
            result["per_type"] = per_type
            result["totals"] = summarise(per_type)
        except StepError as error:
            failed += 1
            result["error"] = str(error)
        print(f"{path.name}: {result.get('error') or result.get('totals')}")
    return mask(results, since), failed


def run() -> int:
    REPORT.mkdir(parents=True, exist_ok=True)
    results, failed = round_trip(COMPOSITIONS, SAMPLES, references=True)
    (REPORT / "roundtrip.json").write_text(json.dumps(results, indent=2, ensure_ascii=False) + "\n")
    (REPORT / "roundtrip.md").write_text(markdown(results))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(run())
