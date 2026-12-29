# Federated Catalog Discovery — Architecture

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-25 · [All documents](../README.md) · Previous: [Architecture diagrams](../architecture-diagrams.md) · Next: [Graph schema](../health-dataspace-graph-schema.md)

<details open>
<summary>Contents</summary>

- [Component flow](#component-flow)
- [Freshness SLA](#freshness-sla)
- [Privacy rules on the federated query path](#privacy-rules-on-the-federated-query-path)
  - [Who belongs to the federation](#who-belongs-to-the-federation)
  - [The same rules on every question](#the-same-rules-on-every-question)
  - [Where the two SPEs run](#where-the-two-spes-run)
- [Operational surfaces](#operational-surfaces)

</details>

<!-- docs-index:end -->

**Tracks:** [ADR-020](../ADRs/ADR-020-cross-participant-dataset-discovery.md) ·
[Issue #8](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/8) ·
Phase 26 in [planning-health-dataspace-v2.md](../planning-health-dataspace-v2.md)

How a natural-language question like _"find diabetes datasets across German
hospitals"_ reaches datasets published by participants we never pre-configured.

## Component flow

```mermaid
sequenceDiagram
    autonumber
    participant TA as DCP Trust Anchor
    participant PX as neo4j-proxy
    participant N4 as Neo4j (L1/L2)
    participant CR as catalog-crawler (ACA job, */5 min)
    participant DSP as Participant DSP endpoints
    participant NB as NATS (dataspace.catalog.raw)
    participant EN as catalog-enricher
    participant UI as UI /query · /data/discover

    TA-->>PX: participants[] (DCP discovery tick, DCP_DISCOVERY_URL)
    PX->>N4: MERGE (:Participant {source:'dcp'})
    Note over N4: /admin/participants CRUD adds<br/>business/private wallets the same way
    CR->>N4: read crawl targets (dspCatalogUrl, crawlerEnabled)
    CR->>DSP: DSP catalog request (crawler DID)
    DSP-->>CR: DCAT catalog (JSON-LD)
    CR->>NB: publish raw catalog
    NB-->>EN: durable consumer "enricher"
    EN->>N4: MERGE (:HealthDataset {source:'federated', publisherDid})<br/>+ :OdrlPolicy + :CatalogEnrichmentEvent
    UI->>PX: /nlq "find diabetes datasets across German hospitals"
    PX->>N4: federated_dataset_search template (L1 × L2 × L5)
    N4-->>UI: datasets incl. source='federated' publishers
```

## Freshness SLA

The crawler runs as ACA job `mvhd-catalog-crawler` on a `*/5 5-17 * * 1-5`
schedule (every five minutes, weekdays 05:00 to 17:55 UTC, [`catalog-crawler.yml`](../../.github/workflows/catalog-crawler.yml)); the enricher consumes durably, so a participant added through
`/admin/participants` (or discovered via DCP) surfaces in Discover/NLQ within
**≤ 5 minutes** — no service restart anywhere. `HealthDataset.lastSeenAt`
records the last successful crawl per dataset.

## Privacy rules on the federated query path

Enforced in `services/neo4j-proxy/src/routes/federated.ts` (`POST /federated/query`):

1. **Read-only Cypher** — write patterns (incl. `CALL { CREATE … }`) are
   rejected with 403 before dispatch.
2. **Caller-side ODRL** — the caller's `odrlScope` is evaluated first:
   temporal validity (`checkOdrlTemporal`) and the re-identification
   prohibition heuristic (`checkReIdentification`, name × birth × geo).
3. **Only aggregates across the federation** (#1236; draft SPE implementing
   act Art. 2(12), 18(2)(e), (g)) — a query that would return a list of
   records about persons (it reads `Patient`, `OMOPPerson` or a clinical
   label and does not `count` or `sum`) is **not sent to any SPE**: no source
   data leaves an instance. The answer is empty with `{ aggregateSuppressed:
true, suppressionReason: "row_level_in_federation" }`, and `/query` says
   why (`isRowLevelAboutPersons`, `withheldRowLevel` in
   `packages/query-rules/src/k-anonymity.ts`).
4. **Counts masked per SPE** — each SPE's counts below
   `max(minK, MIN_COHORT_SIZE)` (default 5) become `"<5"` on their own,
   before the answers are put side by side, so no SPE's small count reaches
   the caller (`federatedAnswer`). Totals across SPEs use `combineCounts`
   (`/federated/stats`), which never gives a hidden count back.
5. **Audit** — every federated query writes a `:QueryAuditEvent` with
   `federated: true`, `contributors: [labels]`, `aggregateSuppressed`, and
   `suppressionReason`, so EHDS Art. 53 transparency reports show _who we
   asked_ alongside _what we answered_.
6. **One id per federated query** ([ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md)
   decision 4; draft Art. 18(2)(f)): `/federated/query`, `/federated/stats`
   and `/nlq` with `federated: true` give each query a `federationQueryId`
   (UUID v4). It is a detail of the `QueryAuditEvent` and a property of its
   `:AuditEvent` node, a field of the answer and its `X-Federation-Query-Id`
   header, the transaction metadata each workspace receives
   (`{federationQueryId, app: "mvhd-federation"}`), and a field of the log
   line `federated query dispatched` the coordinator writes per workspace,
   beside the W3C `trace_id` (`src/federation-query.ts`). `/federated/stats`
   is on the audit chain too, and answers 503 when it cannot be recorded. A
   question of one SPE is not federated and has no id.

### Who belongs to the federation

The members are listed in one register, `ui/src/lib/federation-members.ts`
(ADR-100 decision 5; draft Art. 18(1)): each workspace is a HealthDCAT-AP
`dcat:DataService` with its operator, its dataset, its membership status
(`admitted`, `suspended`, `excluded`), the date it was admitted, the
agreement version and the attestation it needs. The register is public as
JSON-LD at `/federation/members.jsonld` on the hub and in the static
documentation site, so no anonymous route is needed (ADR-044), and the PR
Gate validates it with the official SHACL. `/catalog` shows it to a
signed-in participant. Each workspace's registration cypher writes the same
`(:DataService {serviceId: 'service:spe-<n>'})-[:SERVES_DATASET]->(:HealthDataset)`
into its own graph; a UI unit test keeps the three equal. Admission,
suspension and exclusion follow the
[federation agreement](../governance/federation-agreement.md).

### The same rules on every question

The Federated button on `/query` asks `POST /nlq` with `federated: true`, which
runs the template's Cypher on every SPE. Until 2026-10-30 that path merged the
answers without k-anonymity, so an age group of one person left as `count: 1`,
and a question asked of one SPE listed groups of one patient too. Every `/nlq`
answer, from one SPE or from several, and `/federated/query` now share
`packages/query-rules/src/k-anonymity.ts`, which each workspace's gateway
masks with too (ADR-100 decision 2):

- An answer that does not read persons (no `Patient`, `OMOPPerson` or clinical
  label, including inside the Art. 71 label expression `(Patient)&!OptedOut`)
  is not filtered: a count of datasets identifies nobody.
- An aggregate answer (its final RETURN returns a count) has every count
  below k shown as `"<5"`, as the Art. 69 statistics do
  (`ui/src/lib/statistics.ts`), and with it every column the Cypher computes
  from counts, a percentage among them. `suppressionReason` is `"small_cells"`.
- A count in a form the mask cannot see is refused before any SPE is asked
  (`packages/query-rules/src/answer-shape.ts`, #1236). The mask hides a whole
  number below k, so `toString(count(p))`, `count(p) + 0.5`, `count(p) * 2`
  or `count(p) > 2` would pass it, and `collect`, `min`, `avg` or `sum` of a
  property next to a count are the persons' own values. A value computed from
  counts goes out only if every count it uses is returned too, and is masked
  with them. A WITH that keeps groups by their size (`WITH gender, count(p) AS
n WHERE n = 3`) is refused as well; filtering on a count per person
  (`WITH p, count(c) AS n WHERE n > 2`) is not. The answer is a 403 with the
  column and the reason; a refused shape that reaches the mask anyway is
  withheld as `"disguised_count"`.
- Who a patient is never leaves, as a key beside a count either: the mask
  hides `count: 1`, not the name next to it. `/federated/query`, a federated
  `/nlq` and each workspace's gateway refuse a query that reads a patient's
  name, address, record id (`personId`, `id(p)`, `elementId(p)`), returns a
  birth date or the node itself (`packages/query-rules/src/patient-identity.ts`).
  A patient is found by label, by label expression, by a clinical
  relationship (`(n)-[:HAS_CONDITION]->`), and, in a workspace, any node
  with no label may be one.
- A row-level answer about persons is not asked of a federation (rule 3);
  from one SPE it keeps the earlier group rule (`suppressSmallGroups`).

The response carries `minKApplied`, `filtered`, `aggregateSuppressed` and
`suppressionReason`, the audit record the suppression, and `/query` shows it
as a `k = 5` badge. An Art. 69 statistic (`ui/src/lib/statistics.ts`) counts a
cell that arrives as `"<5"` among its suppressed cells.

A question about the SPEs themselves ("How many SPEs can I access?") is the
`spe_access` template: it asks every SPE, Federated button or not.

### Where the two SPEs run

How the workspaces are built from confidential containers, attested and
unlocked is explained in
[the secure processing environment](../developer/secure-processing-environment.md).

| Stack                       | SPE-1 (AlphaKlinik Berlin)                            | SPE-2 (Limburg Medical Centre)                     |
| --------------------------- | ----------------------------------------------------- | -------------------------------------------------- |
| Compose                     | the hub graph `neo4j` (Bolt 7687)                     | `neo4j-spe2`, profile `federated` (Bolt 7688)      |
| Compose + `trustee` overlay | workspace `neo4j-spe1` (Bolt 7689), loaded per permit | `neo4j-spe2`, loaded per permit, store in memory   |
| Azure (ADR-069, phase 21)   | ACI confidential group `mvhd-spe-1`, Bolt with TLS    | ACI confidential group `mvhd-spe-2`, Bolt with TLS |
| GitHub Pages                | fixtures                                              | none                                               |

Each workspace holds about half of the hub's synthetic patients (a hash of the
patient's id says which workspace,
[ADR-125](../ADRs/ADR-125-a-shared-datasets-patients-are-shared-out-by-a-hash-of-their-id.md)), with their FHIR
records, OMOP rows and codes, the schema and its HealthDCAT-AP registration.
It never holds a record the Klarbefund app or a PID created or connected to.
`services/spe-loader` makes the extract from the hub graph, seals it with
AES-256-GCM under a key per permit and puts the key into the access body's
Trustee; the workspace gets the key only after attesting (ADR-068), decrypts
and loads, and records the attestation (`SpeAttestation`, `SpeEvent`). The
proxy shows them on `GET /spe/status` (read only) and its sync, every
minute, appends the events to the audit chain `spe` (ADR-045) and carries
the hub's Art. 71 opt-outs into the workspaces: a person who opts out after
the extract was sealed stops counting there within one sync interval
(ADR-062, ADR-069).

Locally: `docker compose -f docker-compose.yml -f docker-compose.jad.yml -f
docker-compose.trustee.yml --profile federated up -d --build`, with Trustee's
sample attester and the label "Simulated attestation". On Azure:
`scripts/azure/21-aci-confidential-spe.sh` (`--trustee`, `--extracts`,
`--policy`, `--workspaces`, `--wire-proxy`, `--check`): the SEV-SNP report's
HOST_DATA is the hash of the group's ccePolicy, which is the permit's policy
hash, so the label is "Attested: confidential workload". The proxy pins the
workspaces' CA, keeps retrying a workspace for ten minutes when it is not up,
and never asks the hub graph in its place; `offhours.sh` stops and starts
both groups with the stack (ADR-053, as extended by ADR-069). Without the
overlay or phase 21, SPE-1 is the hub graph and holds every patient, so a
federated total counts SPE-2's patients twice.

Publisher-side ODRL policies arrive verbatim as `:OdrlPolicy` nodes via the
enricher and are enforced at negotiation time (`/negotiate`); VC-gated
dataset visibility (e.g. requiring a DataQualityLabelCredential before a
dataset surfaces at all) stays on the Phase 26 deferred list alongside the
`federation-ops` Grafana board.

## Operational surfaces

| Surface                | Purpose                                                             |
| ---------------------- | ------------------------------------------------------------------- |
| `/admin/participants`  | Directory CRUD — add/remove crawl targets without restarts          |
| `/data/discover`       | Dual-source browse (EDC assets + HealthDCAT-AP, federated included) |
| `/query`               | NLQ incl. `federated_dataset_search` template                       |
| `/admin/audit`         | `:QueryAuditEvent` log incl. federated + suppression fields         |
| `GET /federated/stats` | Contributor/SPE health                                              |
