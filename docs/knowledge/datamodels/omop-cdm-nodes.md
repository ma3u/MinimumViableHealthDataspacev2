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
