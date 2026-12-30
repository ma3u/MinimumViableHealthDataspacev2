---
type: datamodel
title: OMOP CDM v5.4 analytics nodes (L4)
description: Observational-research view of the clinical data — the secondary-use (EHDS Art. 50-51) layer.
resource: .claude/rules/api-conventions.md (Data Models)
tags: [omop, L4]
generated: { by: claude-code/fable-5, at: 2026-07-15T15:30:23Z }
verified: { by: human:ma3u, at: 2026-07-15T15:30:23Z }
status: stable
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-30 · [All documents](../../README.md) · Previous: [FHIR R4](fhir-r4-nodes.md) · Next: [openEHR](openehr-source.md)

<!-- docs-index:end -->

```
(:OMOPPerson {personId, genderConceptId, yearOfBirth})
  -[:HAS_CONDITION_OCCURRENCE]-> (:OMOPConditionOccurrence {conditionConceptId, conditionStartDate})
  -[:HAS_MEASUREMENT]->          (:OMOPMeasurement {measurementConceptId, valueAsNumber, valueAsConceptId, valueSourceValue, unit})
  -[:HAS_DRUG_EXPOSURE]->        (:OMOPDrugExposure {drugConceptId, drugExposureStart})
```

Derived from [fhir-r4-nodes](fhir-r4-nodes.md) by
`neo4j/fhir-to-omop-transform.cypher`, which `neo4j/seed.sh` runs after the FHIR
load (FHIR must exist first); each FHIR node links to its OMOP node by `MAPPED_TO`. A coded result (an Observation's
`valueCodeableConcept`) has no `valueAsNumber`: its code is `valueSourceValue` and its
`valueAsConceptId` 0 until a vocabulary maps it. Cohort stats via neo4j-proxy `/omop/cohort`.

Only records of realised events are mapped
([ADR-122](../../ADRs/ADR-122-the-omop-transform-reads-the-record-status.md)): a refuted diagnosis,
a cancelled result or a procedure that was not done gets no OMOP row, and its FHIR node says why in
`omopExcluded` (`verificationStatus: refuted`). A record without a status is mapped. A Klarbefund app account and
every record the app sent stay out as well, with the reason `app account`
([ADR-124](../../ADRs/ADR-124-app-accounts-stay-out-of-the-omop-layer.md)). A record left out for its status also carries the label `NotRealised`, which the question assistant's queries exclude ([ADR-135](../../ADRs/ADR-135-the-question-assistant-leaves-out-records-that-did-not-happen.md)). What the last run left
out:

```cypher
MATCH (r) WHERE r.omopExcluded IS NOT NULL
RETURN labels(r)[0] AS resourceType, r.omopExcluded AS reason, count(r) AS records
```

A value the source does not state stays empty
([ADR-123](../../ADRs/ADR-123-omop-rows-hold-no-invented-values.md)): `yearOfBirth` without a birth
date, `daysSupply` always. A visit whose class has no standard concept has `visitConceptId` 0 and
its class in `visitSourceValue`.

`OMOPDrugExposure` holds prescriptions written, `stopped` ones included, not doses given.
