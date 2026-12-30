# ADR-135: The question assistant leaves out records that did not happen

Date: 2026-12-30

**Status:** Proposed (2026-12-30)
**Relates to:** [ADR-122](ADR-122-the-omop-transform-reads-the-record-status.md) (the status rules, unchanged), [ADR-062](ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md) and [ADR-133](ADR-133-app-accounts-stay-out-of-every-research-read.md) (the filter this extends)

## Context

ADR-122 keeps a refuted diagnosis, a cancelled prescription or a planned visit out of OMOP. The
question assistant mostly reads the FHIR layer, where these records stay, and it never looked at
their status. A refuted diabetes counted as diabetes, so the same question could get two answers
from two layers.

On 2026-12-30 the local hub held no such record: 6,080 conditions, 9,325 prescriptions, 11,813
encounters, 102,174 observations and 23,319 procedures all pass the rules. The next import can
change that.

## Decision

1. Each run of the OMOP transform writes its finding as a label too: a record that ADR-122 leaves
   out because of its status or intent carries `NotRealised`. A record whose status is corrected
   loses it.
2. The assistant's queries exclude the label, through the filter ADR-062 built for the opt-out:
   `(c:Condition)` becomes `(c:((Condition)&!NotRealised)&!OptedOut&!OwnUseOnly)`. This holds for
   templates, full-text search, GraphRAG, the quality panel and every query a language model writes.
   No permit exception lifts it.
3. The document import sets the label when it writes a record. It is the only path that writes such
   records between two runs. A test compares its values with the transform's.
4. A record without a status counts, as in ADR-122.
5. FHIR reads and transfers still deliver these records, with their status, so the receiver can
   judge for themself.

In force from the merge of this ADR's pull request.

## Consequences

- The assistant and OMOP follow one set of rules, written in the transform.
- No answer changes today. On an existing hub the label appears with the next run of the transform.
- Full-text search now names the labels it searches, so the opt-out filter and the small-group rule
  (k = 5) apply to every record it lists. Before, a search that found prescriptions, observations or
  procedures passed both unnoticed: on the local hub "appendectomy" listed the procedures of two
  patients.
- A workspace gets the label with its next load. Until then it answers as before.
- A query that names no label, such as `MATCH (p)-[:HAS_CONDITION]->(c)`, is not rewritten. That limit
  is ADR-062's; the text the language model gets tells it to write the label.
- Cypher sent to `/federated/query` and the pages outside the assistant are not covered.

## Alternatives considered

- **Comparing the status in every query:** always current, but a pattern without a variable cannot
  carry the comparison, and the rules would sit in every query shown to the user.
- **Reading `omopExcluded` in the queries:** the same problem, and it mixes in app accounts.
- **Excluding the label in every secondary-use read:** a FHIR transfer would then silently drop
  records that its receiver may need, such as a refuted diagnosis.
