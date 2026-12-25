# ADR-125: A shared dataset's patients are shared out by a hash of their id

Date: 2026-12-25

**Status:** Accepted (2026-12-25, by the maintainer: "Accept and merge"); proposed 2026-12-25
**Amends:** [ADR-121](ADR-121-the-permit-chooses-what-an-spe-workspace-receives.md) decision 4 (how a dataset both holders hold is split). Everything else in ADR-121 stays. ADR-121 is not edited.
**Relates to:** [ADR-069](ADR-069-two-spe-workspaces-as-aci-confidential-containers.md) (the two workspaces), [ADR-110](ADR-110-a-workspace-starts-on-a-sealed-prebuilt-store.md) (the store is built from the extract)

## Context

The demo's SPE permit grants `dataset:synthea-fhir-r4-mvd`, which both clinics
hold. ADR-121 decision 4 splits such a dataset in halves of its patients
sorted by id: the first half to SPE-1 (AlphaKlinik Berlin), the rest to SPE-2
(Limburg Medical Centre).

Since [#1358](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1358)
the dataset has two sources. Synthea's patients have UUIDs as ids, which start
with `0` to `9` or `a` to `f`. The generator's 200 patients
([`generate-graph-seed.py`](../../scripts/generate-graph-seed.py)) are
`patient-2000` to `patient-2199`, and `p` sorts after all of those. So the cut
in the middle of the list falls between the two sources: SPE-1 gets only
Synthea patients and SPE-2 nearly only generated ones, which have far fewer
records.

The extracts of 2026-12-25, equal in patients, show it:

| Workspace | Patients |   Nodes | Relationships |
| --------- | -------: | ------: | ------------: |
| SPE-1     |      210 | 283,938 |       667,659 |
| SPE-2     |      211 |   5,160 |        10,580 |

Two things follow. A federated answer compares two sources, not two clinics:
nearly every laboratory value comes from one workspace. And SPE-1 carries the
whole load: its extract outgrew first Node's heap and then V8's longest string
([`gotchas.md`](../gotchas.md), 2026-12-23 and 2026-12-24), at a size SPE-2 is
nowhere near.

## Decision

1. **A patient's own id decides the workspace.** For a patient only datasets
   both holders hold reach, the lowest bit of the first byte of the SHA-256 of
   the id (`coalesce(resourceId, id, elementId)`, as before) says which: 0 is
   SPE-1, 1 is SPE-2 (`speOfPatient` in
   [`spes.ts`](../../services/spe-loader/src/spes.ts)).

2. **The rest of ADR-121 decision 4 stays.** A patient one holder's own dataset
   reaches goes to that holder; one that each holder's own dataset reaches goes
   to neither; no patient lands in two workspaces.

3. **The rule is pinned by a test.** Changing it moves patients between
   workspaces, so it takes a decision, not a refactoring.

## Consequences

- **Each source is spread over both workspaces.** The generator's 200 patients
  go 111 to SPE-1 and 89 to SPE-2. Synthea's 221 split close to evenly too:
  between 99 and 123 of them on SPE-2 in 90 % of 2,000 simulated sets of UUIDs.
  The live counts are known only after the next extract.
- **The larger workspace shrinks.** SPE-1's extract should fall to roughly half
  its size, since Synthea's patients carry nearly all the records. How evenly
  the records fall depends on which patients have the most (one has 6,998
  observations).
- **The two sides are not exactly equal in patients.** About half, not half.
- **A patient stays where they are when the dataset grows.** With halves, a new
  patient moved the cut, so somebody changed workspace.
- **A very small shared dataset can land on one side.** Six patients do so in
  about 3 % of cases. The other SPE is then refused with the reason, as ADR-121
  decision 5 has it.
- **It takes a rollout to matter.** The running workspaces keep the old split
  until `--extracts --rekey`, `--tls-keys`, `--policy` and `--workspaces` have
  run, for both SPEs in one go: a new extract for one next to an old one for the
  other would hold some patients twice.

## Alternatives considered

- **Every second patient of the sorted list.** Exactly even, but one new patient
  moves everybody sorted after them to the other workspace.
- **Balance by number of records.** Evener in size, but a patient's workspace
  would depend on everybody else's records and change with each of them.
- **Halves per source.** Needs the loader to know the sources, and the next one
  added would skew the split again.
- **Give each clinic a dataset of its own.** The honest model of two hospitals,
  and ADR-121 already supports it. It changes the catalogue, the offers and the
  demo's permit, so it is a decision of its own.
