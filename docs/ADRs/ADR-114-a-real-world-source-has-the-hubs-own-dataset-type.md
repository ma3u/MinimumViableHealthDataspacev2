# ADR-114: A real-world source has the hub's own dataset type

Date: 2026-12-19

**Status:** Accepted (2026-12-19; the maintainer delegated the choice: "Decide yourself")
**Amends:** [ADR-094](ADR-094-national-health-data-stays-at-the-source.md) decision 2.1 (a national source's description names no `dct:type`): its description now names one. The rest of ADR-094 stands; it is not edited.
**Relates to:** [ADR-063](ADR-063-healthdcat-ap-release-8-and-its-namespace.md) (HealthDCAT-AP Release 8 and its SHACL)

## Context

ADR-094 lets the hub hold descriptions of national sources (the fictional MedReg DE analogues
by default). Decision 2.1 gave them no `dct:type`, on two grounds: the EU dataset-type list has
no concept for a description of a real-world source, and `dct:type` "is only recommended".
`neo4j/seed-national-sources.cypher` writes `hdcatapDctType = 'NONE'` and the proxy's serialiser
(`services/neo4j-proxy/src/healthdcat-ap.ts`) leaves the property out.

The first ground holds: the [dataset-type](http://publications.europa.eu/resource/authority/dataset-type)
list (`scripts/healthdcat-ap/release-8/vocabularies.ttl`) has `SYNTHETIC_DATA`, `TEST_DATA`,
`STATISTICAL` and concepts for code lists, schemas and geodata, nothing for clinical or claims
data. The second does not. The SHACL for non-public data that the hub validates against requires
it:

- `release-8/non-public-shapes.ttl`: `dct:type` `sh:minCount 1`, severity Violation
  ("Each dcat:Dataset must have at least one dct:type.");
- `release-8/mdr-vocabularies.shape.ttl`: a `dct:type` outside the EU list is a Warning
  ("Multiple types can be used but it is recommended to also provide at least one concept of
  <http://publications.europa.eu/resource/authority/dataset-type>").

Validating the proxy's live catalogue after a full `neo4j/seed.sh` (#1432, 2026-12-19) showed
both MedReg sources as violations. CI did not: its golden fixture holds no national source.

## Decision

1. **A real-world source has a dataset type, the hub's own:**
   `https://ehds.mabu.red/ns/dataset-type#REAL_WORLD_DATA` (from `CATALOG_BASE_URL`), a
   `skos:Concept` labelled "Real-world data". `seed-national-sources.cypher` writes
   `hdcatapDctType = 'REAL_WORLD_DATA'`; the serialiser maps that code to the hub's concept and
   every other code to the EU list as before. A graph seeded before this ADR still says `NONE`;
   the serialiser reads that as `REAL_WORLD_DATA`, so no reseed is needed.
2. **Not an EU concept that does not fit.** `STATISTICAL` would clear the Warning but would
   describe claims and hospital records as statistics; `SYNTHETIC_DATA`, the default, would be
   false. The Warning is the honest cost.
3. **CI validates the catalogue the hub serves, not only the golden.** The E2E workflow, which
   already seeds the full graph and starts the proxy, runs `scripts/healthdcat-ap/validate.py`
   against `http://localhost:9090/catalog/datasets`.

## Alternatives

- **`STATISTICAL`.** No warning; wrong. Rejected (2).
- **Keep no type.** Two violations on every validation of the live catalogue, and an
  Art. 77 description a HealthData@EU validator refuses. Rejected.
- **Wait for a health dataset type in the EU list.** Worth asking the HealthDCAT-AP team for
  (as with [w3c/dx-dcat#136](https://github.com/w3c/dx-dcat/issues/136)); until then, decision 1.

## Consequences

- The live catalogue conforms to DCAT-AP 3.0.1 and HealthDCAT-AP Release 8 non-public, with one
  Warning per real-world source for the non-EU type.
- When the EU list gains a concept for real-world health data, the serialiser's mapping of
  `REAL_WORLD_DATA` changes to it, and the Warning goes.
