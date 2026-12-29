---
type: datamodel
title: FHIR R4 clinical nodes (L3)
description: Patient-centric clinical graph — the primary-use (EHDS Art. 3-12) data layer.
resource: .claude/rules/api-conventions.md (Data Models), neo4j/init-schema.cypher
tags: [fhir, L3]
generated: { by: claude-code/fable-5, at: 2026-07-15T15:30:23Z }
verified: { by: human:ma3u, at: 2026-07-15T15:30:23Z }
status: stable
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-21 · [All documents](../../README.md) · Previous: [HealthDCAT-AP](healthdcat-ap.md) · Next: [OMOP CDM](omop-cdm-nodes.md)

<!-- docs-index:end -->

```
(:Patient {resourceId, patientId, name, birthDate, gender, city, country})
  -[:HAS_CONDITION]->          (:Condition {resourceId, code, display, onset})
  -[:HAS_OBSERVATION]->        (:Observation {resourceId, code, display, value, unit, effectiveDate})
  -[:HAS_MEDICATION_REQUEST]-> (:MedicationRequest {resourceId, medicationCode, display})
  -[:HAS_DIAGNOSTIC_REPORT]->  (:DiagnosticReport {resourceId, code, category (EC, RAD), conclusion, effectiveDate})
                                   -[:HAS_RESULT]-> (:Observation)        ADR-059
  -[:HAS_IMMUNIZATION]->       (:Immunization {resourceId, vaccineCode (CVX), occurrenceDate, lotNumber})
  -[:HAS_MEDICATION_STATEMENT]-> (:MedicationStatement {resourceId, medicationCode (ATC), dosageText, planId})
```

Coded via `-[:CODED_BY]->` to L5 concepts (SNOMED/LOINC/RxNorm). Mapped to L4
via `MAPPED_TO` → [omop-cdm-nodes](omop-cdm-nodes.md). 127 synthetic patients
(Synthea — `scripts/generate-synthea.sh`).
