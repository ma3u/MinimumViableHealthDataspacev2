# ADR-124: App accounts stay out of the OMOP layer

Date: 2026-12-23

**Status:** Accepted (2026-12-23, by the maintainer: "Accept and merge"); proposed 2026-12-23
**Relates to:** [ADR-054](ADR-054-klarbefund-creates-a-sandbox-account-with-app-attest.md) and [ADR-067](ADR-067-a-pid-links-to-an-account-by-a-keyed-fingerprint.md) (how an account is made), [ADR-121](ADR-121-the-permit-chooses-what-an-spe-workspace-receives.md) (the workspace extract), [ADR-122](ADR-122-the-omop-transform-reads-the-record-status.md) (the exclusion marker), [ADR-123](ADR-123-omop-rows-hold-no-invented-values.md) (amended: the reason of decision 3)

## Context

An account the Klarbefund app or a wallet sign-in creates holds what a real person sent to their own
record. OMOP is the hub's research layer. `neo4j/fhir-to-omop-transform.cypher` treated the account
like any other patient: on 2026-12-23 the live hub had one with 409 OMOP rows and no study consent.
219 of those rows had no source record left, because the app replaces its weekly means on each sync.

The extract for the secure research workspaces already leaves these accounts out
([`hub.ts`](../../services/spe-loader/src/hub.ts)). ADR-123 kept persons without a birth year partly
because app users had consented to research. That was wrong: the transform reads no consent.

## Decision

1. A patient with `sandbox` or `appAccount` gets no OMOP person and no OMOP row. Neither does a record
   with `contributedBy: 'klarbefund-app'`, whoever's record it is in. The FHIR record says so in
   `omopExcluded: 'app account'`.
2. Each run removes the person and all rows an older run wrote for such an account, also those whose
   source record is gone. The person's own record on the hub is not touched, apart from the marker.
3. A demo patient with a phone connected keeps the OMOP rows of its synthetic record. The workspace
   extract is stricter and leaves that patient out.
4. `SEED_PHASE=omop-only`, a phase of the `neo4j-seed.yml` workflow, runs the transform and the
   concept ids alone. It and the full seed fail when an app account or an app record is in OMOP.

A person without a birth year still stays (ADR-123 decision 3); its reason is now only that one
missing field should not hide a record.

In force from the merge of this ADR's pull request. The live graph changes only when the seed is run.

## Consequences

- Research counts drop by the app accounts, one person on the live hub.
- An account deleted before the first run would leave its OMOP rows behind; after it, there are none.
- This covers OMOP only. Queries that read the FHIR layer directly are not changed here.

## Alternatives considered

- **Mapping an account that gave a study consent:** a consent names one study, while an OMOP row is
  open to every query. It needs a filter per study first.
- **The extract's stricter rule, any connected phone:** would take a demo patient's synthetic record
  out of the statistics for no gain in protection.
