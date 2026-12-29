# ADR-133: App accounts stay out of every research read

Date: 2026-12-29

**Status:** Accepted (2026-12-29)
**Relates to:** [ADR-062](ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md) (the opt-out filter this extends), [ADR-124](ADR-124-app-accounts-stay-out-of-the-omop-layer.md) (the same rule for OMOP), [ADR-121](ADR-121-the-permit-chooses-what-an-spe-workspace-receives.md) (the workspace extract)

## Context

An account the Klarbefund app or a wallet sign-in creates holds what a real person sent to their own
record. They gave no study consent. ADR-124 keeps these accounts out of OMOP, and the workspace
extract leaves them out too. ADR-124 left the queries that read the FHIR layer as they were, so
research questions, FHIR transfers and dataset counts still included app accounts.

## Decision

1. An app account and every record of it carry the label `OwnUseOnly`. So does each record the app
   sent, whoever's record it is in. The hub sets the label when it writes them.
   [`mark-own-use-records.cypher`](../../neo4j/mark-own-use-records.cypher) sets it on older ones.
2. Every research read excludes the label, through the filter ADR-062 built for the opt-out:
   `(p:Patient)` becomes `(p:(Patient)&!OptedOut&!OwnUseOnly)`. The graph explorer's node and
   neighbour views, which match by id and had no filter, now hide both labels from research roles.
3. An Art. 71(4) exception on a permit brings back people who opted out. It never brings back an app
   account.
4. An app account belongs to no dataset and is in no dataset's figures.
5. The person, and the roles that read for care, see the record as before. What a person agreed to
   send to a bonus programme (ADR-080) still goes there: it does not pass the research filter.

In force from the merge of this ADR's pull request. Accounts that exist before it are covered once
the seed has run (`demo-only` or `full`), which also checks that none is left out.

## Consequences

- Research counts and dataset figures drop by the app accounts.
- A study cannot use data from the app. That needs a consent for that study and an ADR of its own.
- A workspace needs no new load: its extract never held these accounts.
- A query that names no label, such as `MATCH (n)`, is not rewritten. That limit is ADR-062's.

## Alternatives considered

- **Setting `OptedOut` on app accounts:** the label stands for a dated decision of the person, which
  they can reverse and a permit exception can lift. None of that is true here.
- **Filtering on the `sandbox` property:** it is on the Patient only, so a query that starts at an
  Observation would miss it.
- **Storing app accounts in a database of their own:** the strongest separation, but a large change to
  every page that shows the person their record.
