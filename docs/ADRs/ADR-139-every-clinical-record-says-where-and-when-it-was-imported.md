# ADR-139: Every clinical record says where it came from and when it was imported

Date: 2026-12-30

**Status:** Proposed (2026-12-30)
**Relates to:** [ADR-127](ADR-127-the-live-hub-gets-its-openehr-records-as-a-seed.md) (the openEHR import, unchanged), [ADR-122](ADR-122-the-omop-transform-reads-the-record-status.md), [ADR-135](ADR-135-the-question-assistant-leaves-out-records-that-did-not-happen.md)

## Context

An answer of the question assistant names the month of the newest record, but not when the hub last
read that record from its source. A record dated June can be current or two years stale.

Only two importers say so today. The openEHR import writes `sourceSystem`, `importedAt` and one
`Provenance` node per composition, with a `TARGET` relationship to every record. The document import
writes `importedAt` and a `Provenance` of the same kind. The FHIR loader, which brings in most
records, writes neither, and the demo seeds and the app do not either.

On 2026-12-30 the local hub held about 152,700 conditions, prescriptions, encounters, observations
and procedures. A `TARGET` relationship to each, from one node, would make that node very expensive
to pass for any query that walks relationships without naming their type.

## Decision

1. Every importer writes on each clinical record and patient:
   - `sourceSystem`: the first source, one of `openEHR`, `fhir-document`, `fhir-load`,
     `klarbefund-app`, `demo-seed`, `demo-generator`;
   - `importedAt`: when that source first wrote it;
   - `lastImportedAt`: when a source last wrote or confirmed it.
2. The first source stays. A later import that finds the record changes `lastImportedAt` only.
3. The FHIR loader writes one `Provenance` per run (`activity: 'fhir-load'`, when, which script, which
   dataset, how many bundles). Each record names it in `importRun`, a property and not a relationship.
   The openEHR and document imports keep their `TARGET` relationships, which are few per run.
4. A record without these properties has an unknown import time. No migration guesses one: the next
   run of the loader or seed fills it in.
5. The assistant's basis (`/nlq`, `basis.records[].imported`) shows the latest day from which at least
   five people have a record read from its source, the same small-group rule as for its month.
   Nothing is shown when that is unknown.

In force from the merge of this ADR's pull request.

## Consequences

- An answer can say that prescriptions reach December 2026 and were last read in on 30 December.
- "Which records did run X bring in?" is a property lookup. There is no index on `importRun`, because
  nothing asks it regularly.
- On the live hub the seeded records get the time with the next seed run, the Synthea records with the
  next run of the FHIR loader.
- OMOP rows carry no import time: they are derived from FHIR, and `basis` leaves it out for them.
- A workspace receives the properties with its next load, since the loader copies them.
- The FHIR facade does not deliver them yet. FHIR has `meta.source` and `meta.lastUpdated` for it.

## Alternatives considered

- **A `TARGET` relationship per record for every importer:** one model for all, but a node with more
  than 100,000 relationships per run.
- **One `Provenance` per patient and run:** fewer relationships per node, but thousands of new nodes
  with each run, to say what one property says.
- **Setting the import time of existing records to the day of the migration:** every record would
  have a time, and it would be wrong.
