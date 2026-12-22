# ADR-117: HealthDCAT-AP Release 9, its official namespace, and the trusted data holder from the Art. 72 designation

Date: 2026-12-22

**Status:** Accepted (2026-12-22, by the maintainer: "Accept ADR-117")
**Supersedes:** [ADR-063](ADR-063-healthdcat-ap-release-8-and-its-namespace.md)
**Relates to:** [ADR-020](ADR-020-cross-participant-dataset-discovery.md) (federated discovery), [ADR-114](ADR-114-a-real-world-source-has-the-hubs-own-dataset-type.md) (dataset type)
**Tracks:** Discussion [#1480](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1480) step 1, [#700](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/700)

## Context

[ADR-063](ADR-063-healthdcat-ap-release-8-and-its-namespace.md) made the hub follow the HealthDCAT-AP
release that Implementing Regulation (EU) 2026/2098 points to ("latest"), and fixed one namespace,
`http://healthdataportal.eu/ns/health#`, the one Release 8 bound.

On 2026-12-14 the Commission published HealthData@EU Release 9
([overview](https://code.europa.eu/healthdataeu/about-healthdataeu-eu-dataset-catalogue), commit
"Release 9") and with it
[HealthDCAT-AP Release 9](https://data.health.europa.eu/healthdcat-ap/releases/release-9/)
([changelog](https://code.europa.eu/healthdataeu/healthdcat-ap/-/blob/main/public/releases/release-9/changelog.html)).
Three changes reach the hub:

1. **The official namespace.** The provisional `http://healthdataportal.eu/ns/health#` is replaced by
   `https://data.health.europa.eu/healthdcat-ap/ns/health/`, published as a stand-alone vocabulary of
   16 properties ([namespace changelog](https://code.europa.eu/healthdataeu/healthdcat-ap/-/blob/main/public/ns/health/releases/9.0.0/CHANGELOG.md)).
   The shapes, the examples and the Metadata Quality Assessment methodology all use the new IRI.
2. **`healthdcatap:trustedHealthDataHolder`**, `xsd:boolean`, cardinality 1..1 on the custodian
   (`geodcatap:custodian`, the new `:HealthCustodianAgent_Shape`): whether the holder has been
   formally designated a trusted health data holder under Art. 72(2) or 72(7) of Regulation (EU)
   2025/327. A custodian is not trusted by default. Every Release 8 record fails without it.
3. **The shapes import DCAT-AP 3.0.1** instead of 3.0.0, and a non-conforming distribution is
   reported as such rather than as a missing one.

Release 9 also adds the publisher type "data intermediary". Its concept document, like every
document under `hdeu-dcat.data.health.europa.eu/resource/authority/`, answers with empty RDF since
2026-12-18 ([healthdcat-ap#70](https://code.europa.eu/healthdataeu/healthdcat-ap/-/issues/70)).

The hub already has the Art. 72 designation: `neo4j/seed-compliance-matrix.cypher` sets
`trustedHolder` on AlphaKlinik Berlin's participant, and
`ui/src/app/api/compliance/requests/decide/route.ts` lets a trusted holder decide requests on its own
datasets. The catalogue did not say so.

## Decision

1. **The hub follows Release 9.** ADR-063's first decision stands: the hub targets the release the
   implementing act points to and names the release it was checked against, now **Release 9**.
2. **One namespace, the official one:** `healthdcatap` is
   `https://data.health.europa.eu/healthdcat-ap/ns/health/` in the proxy's JSON-LD, the UI's static
   fallback, the EDC asset descriptions, the mocks, the fixtures and the API collection. This replaces
   ADR-063's second decision, which is why this ADR supersedes it.
3. **The trusted data holder flag comes from the designation**, never from the editor: the proxy
   writes `healthdcatap:trustedHealthDataHolder` on every custodian, `true` when the holder's
   participant carries `trustedHolder = true` (the Art. 72 designation), otherwise `false`. A holder
   becomes trusted in the catalogue the moment it is designated, and only then.
4. **The validator checks Release 9.** The five official files are vendored byte for byte in
   `scripts/healthdcat-ap/release-9/` with checksums; `imports.ttl` is unchanged, so the class
   hierarchy snapshot carries over, and so does the controlled-vocabulary snapshot (the vocabularies
   did not move, and their documents are empty upstream today).
5. **The catalogue workaround stays.** Release 9's changelog says a `dcat:Catalog` is no longer
   validated as a `dcat:Dataset`, but its shapes did not change for it: with the imported hierarchy,
   `validate.py --as-published` still reports the catalogue missing hdab, health category, provenance
   and the rest (checked 2026-12-22). `validate.py` keeps dropping the triple
   `dcat:Catalog rdfs:subClassOf dcat:Dataset` in memory (#884).
6. File names follow the release: the seed is `neo4j/register-healthdcat-ap-r9.cypher`, the golden
   catalogue `healthdcat-ap-r9.jsonld` and `.ttl`, the API request "12 A dataset in HealthDCAT-AP
   Release 9". Version labels in the UI, its translations and the current documentation say Release 9.
   Past news items, submissions, demos and earlier ADRs keep what they said at the time.

| Release | Checked    | Notes                                                                    |
| ------- | ---------- | ------------------------------------------------------------------------ |
| 8       | 2026-10-27 | ADR-063: namespace and labels aligned                                    |
| 9       | 2026-12-22 | Official namespace; trustedHealthDataHolder from the Art. 72 designation |

## Consequences

- Anyone who read the proxy's JSON-LD by the old prefix IRI sees different IRIs. Inside the
  repository nothing does: the catalogue enricher maps the compacted `healthdcatap:` keys, so a
  federated node still on Release 8 is still read.
- The golden catalogue conforms to the Release 9 shapes with 0 violations; the same catalogue with
  the flag removed fails with 3 custodian violations, so the PR Gate catches a regression.
- AlphaKlinik Berlin's datasets say `true`, Limburg Medical Centre's `false`. A data holder sees the
  designation in the catalogue without anyone editing a description.
- Not done here, tracked in Discussion #1480: the quality score of the EU catalogue (`hdeu-mqa`),
  a variable filter in the catalogue search, the publisher type "data intermediary" for the hub
  operator (blocked by healthdcat-ap#70), and the static fallback's two terms that are in neither
  release, `healthdcatap:datasetType` and `healthdcatap:legalBasisForAccess`
  (`ui/src/lib/healthdcat-ap.ts`), whose mock values are free text rather than vocabulary IRIs.

## Alternatives considered

- **Stay on Release 8 until 2029.** Lost because the implementing act refers to the latest release,
  the EU catalogue and its quality score already read Release 9, and every Release 8 record now fails
  the custodian shape.
- **Let the data holder set the flag in the editor.** Lost because the designation is the access
  body's act under Art. 72, not the holder's statement; the hub already records it.
- **Validate both releases.** Lost because the hub publishes one release; a federated Release 8 record
  is read by local name and does not need to validate here.
