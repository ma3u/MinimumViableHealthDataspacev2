# ADR-122: The OMOP transform reads the record's status

Date: 2026-12-23

**Status:** Accepted (2026-12-23, by the maintainer: "Accept and merge."); proposed 2026-12-23

## Context

`neo4j/fhir-to-omop-transform.cypher` turned every FHIR record into an OMOP event and never read
its status. A refuted diagnosis, a procedure that was not done or a result entered in error would
have counted as real in every cohort, and nothing in OMOP would have shown it.

The [HL7 FHIR to OMOP IG 2.0.0](https://hl7.org/fhir/uv/omop/2.0.0/en/F2OGeneralIssues.html)
forbids this (rule f2o-060), wants the same rules in every load and each change recorded with its
date (f2o-061), and recommends a report of what was left out (f2o-062).

Two of its rules would empty a table here. It takes a MedicationRequest only with the intent
`instance-order`, and rule f2o-060 names `stopped` as not realised. On 2026-12-23 the local hub
held 9,325 MedicationRequests, all with the intent `order`, 8,823 of them `stopped`. Synthea and
Patient Summaries write prescriptions that way. A `stopped` prescription was in force and has
ended.

## Decision

1. Each run classifies every Encounter, Condition, Observation, MedicationRequest and Procedure
   first and writes the reason for leaving one out on the FHIR record, as `omopExcluded`. A later
   step skips a record that has one. Allowed values:

   | Record            | Mapped to OMOP                                                                                                                                |
   | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
   | Condition         | `verificationStatus` is `confirmed`                                                                                                           |
   | Observation       | `status` is `final`, `amended` or `corrected`                                                                                                 |
   | Procedure         | `status` is `completed`                                                                                                                       |
   | Encounter         | `status` is `finished`, `in-progress`, `arrived` or `triaged`                                                                                 |
   | MedicationRequest | `intent` is `order`, `original-order`, `reflex-order`, `filler-order` or `instance-order`, and `status` is `active`, `completed` or `stopped` |

   Any other value a record states keeps it out, `unknown` included.

2. A record that states no status is mapped, as before.
3. **A deliberate difference from the IG:** plain orders and stopped prescriptions stay. The hub's
   drug exposures are prescriptions written, not doses given.
4. A row an earlier run wrote for a record now left out is removed. Rows of another path
   (`omopPath`, ADR-119) are not touched. A record whose status is corrected is mapped again.
5. Every run ends its classification with a count by record type and reason.
6. The loader keeps `Condition.verificationStatus` and `Observation.status`, and the document
   import keeps `Condition.verificationStatus`, which were dropped before.

In force from the merge of this ADR's pull request; the rules change only with a new ADR.

## Consequences

- A cohort counts only confirmed diagnoses and events that happened.
- Values the Klarbefund app reads from paper are `preliminary`, so they stay in the person's own
  record and out of OMOP.
- Observations and conditions loaded earlier carry no status until the loader runs again; they stay
  mapped until then.
- A refuted, provisional or differential diagnosis is left out. The IG would keep it as an OMOP
  `observation` with a qualifier; the hub's L4 has no such table yet.
- Drug exposure in the hub means "prescribed". An analysis of doses taken needs another source.

## Alternatives considered

- **The IG's medication rules to the letter:** no drug exposure would be left in the hub.
- **A filter in each mapping step:** five copies of the rules, and no reason to report.
- **Leaving out records without a status:** nearly every observation loaded so far would go.
