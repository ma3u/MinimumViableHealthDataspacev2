# ADR-116: openEHR is an optional source, through EHRbase, openFHIR and Eos

Date: 2026-12-22

**Status:** Accepted (2026-12-22, by the maintainer: "Accept it")
**Tracks:** [#1386](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1386) step A0 (first named ADR-109, then ADR-115, both taken by other decisions since), from Discussion [#1385](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1385)
**Relates to:** [ADR-053](ADR-053-everything-stops-off-hours.md) (off hours), [ADR-062](ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md) (Art. 71 opt-out), [ADR-097](ADR-097-matchbox-runs-on-azure-with-its-packages-baked-in.md) (Matchbox validates EEHRxF), [ADR-098](ADR-098-omop-rows-are-keyed-by-their-cdm-id.md) and [ADR-112](ADR-112-omop-keys-are-64-bit-in-the-cdm-export.md) (OMOP keys), [ADR-103](ADR-103-code-mappings-are-versioned-nodes-in-l5.md) (code mappings), [ADR-104](ADR-104-who-produced-a-record-is-a-node-in-l3.md) (provenance)

## Context

Hospitals are procuring openEHR clinical data repositories (CDRs) with a FHIR access layer now,
and openEHR has no official EHDS interface. The parts exist but nobody has joined them end to end:
FHIRconnect mappings run by openFHIR (openEHR to FHIR), OMOCL mappings run by Eos (openEHR to
OMOP), the freshEHR/Nictiz European Patient Summary templates and mappings, and the Xt-EHR
logical models. #1386 plans how an openEHR CDR joins the hub as an EHDS participant: EEHRxF out
for primary use, OMOP, HealthDCAT-AP, opt-out and permit for secondary use, DSP and DCP as an
option.

Which software runs that, checked on 2026-12-21 (sources in the
[#1386 recommendation](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1386#issuecomment-7928767570)):

| Project                                                                                                        | Licence                                            | State on 2026-12-21                                                                                                                                       |
| -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [EHRbase](https://github.com/ehrbase/ehrbase)                                                                  | Apache-2.0                                         | [v2.40.0](https://github.com/ehrbase/ehrbase/releases/tag/v2.40.0), 2026-12-08                                                                            |
| [openFHIR](https://github.com/openFHIR/openfhir)                                                               | Apache-2.0                                         | [3.0.8](https://github.com/openFHIR/openfhir/releases/tag/3.0.8), 2026-11-30; the open-source build stores in MongoDB, Postgres is the Enterprise edition |
| [openfhir-hapi-interceptor](https://github.com/openFHIR/openfhir-hapi-interceptor)                             | Apache-2.0                                         | main, pushed 2026-12-15                                                                                                                                   |
| [Eos](https://github.com/SevKohler/Eos) with [OMOCL](https://github.com/SevKohler/OMOCL)                       | Apache-2.0                                         | main, pushed 2026-10-07                                                                                                                                   |
| [freshehr/EHDS](https://github.com/freshehr/EHDS)                                                              | MIT                                                | main, pushed 2026-11-17                                                                                                                                   |
| [FerroEHR](https://github.com/FerroHEALTH/FerroEHR), [FerroBRIDGE](https://github.com/FerroHEALTH/FerroBRIDGE) | BUSL-1.1 (GitHub shows NOASSERTION)                | production use needs a commercial licence; each version becomes Apache-2.0 four years after release                                                       |
| [freshehr/Open-health-stack](https://github.com/freshehr/Open-health-stack)                                    | no licence file                                    | runs the `openfhir-enterprise` image                                                                                                                      |
| Better Platform, ArcEHR                                                                                        | commercial; ArcEHR's Apache-2.0 release is planned | not available as open source                                                                                                                              |

EHRbase is the only production-grade openEHR CDR under an OSI licence. The hub is being
contributed to the Eclipse Foundation as Sanagora under Apache-2.0, so a dependency under
BUSL-1.1, or with no licence, cannot ship with it.

Two more questions #1386 left to this ADR:

- **Memory.** The JAD stack needs 8 GB of Docker memory and Matchbox takes about 3.5 GB more.
  The openEHR stack adds EHRbase and its Postgres, openFHIR and MongoDB, and Eos and an OMOP
  Postgres.
- **OHDSI vocabularies.** Eos looks up OMOP concepts in the vocabulary tables. Athena hands
  them out per personal account, and the full download includes vocabularies under their own
  licences (SNOMED CT, CPT4).

## Decision

1. **openEHR is a source, never the store.** Neo4j stays the hub's store; openEHR data arrives
   in L3 and L4 like any other source, with `sourceSystem: 'openEHR'`, `compositionUid` and
   `templateId` on each node and a `Provenance` node for the import (ADR-104). The openEHR
   reference model is not forked or extended.
2. **The stack is EHRbase, openFHIR and Eos with OMOCL, and nothing else is required.**
   - EHRbase is the reference CDR.
   - openFHIR, **open-source build with MongoDB**, converts between openEHR and FHIR. The
     `openfhir-enterprise` image is never used.
   - Eos with OMOCL fills OMOP CDM 5.4.
   - The freshEHR/Nictiz EHDS templates and FHIRconnect mappings are the baseline, not the CKM
     IPS template.
   - Templates and mappings are files under `services/openehr/` (`templates/*.opt`,
     `fhirconnect/*.yml`, `omocl/*`), mounted into openFHIR and Eos. Images are pinned by
     digest (ADR-029); the table above gives the versions to start from.
3. **Two paths into the graph, both kept, and compared.**
   - Path 1, primary use: openEHR, openFHIR, FHIR R4 bundles, `scripts/load_fhir_neo4j.py`,
     L3, then the existing `neo4j/fhir-to-omop-transform.cypher` into L4. It reuses everything
     and gives EEHRxF that Matchbox validates (ADR-097).
   - Path 2, secondary use: openEHR, Eos, OMOP Postgres, a loader into L4 keyed by CDM id
     (ADR-098, 64-bit per ADR-112), linked to the path 1 nodes by `MAPPED_TO`.
   - Both run, because path 1 is what the hub already trusts and path 2 is what the openEHR
     community uses for research. What each produces per concept, `lossOfDetail` on
     `MAPPED_TO` and the concept ids that fall to 0 go into a published comparison report.
4. **The hub talks to a CDR only through the openEHR REST API (ITS-REST 1.1) and AQL**, never
   through EHRbase internals. Any CDR that speaks them can run the same checks (#1386 A10).
5. **The hub's Art. 71 opt-out filter runs before every OMOP export, whatever the CDR does.**
   Opted-out persons are dropped by EHR id before Eos exports, and the `OptedOut` label
   (ADR-062) applies to imported nodes. A CDR that enforces a research objection itself does
   not remove the filter; the hub cannot assume another CDR does.
6. **The stack is a compose overlay, `docker-compose.openehr.yml`, off by default**, in the
   pattern of `docker-compose.matchbox.yml`. EHRbase and Eos get their own Postgres, not the
   shared JAD `postgres`. Azure comes only after Level 1 passes locally and in CI, and then
   the new Container Apps stop off hours with everything else (ADR-053).
7. **DSP and DCP stay optional.** Primary use (Level 1) and secondary use (Level 2) work
   without EDC. Offering the openEHR dataset over DSP 2025-1 with DCP 1.0 credentials, held by
   AlphaKlinik Berlin, is Level 3 and documented as optional.
8. **FerroBRIDGE and FerroEHR are a comparison, never a dependency.** If their licensor allows
   it in the open, non-production test bed, the same mapping files run through FerroBRIDGE and
   the differences go into the path comparison report. Without that written permission they
   stay out. Their upstream reports may become the conformance suite's first known issues, if
   the author agrees.
9. **CI uses a vocabulary subset, never an Athena download.**
   - A script builds the subset from the public OHDSI vocabulary service
     (`https://api.ohdsi.org/WebAPI/vocabulary`, no account), as
     `neo4j/seed-omop-concept-ids.cypher` and `scripts/nedrex/build_cohort.py` already do.
     It holds only the concepts the test templates and the hub's seeds use.
   - Vocabulary content in the repository follows the same SNOMED CT licence check as #1384.
   - A developer with an Athena account may mount a full download locally, from outside the
     repository; it is never committed, and CI never fetches it with a stored secret.

## Consequences

- An openEHR CDR can show it delivers EEHRxF and OMOP with nothing but open-source parts,
  and the report doubles as vendor-neutral evidence for a CDR tender.
- Every reusable piece is a file that belongs upstream: FHIRconnect mappings to the
  FHIRconnect library, OMOCL mappings to Eos, templates to openEHR International and
  freshEHR's EHDS IG (#1386 Part B).
- The default stack does not grow. Running openEHR needs the overlay and the memory for it;
  the combinations that fit in 8 GB are documented with the overlay.
- Path 2 is only as good as the subset: a concept missing from it falls to 0 in OMOP. The
  comparison report shows those, and the subset grows with the templates.
- Nothing shows yet that EHRbase enforces a research objection in the CDR. Decision 5 covers
  that for the hub; a gap it shows becomes an EHRbase enhancement issue with the failing
  test, and only then.
- If openFHIR's open-source build drops MongoDB, or a component changes its licence, this ADR
  is superseded rather than edited.

## Alternatives considered

- **FerroBRIDGE as the bridge.** The most complete EHDS bridge today, but BUSL-1.1 rules it
  out of an Apache-2.0 Eclipse project. Kept as a comparison (decision 8).
- **openFHIR Enterprise with Postgres.** Saves running MongoDB, needs a vendor licence.
  Rejected.
- **Our own openEHR mapping code in the neo4j-proxy.** Would rebuild FHIRconnect and OMOCL and
  give the community nothing it can reuse. Rejected.
- **Path 1 only.** Cheapest, but it never tests OMOCL, the route the openEHR community uses
  for research, and gives no comparison to publish. Rejected.
- **Path 2 only.** Primary use needs FHIR; OMOP is no patient summary. Rejected.
- **The overlay on by default.** Six more containers on every developer machine and in every
  CI job, for a source most runs do not need. Rejected.
- **Athena download in CI with a stored account.** An Athena account is personal, and the
  download carries vocabularies the hub may not redistribute. Rejected (decision 9).
