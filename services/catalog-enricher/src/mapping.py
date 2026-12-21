# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""DSP dcat:Catalog JSON-LD → HealthDCAT-AP DatasetUpsert.

Pure function: no Neo4j, no NATS, no I/O. Easy to unit-test.
HealthDCAT-AP Release 8 (ADR-063, #700). Per ADR-020: themes that map to a known
:SnomedConcept / :LoincCode / :ICD10Code are linked; unknown themes are
preserved on the node and counted via enricher_unknown_theme_total.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from .models import CrawlEnvelope, DatasetUpsert, ServiceUpsert

SNOMED_SYSTEM = "http://snomed.info/sct"
LOINC_SYSTEM = "http://loinc.org"
ICD10_SYSTEM = "http://hl7.org/fhir/sid/icd-10"

# The hub's own classes a dcat:DataService may carry, and the node label each
# becomes (#934). Anything else a remote catalogue types its service with is
# ignored: a label cannot be a query parameter, so it never comes from outside.
EHDS_NS = "https://w3id.org/ehds/"
KNOWN_SERVICE_KINDS = {
    "ehds:BonusProgramme": "BonusProgramme",
    EHDS_NS + "BonusProgramme": "BonusProgramme",
}


def _coerce_theme_code(theme: Any) -> str | None:
    """Extract an ontology-qualified code from a dcat:theme entry."""
    if isinstance(theme, str):
        return theme
    if isinstance(theme, dict):
        system = theme.get("system") or theme.get("@type") or ""
        code = theme.get("code") or theme.get("@id") or ""
        if system and code:
            return f"{system}|{code}"
        return code or None
    return None


def _values(value: Any) -> list[Any]:
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def _iri(value: Any) -> str | None:
    """The IRI of a JSON-LD node or value: {"@id": ...} or a bare string."""
    if isinstance(value, dict):
        value = value.get("@id")
    return str(value) if value else None


def _codes(value: Any) -> list[str]:
    """Vocabulary codes from IRIs: .../healthcategories/EHRS -> EHRS."""
    return [iri.rstrip("/").rsplit("/", 1)[-1] for iri in map(_iri, _values(value)) if iri]


def _tagged(value: Any) -> list[tuple[str, str | None]]:
    """(text, language) pairs from a literal, a {"@value", "@language"} value or a list."""
    out: list[tuple[str, str | None]] = []
    for v in _values(value):
        if isinstance(v, dict):
            if v.get("@value") is not None:
                out.append((str(v["@value"]), v.get("@language")))
        elif v is not None and v != "":
            out.append((str(v), None))
    return out


def _text(value: Any) -> str | None:
    """One text from a literal that may be given in several languages (#782).

    The graph keeps English as the source, so English wins, then an untagged
    value, then whatever came first.
    """
    pairs = _tagged(value)
    for wanted in ("en", None):
        for text, lang in pairs:
            if lang == wanted:
                return text
    return pairs[0][0] if pairs else None


def _bool(value: Any) -> bool | None:
    if isinstance(value, dict):
        value = value.get("@value")
    if isinstance(value, bool):
        return value
    if isinstance(value, str) and value.lower() in ("true", "false"):
        return value.lower() == "true"
    return None


def extract_datasets(env: CrawlEnvelope) -> list[DatasetUpsert]:
    """Return one DatasetUpsert per dcat:Dataset entry in the envelope catalog."""
    catalog = env.catalog or {}
    datasets_raw = catalog.get("dcat:dataset") or catalog.get("datasets") or []
    if not isinstance(datasets_raw, list):
        datasets_raw = [datasets_raw]

    out: list[DatasetUpsert] = []
    for raw in datasets_raw:
        if not isinstance(raw, dict):
            continue
        dataset_id = (
            raw.get("@id")
            or raw.get("datasetId")
            or raw.get("dct:identifier")
            or raw.get("id")
        )
        if not dataset_id:
            continue

        themes_raw = raw.get("dcat:theme") or raw.get("theme") or []
        if not isinstance(themes_raw, list):
            themes_raw = [themes_raw]
        themes = [t for t in (_coerce_theme_code(t) for t in themes_raw) if t]

        distributions_raw = raw.get("dcat:distribution") or raw.get("distributions") or []
        if not isinstance(distributions_raw, list):
            distributions_raw = [distributions_raw]
        # Release 8 writes the access URL, media type and format as IRIs.
        distributions = [
            {
                "format": _iri(d.get("dcat:mediaType"))
                or _iri(d.get("dct:format"))
                or _iri(d.get("format"))
                or "",
                "accessUrl": _iri(d.get("dcat:accessURL")) or _iri(d.get("accessUrl")) or "",
            }
            for d in distributions_raw
            if isinstance(d, dict)
        ]

        out.append(
            DatasetUpsert(
                dataset_id=str(dataset_id),
                title=_text(raw.get("dct:title") or raw.get("title")) or str(dataset_id),
                description=_text(raw.get("dct:description") or raw.get("description")),
                publisher_did=env.participant_did,
                # Release 8 names the coverage by EU country or continent
                # concepts (#1033): their code, DEU or EUROPE; an older
                # catalogue gives the code as a string.
                country=next(iter(_codes(raw.get("dct:spatial"))), None)
                or (raw.get("publisher") or {}).get("country"),
                # A Release 8 licence is a dct:LicenseDocument node, older
                # catalogues give the IRI or a code as a string.
                license=_iri(raw.get("dct:license") or raw.get("license")),
                themes=themes,
                distributions=distributions,
                odrl_policy=raw.get("odrl:hasPolicy") or raw.get("policy"),
                last_seen_at=env.fetched_at,
                # HealthDCAT-AP Release 8 (#700): carried through federation
                # instead of dropped, as codes of the EU vocabularies.
                access_rights=next(iter(_codes(raw.get("dct:accessRights"))), None),
                applicable_legislation=[
                    i for i in map(_iri, _values(raw.get("dcatap:applicableLegislation"))) if i
                ],
                health_categories=_codes(raw.get("healthdcatap:healthCategory")),
                health_themes=_codes(raw.get("healthdcatap:healthTheme")),
                coding_systems=_codes(raw.get("healthdcatap:hasCodingSystem")),
                has_structured_data=_bool(raw.get("healthdcatap:hasStructuredData")),
                hdab_did=_iri(raw.get("healthdcatap:hdab")),
                # English and untagged keywords: the translations are the
                # same words again, and the graph keeps English as the source.
                keywords=[
                    k for k, lang in _tagged(raw.get("dcat:keyword")) if lang in ("en", None)
                ],
            )
        )
    return out


def _types(node: dict[str, Any]) -> list[str]:
    return [str(t) for t in _values(node.get("@type"))]


def _node(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def extract_services(env: CrawlEnvelope) -> list[ServiceUpsert]:
    """Return one ServiceUpsert per dcat:DataService entry in the envelope catalog (#934).

    The catalogue is DCAT-AP 3.0.1 with its nodes inline (see
    ui/src/content/catalogues/alphakasse-dcat-ap.json). Of the standards a
    service conforms to, the one that carries owl:versionInfo is its rule.
    """
    catalog = env.catalog or {}
    catalog_publisher = _node(catalog.get("dct:publisher"))
    out: list[ServiceUpsert] = []
    for raw in _values(catalog.get("dcat:service")):
        if not isinstance(raw, dict) or not raw.get("@id"):
            continue
        publisher = _node(raw.get("dct:publisher")) or catalog_publisher
        standards = [_node(c) for c in _values(raw.get("dct:conformsTo"))]
        rule = next((c for c in standards if c.get("owl:versionInfo") is not None), {})
        out.append(
            ServiceUpsert(
                service_id=str(raw["@id"]),
                title=_text(raw.get("dct:title")) or str(raw["@id"]),
                description=_text(raw.get("dct:description")),
                # The crawled participant publishes what its catalogue holds;
                # a service naming another publisher is still recorded under
                # the DID it was fetched from, as datasets are.
                publisher_did=env.participant_did,
                publisher_name=_text(publisher.get("foaf:name")),
                endpoint_url=next(iter(i for i in map(_iri, _values(raw.get("dcat:endpointURL"))) if i), None),
                kinds=sorted({KNOWN_SERVICE_KINDS[t] for t in _types(raw) if t in KNOWN_SERVICE_KINDS}),
                themes=_codes(raw.get("dcat:theme")),
                keywords=[k for k, lang in _tagged(raw.get("dcat:keyword")) if lang in ("en", None)],
                access_rights=next(iter(_codes(raw.get("dct:accessRights"))), None),
                applicable_legislation=[
                    i for i in map(_iri, _values(raw.get("dcatap:applicableLegislation"))) if i
                ],
                conforms_to=[i for i in map(_iri, standards) if i],
                rule_id=_iri(rule) if rule else None,
                rule_title=_text(rule.get("dct:title")),
                rule_description=_text(rule.get("dct:description")),
                rule_version=_text(rule.get("owl:versionInfo")),
                last_seen_at=env.fetched_at,
            )
        )
    return out


def known_theme_system(theme: str) -> str | None:
    """Return the ontology label if a theme string is one we can link to."""
    if theme.startswith(SNOMED_SYSTEM + "|"):
        return "SnomedConcept"
    if theme.startswith(LOINC_SYSTEM + "|"):
        return "LoincCode"
    if theme.startswith(ICD10_SYSTEM + "|"):
        return "ICD10Code"
    return None


def split_theme(theme: str) -> tuple[str, str]:
    """Return (system, code) for a '<system>|<code>' string."""
    if "|" not in theme:
        return "", theme
    system, code = theme.split("|", 1)
    return system, code


def now_iso(dt: datetime | None = None) -> str:
    """ISO 8601 with zulu tail, for audit nodes."""
    return (dt or datetime.utcnow()).strftime("%Y-%m-%dT%H:%M:%SZ")
