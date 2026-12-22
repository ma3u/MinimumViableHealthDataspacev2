# HealthDCAT-AP Release 9 SHACL, vendored

The official validation shapes of
[HealthDCAT-AP Release 9](https://data.health.europa.eu/healthdcat-ap/releases/release-9/),
published with HealthData@EU Release 9 on 2026-12-14, extending DCAT-AP
3.0.1. Used by [`../validate.py`](../validate.py) for #700; why the hub follows
this release, and what changed from Release 8, is
[ADR-117](../../../docs/ADRs/ADR-117-healthdcat-ap-release-9-and-its-official-namespace.md)
(which supersedes [ADR-063](../../../docs/ADRs/ADR-063-healthdcat-ap-release-8-and-its-namespace.md)).

| File                                | Source, under `https://data.health.europa.eu/healthdcat-ap/releases/release-9/html/shacl/HealthDCAT-AP_validator/config/rdf-validator/ehds/` |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `non-public-shapes.ttl`             | `shapes/non-public-shapes.ttl`                                                                                                               |
| `range.ttl`                         | `ranges/range.ttl`                                                                                                                           |
| `mdr-vocabularies.shape.ttl`        | `controlled-vocabularies/mdr-vocabularies.shape.ttl`                                                                                         |
| `non-public-shapes_recommended.ttl` | `recommended/non-public-shapes_recommended.ttl`                                                                                              |
| `imports.ttl`                       | `imports/imports.ttl`                                                                                                                        |

Downloaded 2026-12-22, byte for byte (the whitespace hooks skip this folder);
`SHA256SUMS` records them and the validator refuses a file that no longer
matches. The specification is published under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), European Commission.

The validator runs two stages, as the specification describes: DCAT-AP
3.0.1 first ([`../dcat-ap-3.0.1/`](../dcat-ap-3.0.1/README.md)), then these
shapes.

Against Release 8, the five files differ in: the `healthdcatap` namespace
(now `https://data.health.europa.eu/healthdcat-ap/ns/health/`), the custodian
shape (`:HealthCustodianAgent_Shape`, which requires exactly one
`healthdcatap:trustedHealthDataHolder`), the DCAT-AP 3.0.1 imports instead of
3.0.0, a separate distribution check, and two messages. `imports.ttl` is
unchanged, so `imports-hierarchy.ttl` carries over.

`vocabularies.ttl` carries over from Release 8 unchanged: the vocabulary IRIs
did not move, and since 2026-12-18 the concept documents under
`hdeu-dcat.data.health.europa.eu/resource/authority/` answer with empty RDF
([healthdcat-ap#70](https://code.europa.eu/healthdataeu/healthdcat-ap/-/issues/70)),
so Release 9's new publisher type "data intermediary" is not in it yet.
It is a snapshot, made on 2026-10-27, of
the EU controlled vocabularies the shapes check against, cut to each
concept's scheme, English label and type (only where the vocabulary states
one), and each scheme's title: health categories (Art. 51),
coding systems, standards and health themes from
`hdeu-dcat.data.health.europa.eu/resource/authority/`, and access rights, data
themes, dataset types, file types and the 24 official EU languages from
`publications.europa.eu/resource/authority/`. Refresh it when a vocabulary
changes.

Added on 2026-11-28 for TEHDAS2 D5.1 (#1033), read from each concept's own
document the same way: the countries and continents the hub's datasets cover
(`dct:spatial`), and the four publisher types it names (`dct:type` on the
publisher), from `publications.europa.eu/resource/authority/country`,
`.../continent` and `hdeu-dcat.data.health.europa.eu/resource/authority/publisher-type`.
Only the concepts the hub uses are in it.

## The class hierarchy the official validator loads

The HealthData@EU validator imports the ontologies listed in
`imports.ttl` (vendored from `imports/imports.ttl`, byte for byte) into the
data graph. Their `rdfs:subClassOf` triples decide what a shape targets, so
`imports-hierarchy.ttl` holds them (160 triples, made with
[`../snapshot-imports.py`](../snapshot-imports.py) on 2026-10-27), and the
validator adds it to every data graph. Two imports did not answer that day:
`www.w3.org/ns/adms.ttl` was taken from SEMIC's ADMS 2.00 copy (no
`subClassOf`), and `www.w3.org/ns/locn.ttl` was unreachable everywhere.

One consequence is upstream's: DCAT 2 makes `dcat:Catalog` a subclass of
`dcat:Dataset`, so every Dataset shape also judges the catalogue (hdab,
health category, provenance and the rest). The official validator reports
17 such violations on the hub's catalogue and 0 on its 20 datasets; the
release's own AGORA example, wrapped in a catalogue, shows the same.

The HealthDCAT-AP team confirmed it on 2026-11-05: it comes from the W3C DCAT
2 vocabulary ([w3c/dx-dcat#136](https://github.com/w3c/dx-dcat/issues/136)),
and a local validator should drop that triple (#884). `validate.py` does so
in memory and reports it as "hierarchy workarounds: 1"; the snapshot stays as
the official validator loads it, and `--as-published` validates without the
workaround. Release 9's changelog says a catalogue is no longer validated as
a dataset, but the shapes did not change for it: on 2026-12-22
`--as-published` still reports the catalogue missing hdab, health category,
provenance and the rest, so `WORKAROUNDS` stays (ADR-117).

## One repair

In `non-public-shapes.ttl` the rule "if `healthdcatap:hasStructuredData` is
true there must be a `healthdcatap:hasVariables`" is an `sh:or` inside an
`sh:property` that has no `sh:path`. SHACL requires a path on a property
shape, and pySHACL refuses the file. The validator moves that `sh:or` to the
dataset's node shape in memory, where it states the same constraint, and
prints how many shapes it repaired. The file itself stays as published.

## Refreshing for a new release

Download the four files and `imports/imports.ttl` of the new release, update
this table and `SHA256SUMS`, regenerate `vocabularies.ttl` and
`imports-hierarchy.ttl`, run
`python3 scripts/healthdcat-ap/validate.py` on the fixture and on a running
proxy, and add a line to the release table in ADR-117.
