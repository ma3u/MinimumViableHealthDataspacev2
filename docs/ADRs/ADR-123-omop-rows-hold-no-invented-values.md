# ADR-123: OMOP rows hold no invented values

Date: 2026-12-23

**Status:** Accepted (2026-12-23, by the maintainer: "Accept and merge"); proposed 2026-12-23
**Relates to:** [ADR-122](ADR-122-the-omop-transform-reads-the-record-status.md) (which records reach OMOP), [ADR-098](ADR-098-omop-rows-are-keyed-by-their-cdm-id.md) (the keys), [ADR-119](ADR-119-path-2-lives-in-l4-only-on-the-comparison-graph.md) (the openEHR path)

## Context

`neo4j/fhir-to-omop-transform.cypher` filled three gaps with a made-up value that looks like data:

- `yearOfBirth` 1900 for a patient without a birth date, so a person of 126 in every age group.
- `daysSupply` 30 for every prescription, 9,321 rows on the local hub on 2026-12-23.
- `visitConceptId` 9202, outpatient, for every encounter class but `IMP` and `EMER`: 85 home visits
  and 13 virtual ones on the local hub.

The [OMOP CDM 5.4](https://ohdsi.github.io/CommonDataModel/cdm54.html#drug_exposure) wants
`days_supply` empty when the source does not state it, and never calculated. For
[`year_of_birth`](https://ohdsi.github.io/CommonDataModel/cdm54.html#person), a required column, it
says to drop a person without one. The HL7 FHIR to OMOP guide publishes a
[table from encounter class to visit concept](https://hl7.org/fhir/uv/omop/2.0.0/en/ConceptMap-EncounterClass.html).

## Decision

1. `daysSupply` is not written. No source of the hub states it.
2. `yearOfBirth` is empty without a birth date, and filled once the record has one.
3. **A deliberate difference from the CDM:** a person without a birth year stays. An account the
   Klarbefund app creates has no birth date, so dropping it would take the data of people who
   consented out of the research layer. An age analysis leaves them out or counts them as `unknown`.
4. A visit's concept follows the guide's table. Any other class is 0, "no standard concept", and
   `visitSourceValue` keeps the class as recorded.
5. Each run corrects rows an earlier run wrote. No row is deleted.

In force from the merge of this ADR's pull request; the rules change only with a new ADR.

## Consequences

- Nothing in the hub read `daysSupply`, so no view changes. The length of a treatment cannot be
  computed, and never could be.
- An export to a relational OMOP database has to drop the persons without a birth year itself, since
  the column is required there.
- Counts by visit type change: home and virtual visits are no longer outpatient visits.

## Alternatives considered

- **Dropping the person, as the CDM says:** right for a relational CDM, but here it hides consented
  data because of one missing field.
- **Keeping the defaults and flagging them:** every reader would have to know the flag.
