# ADR-121: The permit chooses what an SPE workspace receives

Date: 2026-12-22

**Status:** Accepted (2026-12-22, by the maintainer: "Accept ADR-121"); proposed 2026-12-22
**Amends:** [ADR-069](ADR-069-two-spe-workspaces-as-aci-confidential-containers.md) decision 4 ("the admin job exports each SPE's half of the hub's synthetic patients"): which patients an extract holds. The sealing, the key and the share stay as decided there. ADR-069 is not edited.
**Relates to:** [ADR-068](ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md) (the permit is the policy), [ADR-062](ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md) (the opt-out label), [ADR-110](ADR-110-a-workspace-starts-on-a-sealed-prebuilt-store.md) (the store is built from the extract)
**Tracks:** [#1386](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1386) A6, the finding of [#1514](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1514)

## Context

Regulation (EU) 2025/327 lets a data user process health data for secondary
use only under a data permit (Art. 61(1)), in a secure processing environment
(Art. 73), and only the data the permit names (Art. 68). ADR-068 decision 2
makes the permit the policy: the policy hash recorded on the permit opens the
extract key in Trustee. What goes into the extract was decided elsewhere.
ADR-069 decision 4 had the admin job export "each SPE's half of the hub's
synthetic patients": every eligible patient on the hub, sorted by id, the
first half to SPE-1 (AlphaKlinik Berlin), the second to SPE-2 (Limburg
Medical Centre). `exportExtract` in
[`services/spe-loader/src/hub.ts`](../../services/spe-loader/src/hub.ts) did
exactly that. The permit's id (`SPE_PERMIT_ID`) reached the extract header
and chose nothing.

[#1514](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1514)'s
check ([`scripts/openehr/spe.py`](../../scripts/openehr/spe.py)) showed what
that means: 3 of the 6 patients of AlphaKlinik Berlin's openEHR dataset
(`dataset:alphaklinik-openehr-cdr`) landed in Limburg Medical Centre's
workspace, and a permit for any one dataset would have released the same
split of everybody.

How a permit reaches data in the graph today:

1. `(:HDABApproval)-[:GRANTS_ACCESS_TO]->(:HealthDataset)`. The access body's
   permit route writes it when it issues a permit
   ([`ui/src/app/api/compliance/permits/route.ts`](../../ui/src/app/api/compliance/permits/route.ts)),
   and the transfer gate reads it before any transfer
   ([`ui/src/lib/permit-gate.ts`](../../ui/src/lib/permit-gate.ts)), as do
   the permit register, the information page and the activity report.
2. `(:HealthDataset)-[:APPROVED_UNDER]->(:HDABApproval)`.
   [`register-fhir-dataset-hdcatap.cypher`](../../neo4j/register-fhir-dataset-hdcatap.cypher)
   links the Synthea dataset to every approval in the graph, whatever it
   approved. Nothing decides on it.
3. `(:HDABApproval)-[:APPROVED]->(:Contract)-[:GOVERNS]->(:DataProduct)-[:DESCRIBED_BY]-(:HealthDataset)`,
   the DSP chain of
   [`insert-synthetic-schema-data.cypher`](../../neo4j/insert-synthetic-schema-data.cypher).
   `DESCRIBED_BY` runs in both directions in the seeds, and the SPE permit
   has no contract.
4. `(:HDABApproval)-[:COVERS_DATA_FROM]->(:Participant)`, in one seed
   ([`seed-es-hdab.cypher`](../../neo4j/seed-es-hdab.cypher)): a holder, not
   a dataset.
5. `(:HDABApproval)-[:APPROVES]->(:AccessApplication)-[:REQUESTS]->(:HealthDataset)`:
   what the applicant asked for, not what was granted.

A dataset's people are `(:Patient)-[:FROM_DATASET]->(:HealthDataset)`. A
dataset's holder is its publisher, `(:HealthDataset)-[:PUBLISHED_BY]->(:Participant)`,
which every dataset has since #514
([`migrate-dataset-publishers.cypher`](../../neo4j/migrate-dataset-publishers.cypher)),
and whoever offers it in the dataspace, `(:Participant)-[:OFFERS]->(:DataProduct)`
described by it. The hub's Synthea cohort (`dataset:synthea-fhir-r4-mvd`) is
published by AlphaKlinik Berlin and offered by both clinics.

The demo's SPE permit, `hdab-medreg-spe-2026-001`, is made by the loader's
`record-permit` step (`recordPermit`) when it records a policy hash, with no
dataset.

## Decision

1. **The permit's datasets are the ones it `GRANTS_ACCESS_TO`.** The loader
   reads the `HDABApproval` whose `approvalId` is `SPE_PERMIT_ID` and the
   `HealthDataset`s it grants, the relationship the access body writes when
   it issues a permit and the transfer gate reads. No other path counts.

2. **Only a valid permit releases.** `APPROVED`, no `revokedAt`, and not past
   its `validUntil` (or `expiresOn`; a date alone holds to the end of that
   day). The transfer gate's conditions (`APPROVED`, `validUntil`), plus the
   revocation time and the date-only end that some seeds write.

3. **An SPE receives the patients of the permit's datasets that its holder
   holds.** The patients are the ones `FROM_DATASET` a granted dataset. A
   holder holds a dataset that is `PUBLISHED_BY` it or that it `OFFERS` a
   data product of (`DESCRIBED_BY`, either direction). The exclusions stay as
   they were: no `sandbox`, app-account or app-connected patient, no node the
   app contributed. Labels travel as they did, so the `OptedOut` label of
   ADR-062 reaches the workspace and the workspace enforces it.

4. **A dataset both holders hold is split in halves, as before.** Its
   patients in the hub's order (`coalesce(resourceId, id, elementId)`), the
   first half (floor) to SPE-1, the rest to SPE-2: ADR-069's split, over that
   dataset's patients rather than everyone on the hub. A patient lands in one
   workspace at most (`assignPatients`): a patient that one holder's own
   dataset reaches goes to that holder's SPE and is not in the split; a
   patient that each holder's own dataset reaches goes to neither, because
   the extract takes a patient's whole record and would hand one holder the
   other's. Those are counted as `withheld`. A dataset neither holder holds
   releases nothing.

5. **No dataset, no release.** A permit that is not on the hub, is not valid,
   grants no dataset, covers no dataset this SPE's holder holds, or gives this
   SPE no patient is refused with the reason, ending in "nothing is released".
   No extract is written, so no key goes into Trustee and no store is built
   (ADR-110 decision 5). The loader never makes an empty extract.

6. **The header says what the permit chose.** `datasets`: the permit's
   datasets this SPE's holder holds. `eligible`: the eligible patients of the
   permit's datasets, before they are shared out (was: every eligible patient
   on the hub). `withheld`: as in 4. The new fields are optional and the
   format string is unchanged, so an older extract still loads.

7. **The demo permit grants the Synthea cohort.**
   [`neo4j/seed-spe-permit.cypher`](../../neo4j/seed-spe-permit.cypher), run
   by `seed.sh` in the full and the demo-only seed, makes
   `hdab-medreg-spe-2026-001` `GRANTS_ACCESS_TO` `dataset:synthea-fhir-r4-mvd`.
   Both clinics hold it, so each workspace keeps a half of it.

## Consequences

- **The #1514 check passes the other way round.** Under a permit for
  `dataset:alphaklinik-openehr-cdr` the loader gives SPE-1 all 6 patients and
  all 29 openEHR records with their L4 rows, provenance fields and the
  `OptedOut` label, refuses SPE-2 ("covers no dataset Limburg Medical Centre
  holds"), and refuses both once the permit is revoked
  ([`scripts/openehr/report/spe.md`](../../scripts/openehr/report/spe.md)).
- **What the access body decides is what moves.** One relationship decides
  both a transfer (the gate) and an SPE release (the loader); a new permit
  issued on `/compliance` scopes an extract without any change to the loader.
- **A hub without the grant makes no extract.** Until `seed-spe-permit.cypher`
  has run, `extract-all.sh` stops at SPE-1, on compose and in the Azure job
  `mvhd-spe-extract`. On Azure the order is: the seed (the demo-only phase
  is enough), then the extracts, then `--policy --workspaces`, since a new
  extract changes its digest and so the policy hash (ADR-069 decision 4,
  ADR-110 decision 2).
- **The halves move.** The split is now over the granted dataset's patients.
  A hub patient that is not `FROM_DATASET` `dataset:synthea-fhir-r4-mvd`
  (one added after that dataset's registration ran) is no longer released.
- **Patient level, not record level.** A patient the permit reaches through
  one dataset brings every clinical record one hop away, including records
  from datasets the permit does not grant, where datasets share a patient.
  Records carry no dataset link in general (only the old T2D seed writes
  `FROM_DATASET` on a record; openEHR records carry `sourceSystem`), so the
  loader cannot tell them apart yet.
- **A dataset that links everyone.** `register-fhir-dataset-hdcatap-spe2.cypher`,
  which `seed.sh` also runs on the hub, links every hub patient to
  `dataset:synthea-fhir-r4-spe2`, published by Limburg Medical Centre. A
  permit that granted it would send every patient to SPE-2. The seed grants
  it nothing; the registration file is meant for the workspace.
- `recordPermit` still creates the permit, `APPROVED` and without a dataset,
  when none exists. Such a permit now releases nothing until the access body
  grants it a dataset.

## Alternatives considered

- **Keep the split and the permit in the header only.** The finding of #1514:
  a permit that does not choose the data does not limit it.
- **Scope by `COVERS_DATA_FROM` a participant.** A holder, not a dataset: the
  permit would release everything the holder has.
- **Follow the DSP chain from the permit to a contract and its product.**
  The SPE permit has no contract, and `DESCRIBED_BY` runs both ways in the
  seeds.
- **`APPROVED_UNDER`.** The seed writes it from one dataset to every approval,
  so it says nothing about any one permit.
- **An empty extract when the permit covers nothing for an SPE.** It would
  start a workspace with nothing in it, and a hub that lost a grant would
  empty a workspace without anybody seeing why. A refusal is visible in the
  job's log and leaves the key in Trustee untouched.
- **Give a patient both holders hold alone to both workspaces.** The two
  workspaces would share a patient, against ADR-069, each with the other
  holder's records, and federated counts would count them twice.
- **Scope records, not patients.** Needs a dataset link on every record,
  which the FHIR loader does not write. Not decided here.

## Not decided here

- Withdrawing data from a running workspace when its permit is revoked: the
  key in Trustee and the workspace's lifetime are ADR-068's and ADR-069's.
- Record-level scoping (see Consequences).
- Datasets held by a participant that has no SPE: released to nobody until
  that participant has one.
