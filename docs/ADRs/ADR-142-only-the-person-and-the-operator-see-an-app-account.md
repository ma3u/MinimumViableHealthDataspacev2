# ADR-142: Only the person and the operator see an app account

Date: 2026-12-30

**Status:** Proposed (2026-12-30)
**Relates to:** [ADR-133](ADR-133-app-accounts-stay-out-of-every-research-read.md) (replaces its decision 5), [ADR-062](ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md) (the filter), [ADR-054](ADR-054-klarbefund-creates-a-sandbox-account-with-app-attest.md) (the accounts), [ADR-057](ADR-057-klarbefund-sends-weekly-device-means.md) (the device values)

## Context

The hub mixes made-up demo patients with accounts the Klarbefund app or a wallet sign-in creates.
Those hold what a real person sent to their own record. ADR-133 keeps them out of research and
decided nothing new for the other roles (its decision 5). No clinic of the demo treats these people,
so none has a reason to see them.

An app account carries no name, birth date or address: the hub never asks for one. A name can still
come along in free text. Apple Health calls a watch "Apple Watch von" and the owner's first name, and
that text comes with the weekly values.

## Decision

1. An app account and everything marked `OwnUseOnly` is shown to the person whose record it is, on
   the pages of their own record, and to the operator (`EDC_ADMIN`). No other role sees it: not in the
   patient list, a timeline, the statistics, or the graph. `hiddenMarkers()` in
   [`opt-out.ts`](../../ui/src/lib/opt-out.ts) is the rule, and it replaces ADR-133 decision 5.
2. The graph explorer's overview shows no app account to anyone. It is the demo's graph.
3. A timeline read by the record's id follows the same rule as the patient list, for app accounts and
   for people who opted out of research (ADR-062).
4. A patient login that owns no record is never matched to an app account.
5. The hub stores the kind of a device ("Apple Watch"), never its name. A connected phone is marked
   `OwnUseOnly`. [`mark-own-use-records.cypher`](../../neo4j/mark-own-use-records.cypher) does both
   for what is stored already.

In force from the merge of this ADR's pull request. Stored device names are covered once the seed has
run (`demo-only` or `full`).

## Consequences

- The demo clinics' figures drop by the app accounts.
- A demo that shows a clinic reading values from the app needs a made-up record.
- The operator still sees an app account under its generated login (`kb-…`), to run the hub.
- Laboratory names and the lines read from a report stay in the record, because the person's own
  FHIR documents need them. Decision 1 is what keeps them from others.

## Alternatives considered

- **Showing the clinics a pseudonym:** pseudonymised values of a real person are still personal data
  (Art. 4(5) GDPR), and no demo needs them.
- **Dropping the device from the weekly values:** the person could no longer tell a watch's values
  from a phone's.
- **Hiding app accounts from the operator too:** nobody could look into a broken record.
