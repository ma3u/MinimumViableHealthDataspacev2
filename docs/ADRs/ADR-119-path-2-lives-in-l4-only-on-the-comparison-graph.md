# ADR-119: openEHR path 2 lives in L4 only on the comparison graph, and shares path 1's OMOP person

Date: 2026-12-22

**Status:** Accepted (2026-12-22, by the maintainer: "yes", to path 2 in the comparison graph only)
**Amends:** [ADR-116](ADR-116-openehr-is-an-optional-source-through-ehrbase-openfhir-and-eos.md) decision 3 (two paths into the graph, both kept, and compared): where path 2's rows are kept. ADR-116 is not edited.
**Relates to:** [ADR-098](ADR-098-omop-rows-are-keyed-by-their-cdm-id.md) (OMOP rows keyed by their CDM id), [ADR-062](ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md) (opt-out label)
**Tracks:** [#1386](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1386) A3 path 2

## Context

ADR-116 decision 3 keeps both paths from an openEHR CDR: path 1 (openFHIR, FHIR, L3, then
[`fhir-to-omop-transform.cypher`](../../neo4j/fhir-to-omop-transform.cypher) into L4) and path 2
(Eos into an OMOP Postgres, then a loader into L4, linked to path 1's nodes by `MAPPED_TO`).

With the vocabulary subset (#1501), Eos converts all nine test compositions. Writing its rows
into the same L4 as path 1 showed what "both kept" would do to the readers of L4:

- **Two OMOP persons per patient.** The transform finds a patient's person through
  `(Patient)-[:MAPPED_TO]->(OMOPPerson)`
  ([`fhir-to-omop-transform.cypher`](../../neo4j/fhir-to-omop-transform.cypher#L245-L246)). With a
  second person from path 2, it writes path 1's rows under both.
- **Path 1 would stop mapping.** The transform skips a record that is already `MAPPED_TO` an OMOP
  row of its kind
  ([L247](../../neo4j/fhir-to-omop-transform.cypher#L247)). A Condition that path 2 linked first
  never gets its path 1 row.
- **Every L4 reader would count an openEHR patient's events twice:** the SPE release
  ([`spe-loader/src/hub.ts`](../../services/spe-loader/src/hub.ts#L66)), the graph route
  ([`graph/route.ts`](../../ui/src/app/api/graph/route.ts#L445)), the NLQ schema
  ([`engine.ts`](../../services/neo4j-proxy/src/nlq/engine.ts#L688)), and twelve files that read
  the L4 labels.

And Eos keeps no link from a row to its composition: no composition uid on any row and an empty
`visit_source_value`, so a path 2 row can only be matched to path 1 by EHR, code and date.

## Decision

1. **Path 2's rows are loaded into L4 only on a throwaway comparison graph**, never on the hub's
   graph. The loader ([`scripts/openehr/path2.py`](../../scripts/openehr/path2.py)) refuses any Neo4j not
   named `openehr-path1*`, as path 1's `compare` does. The hub's graph keeps one path in L4, path 1, until the
   comparison report says which to trust; a later ADR decides that.
2. **One OMOP person per patient.** Path 2's events hang on the OMOP person path 1 made for the
   same patient (the EHR's subject). The CDM has one `person` row per person, and the hub's
   readers assume it.
3. **Path 2's event rows are their own nodes**, with the L4 labels and the CDM names path 1
   uses, plus `omopPath: 'eos'`, `sourceSystem: 'openEHR'` and `ehrId`. Each is keyed per
   ADR-098: the first 13 hex digits of the MD5 of an openEHR reference, here
   `openEHR/<CDM table>/<ehr id>/<source value>/<date>/<n>`, since Eos gives no composition
   uid to refer to (`n` numbers rows that are otherwise the same).
4. **`MAPPED_TO {path: 'eos'}`** links the path 1 node (L3) to the path 2 row it matches, by
   EHR, code and date. `lossOfDetail` on the edge lists what path 2 lost (`concept`, `unit`,
   `date`). A row with no path 1 counterpart is loaded and counted, not linked.
5. **The transform ignores path 2's rows.** Its "already mapped" checks count only rows without
   `omopPath`, so path 1 maps a record whatever path 2 did.
6. **Opt-out applies to path 2's rows too** (ADR-062): a row whose patient is `OptedOut` gets
   the label.

## Consequences

- The comparison report reads both paths side by side on one graph, row against row.
- The hub's analytics, SPE release, NLQ and UI need no change, and count nothing twice.
- Path 2 is not yet a source for research on the hub. Making it one needs either the decision
  that it replaces path 1 for openEHR holders, or every L4 reader filtering by path.
- A key is stable only as long as Eos's date is. Eos dates 6 of 9 visits and both procedures
  with the time it ran, not a clinical date, so those rows get a new key with every Eos run. The
  report counts them
  ([`path2.md`](../../scripts/openehr/report/path2.md)).
- Eos's observations (allergies) have nowhere to go: L4 has no `OMOPObservation` label. The
  loader counts them as not loaded.

## Alternatives considered

- **Path 2 in the hub's L4 too, readers filter by path.** Correct, but every L4 reader in the UI,
  the proxy and the SPE loader changes before the comparison has said path 2 is worth it. Not
  now.
- **Path 2 kept out of Neo4j, compared in Postgres.** Gives up `MAPPED_TO` and
  `lossOfDetail`, which ADR-116 asks the comparison to report. Rejected.
- **A second OMOP person for path 2.** The CDM has one person per person; readers would double
  count. Rejected.
