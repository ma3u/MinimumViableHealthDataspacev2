# ADR-127: The live hub gets its openEHR records as a seed

Date: 2026-12-26

**Status:** Accepted (2026-12-26, by the maintainer: "Accept ADR-127"); proposed 2026-12-26
**Tracks:** [#1386](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1386) step A9
**Amends:** [ADR-116](ADR-116-openehr-is-an-optional-source-through-ehrbase-openfhir-and-eos.md) decision 6 (openEHR is off by default). The stack stays off by default and off Azure; its synthetic records come with the seeds. ADR-116 is not edited.
**Relates to:** [ADR-053](ADR-053-everything-stops-off-hours.md) (off hours), [ADR-062](ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md) (Art. 71), [ADR-104](ADR-104-who-produced-a-record-is-a-node-in-l3.md) (provenance), [ADR-121](ADR-121-the-permit-chooses-what-an-spe-workspace-receives.md) and [ADR-125](ADR-125-a-shared-datasets-patients-are-shared-out-by-a-hash-of-their-id.md) (what an SPE receives), [ADR-124](ADR-124-app-accounts-stay-out-of-the-omop-layer.md) (app accounts)

## Context

The openEHR demo runs on a laptop only. A visitor of the live hub sees no
diagnosis with an openEHR source and no openEHR dataset in the catalogue.

Showing it live the way it runs locally takes EHRbase, openFHIR and Eos, their
two Postgres databases and a MongoDB on Azure: six more containers to pay for,
patch and stop off hours, for nine compositions that never change.

What path 1 makes of those compositions is already in the repository. The
[round trip workflow](../../.github/workflows/openehr-roundtrip.yml) fails when
the committed compositions or openFHIR's FHIR differ from a fresh run.

## Decision

1. **The live hub gets path 1's result, not the stack.**
   [`hub_seed.py`](../../scripts/openehr/hub_seed.py) writes
   [`seed-openehr-records.cypher`](../../neo4j/seed-openehr-records.cypher) from
   the committed files, with path 1's own matching and refusal rules and the
   loader's own statements. A unit test in the PR Gate fails when the file is
   stale.
2. **It behaves as an import does.** A record the patient already has is
   confirmed by the import's `Provenance`, not written twice. A person the graph
   does not hold gets nothing. A record written for a person who opted out
   carries `OptedOut`.
3. **App accounts and sandbox patients get nothing**, since they may be a real
   person's.
4. **The seed says it is one.** Its `Provenance` nodes carry `seededFrom`, the
   file. The composition and EHR ids are derived from that file and name nothing
   in a running CDR.
5. **`neo4j/seed.sh` runs it** in the full and `demo-only` phases, after the
   seeds whose records it confirms, and alone with `SEED_PHASE=openehr-only`.
   Every graph seeded by that script has these records, CI's and a developer's
   too.

## Consequences

- No new container, no new cost and nothing more to stop off hours.
- The live hub shows the result of an import, never an import: no query to a
  CDR, and no Art. 9 read log for one. The
  [demo page](../developer/openehr-demo.md) says so, and running the overlay
  locally stays the way to see it.
- The dataset counts the people whose records the import only confirmed. Until
  now it counted those with a written record, so on a hub that has them all from
  its own seeds it had nobody.
- On a graph with the hub's full seed it confirms 20 records of four people and
  writes none, so what the SPE loader exports for either workspace does not
  change. A record it does write, on a graph that lacks it, travels with its
  patient at the next extract. The demo's SPE permit does not grant the new
  dataset.
- A merge loads nothing: the seed job is started by hand. After a merge, any
  full or `demo-only` run brings the records along, whatever it was started for.
- When the templates, mappings or openFHIR change, the round trip changes the
  committed files, the unit test asks for a new seed, and the live graph gets it
  with the next seed run, not with the deploy. A record the new version no longer
  has stays until someone removes it.

## Alternatives considered

- **The openEHR stack on Azure, stopped off hours.** The only way to query a
  live CDR. Six containers for nine fixed compositions. Not now; #1386 A9 stays
  open for a hub that needs it.
- **Run path 1 from a laptop against the live graph.** Needs the live graph's
  password outside Azure, and the next rebuilt graph would not have the records.
- **Only a catalogue entry.** A dataset with no people and no diagnosis that
  names it.
