# ADR-103: Code mappings are versioned CodeMapping nodes in L5, the original code stays first

Date: 2026-11-28

**Status:** Proposed (2026-11-28)
**Relates to:** [ADR-098](ADR-098-omop-rows-are-keyed-by-their-cdm-id.md) (`MAPPED_TO` links FHIR to OMOP and nothing else)
**Tracks:** [#1219](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1219), from the gap analysis of the draft EEHRxF implementing act in [#1205](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1205)

## Context

Art. 6 of the draft EEHRxF implementing act (Ares(2026)10884928, under Art. 15(1) of Regulation (EU) 2025/327) wants a mapped code kept beside the original, with the source and target versions, the degree of equivalence and who validated the mapping (act lines 331 to 340). Its annexes bind medicines to SNOMED CT GPS or EMA PMS, ATC, EDQM or EMA SPOR SMS (annex lines 3295 to 3366), and rare diseases to Orphacode (lines 2339 to 2341).

What the graph held on 2026-11-28:

- One code and one `CODED_BY` per clinical node. `(:SnomedConcept)-[:STANDARD_CONCEPT]->(:ICD10Code)` from [`scripts/generate-graph-seed.py`](../../scripts/generate-graph-seed.py#L390-L405) is a mapping with no version, no equivalence and no source.
- Medicines in RxNorm only ([`scripts/load_fhir_neo4j.py`](../../scripts/load_fhir_neo4j.py#L398-L399)), which no annex binding accepts.
- Conditions in SNOMED CT, never checked against the Global Patient Set; no Orphacode.
- `ICD10Code` with no edition. The graph generator writes the ICD-10-CM system, [`neo4j/insert-synthetic-schema-data.cypher`](../../neo4j/insert-synthetic-schema-data.cypher#L29-L32) says `ICD-10-WHO` for the same E11.9 node, and I25.10, I48.91 and M66.9 exist in ICD-10-CM only.

A mapping is a fact about two codes at two versions, made by someone, with a degree of equivalence; the next release of either side can change it. A property on the concept (`atcCode` on `RxNormConcept`) holds one target with nothing about it. A relationship holds the facts as properties but cannot be constrained, indexed by source code or found without its endpoints, and the source concept may not be in the graph at all (a Synthea code the seeds never wrote).

## Decision

1. **A mapping is a node.** `(:CodeMapping {mappingId, sourceSystem, sourceVersion, sourceCode, sourceDisplay, targetSystem, targetVersion, targetCode, targetDisplay, equivalence, mappedBy, validatedBy, validatedOn, reviewStatus})`, with `-[:FROM_CODE]->` the source concept and `-[:TO_CODE]->` the target concept where the graph holds them. `mappingId` is unique and includes the target version (`rxnorm:314076->atc:C09AA03@2026`), so a new release adds a node and the old one stays until it is retired on purpose. `equivalence` takes the R4 ConceptMap values (`equivalent`, `wider`, `narrower`, `inexact`; `wider` means the target means more than the source).
2. **New L5 targets get their own labels**, keyed and constrained like the existing ones: `AtcCode {code}`, `EdqmDoseForm {code}`, `OrphaCode {code}`. An RxNorm product reaches its dose form by `(:RxNormConcept)-[:HAS_DOSE_FORM]->(:RxNormConcept {tty: 'DF'})`, the relationship the schema document already named, and the EDQM mapping starts from the dose form, not from each product.
3. **Membership is a property, not a mapping.** `SnomedConcept.snomedGps` (true or false) with `snomedGpsRelease`; a concept nobody checked has neither. `ICD10Code.edition` (`WHO` or `CM`), the edition the graph means, with `inWhoIcd10` and `inIcd10Cm`, what tx.fhir.org knows. One node per code stays (the constraint), so a code both editions define with one meaning, E11.9, is one node.
4. **Generated, never hand-edited.** [`scripts/terminology/build_code_mappings.py`](../../scripts/terminology/build_code_mappings.py) writes [`neo4j/seed-code-mappings.cypher`](../../neo4j/seed-code-mappings.cypher). Its sources are licence-clean: RxNorm's own ATC property (UMLS restriction level 0), ATC and EDQM codes confirmed on tx.fhir.org, Orphanet's nomenclature (CC BY 4.0), the GPS as HL7 THO enumerates it (CC BY 4.0). Where a source offers several targets (prednisone has two ATC codes), a table in the script picks one, with the reason beside it. `validatedBy` says what checked a mapping and `reviewStatus` is `unreviewed` until a person has.
5. **The original code stays first in FHIR.** The facade adds a target as a later coding of the same CodeableConcept (ATC after RxNorm in `Medication.code`, the Orphacode after SNOMED CT in `Condition.code`) and the EDQM dose form as `Medication.form`. A consumer that reads only the first coding sees what it saw before. One query per `$everything`, an index seek on `CodeMapping(sourceSystem, sourceCode)` ([`code-mappings.ts`](../../services/neo4j-proxy/src/code-mappings.ts)).
6. **Every seed statement seeks on a literal label and its constrained key**, checked with EXPLAIN before it runs on Azure (the seed stalled on `label IN labels(n)` before #1288).

## Consequences

- A data user sees the ATC, EDQM and Orphacode codes the annex bindings name, and the graph can say for each where it came from and how close it is.
- The existing `STANDARD_CONCEPT` SNOMED CT to ICD-10 edges are not converted. They have no version or equivalence and some are narrower than their source (195967001 asthma to J45.20, mild intermittent); turning them into CodeMappings is a follow-up.
- Synthea codes on Azure that the seeds never write get no mapping and no GPS flag; `snomedGps` absent means unchecked, not outside the GPS.
- The GPS release checked is 2020-09-30, the last one published without registration. A code outside it may be in the 2026 GPS, which needs a registered download from SNOMED International.
- The UI's graph constants do not list the new labels yet; the explorer shows them with the default colour.

## Alternatives considered

- **A relationship with the mapping's facts as properties.** Cannot be constrained by id, indexed by source code or exist without both endpoints in the graph.
- **A property on the source concept (`RxNormConcept.atcCode`).** One target, no version, no equivalence, no validator: what the act asks for is exactly what it drops.
- **FHIR ConceptMap resources stored as JSON.** Serves the exchange format but cannot be queried in Cypher beside the codes it maps; the facade can still write a ConceptMap from the nodes later.
- **Mapping SNOMED CT to Orphacode through NeDRex's MONDO links.** Two hops, and one of them is wrong today (34000006 Crohn's disease reaches "inflammatory bowel disease 1"); a direct name match confirmed by Orphanet's exact MONDO mapping is checkable.
