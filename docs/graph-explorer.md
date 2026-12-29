# Graph Explorer — Architecture & Usage Guide

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-29 · [All documents](README.md) · Previous: [A researcher finds data elsewhere](persona-journeys/data-user-federated-discovery.md) · Next: [Onboarding guide](onboarding-guide.md)

<details>
<summary>Contents</summary>

- [Layout: Persona Rings Around a Value Node](#layout-persona-rings-around-a-value-node)
- [Node Layers](#node-layers)
- [Colour System](#colour-system)
  - [Layer colours (defaults)](#layer-colours-defaults)
  - [Role-specific colours (override layer colour)](#role-specific-colours-override-layer-colour)
- [Trust Center — Cross-Provider Pseudonym Resolution](#trust-center--cross-provider-pseudonym-resolution)
- [Persona Views — "View as…"](#persona-views--view-as)
  - [API usage](#api-usage)
  - [Persona summary](#persona-summary)
  - [Persona color cues](#persona-color-cues)
- [Researcher Filter Presets](#researcher-filter-presets)
- [Node Sort Order Within Rings](#node-sort-order-within-rings)
- [Edge Validation — `GET /api/graph/validate`](#edge-validation--get-apigraphvalidate)
  - [Expected edge types (critical relationships)](#expected-edge-types-critical-relationships)
  - [Required node properties](#required-node-properties)
- [Should We Calculate Embeddings for Edges?](#should-we-calculate-embeddings-for-edges)
  - [When embeddings add value in this graph](#when-embeddings-add-value-in-this-graph)
  - [Why edges specifically are less useful than nodes](#why-edges-specifically-are-less-useful-than-nodes)
  - [How to add embeddings (Neo4j Community + OpenAI)](#how-to-add-embeddings-neo4j-community--openai)
  - [Recommendation](#recommendation)
- [Shared Constants — Single Source of Truth](#shared-constants--single-source-of-truth)

</details>

<!-- docs-index:end -->

The Knowledge Graph Explorer (`/graph`) visualises the 5-layer EHDS health
dataspace as a concentric ring layout around a persona value node. This document explains
the structure, colour system, persona-specific views, researcher filter
presets, validation rules, and the embedding trade-off analysis.

See also: [docs/persona-journeys.md](./persona-journeys.md) — per-persona
journey maps with entry points and EHDS article references.

---

## Layout: Persona Rings Around a Value Node

Nodes are pre-positioned in rings so physics simulation is skipped (instant
first paint). The centre holds a synthetic value node for the persona (for
example "My Researches" or "Govern the Dataspace", `PERSONA_VALUE_NODES`).
Each persona assigns every label to one of four rings by how relevant it is to
that persona (`PERSONA_RING_ASSIGNMENT`); a label it does not list goes to the
outermost ring. The radii are in `RING_RADII`:

```
                      ┌─ Ring 4 (r=580) ──────────────────────────┐
                 ┌─ Ring 3 (r=420) ──────────────────────────┐   │
            ┌─ Ring 2 (r=260) ────────────────────────────┐  │   │
       ┌─ Ring 1 (r=120) ────────────────────────────┐   │  │   │
       │  the labels the persona needs most          │   │  │   │
       │        ● value node (r=0)                   │   │  │   │
       └─────────────────────────────────────────────┘   │  │   │
```

The layer (L1 to L5) of a node sets its default colour, not its ring.

**Interaction**: Click a node to select it, centre on it and expand its
immediate Neo4j neighbours. Clicking the value node clears the active filter.
Press `Esc` to deselect.

---

## Node Layers

| Layer | Purpose                           | Key labels                                                                |
| ----- | --------------------------------- | ------------------------------------------------------------------------- |
| L1    | Dataspace governance              | Participant, DataProduct, Contract, HDABApproval, TrustCenter, SPESession |
| L2    | HealthDCAT-AP metadata            | HealthDataset, Distribution, EEHRxFProfile, EhdsPurpose                   |
| L3    | FHIR R4 clinical                  | Patient, Condition, Observation, Encounter, MedicationRequest             |
| L4    | OMOP CDM analytics                | OMOPPerson, OMOPConditionOccurrence, OMOPMeasurement, OMOPDrugExposure    |
| L5    | Biomedical ontology + credentials | SnomedConcept, ICD10Code, LoincCode, RxNormConcept, VerifiableCredential  |

---

## Colour System

### Layer colours (defaults)

| Layer            | Colour       | Hex       |
| ---------------- | ------------ | --------- |
| L1 Governance    | Slate        | `#94A3B8` |
| L2 HealthDCAT-AP | Muted teal   | `#7DD3C8` |
| L3 FHIR R4       | Mint         | `#86EFAC` |
| L4 OMOP CDM      | Lavender     | `#A5B4FC` |
| L5 Ontology      | Neutral gray | `#D4D4D8` |

### Role-specific colours (override layer colour)

Role colours are applied BEFORE the layer fallback so the most important node
types are immediately recognisable — they are the actors researchers interact
with most.

| Node type        | Colour | Hex       | Rationale                                                                              |
| ---------------- | ------ | --------- | -------------------------------------------------------------------------------------- |
| **Participant**  | Orange | `#F97316` | Key actors: data holders and researchers. Orange stands out against all layer colours. |
| **TrustCenter**  | Red    | `#EF4444` | EHDS Art. 50 pseudonym authority. Red distinguishes it from plain governance (slate).  |
| **HDABApproval** | Pink   | `#EC4899` | Authority decision nodes.                                                              |
| **SPESession**   | Amber  | `#F59E0B` | Active TEE sessions. Amber shows operational state.                                    |

---

## Trust Center — Cross-Provider Pseudonym Resolution

The Trust Center (Phase 18, EHDS Art. 50/51) is the critical node for
understanding how patient data can be linked across providers without exposing
real identities to researchers.

```
 Provider A                    Trust Center (MedReg DE/Limburg) SPE (TEE)
 ──────────                    ───────────────────────          ─────────
 Patient P1 ──► psn-a-P1 ──►  HMAC(studyId:provA:psn-a-P1)   │
                               HMAC(studyId:provB:psn-b-P1)    │
 Provider B                      └──► RPSN-X ──────────────────► aggregate
 ──────────                                                       only output
 Patient P1 ──► psn-b-P1 ──►                                     ≥ k=5
```

**Security model**:

- Provider pseudonyms (`ProviderPseudonym`) are never shared with researchers
- Research pseudonyms (`ResearchPseudonym`) are only visible inside the SPE
- The SPE enforces `outputPolicy: "aggregate-only"` with `k ≥ 5`
- Revocation deletes `LINKED_FROM` edges (HDAB-initiated unlinkability)
- Stateless mode: HMAC-SHA-256 — fast, no storage, irrevocable by design
- Key-managed mode: stored with revocation; keys split between TC and HDAB

**Graph nodes involved**:

```
(:Participant)-[:OFFERS]->(:DataProduct)
(:TrustCenter)-[:GOVERNED_BY]->(:HDABApproval)
(:TrustCenter)-[:RESOLVES_PSEUDONYMS_FOR]->(:HealthDataset)
(:TrustCenter)-[:MUTUALLY_RECOGNISES]->(:TrustCenter)   ← cross-border Art.51
(:TrustCenter)-[:MANAGES]->(:SPESession)
(:ResearchPseudonym)-[:LINKED_FROM]->(:ProviderPseudonym)
(:ResearchPseudonym)-[:USED_IN]->(:SPESession)
```

---

## Persona Views — "View as…"

The sidebar **"View as"** panel lets users switch the fetched subgraph
based on their role. Each persona runs a different Cypher query that
surfaces what that actor most needs to see.

### API usage

```
GET /api/graph                       → default researcher overview
GET /api/graph?persona=trust-center  → Trust Center operator view
GET /api/graph?persona=hospital      → Hospital / Data Holder view
GET /api/graph?persona=researcher    → Researcher / Data User view
GET /api/graph?persona=edc-admin     → EDC Admin operator view
GET /api/graph?persona=hdab          → HDAB Authority view
GET /api/graph?persona=patient       → Patient / Citizen view
```

Each response includes `{ nodes, links, persona, question }`.

### Persona summary

| Persona                    | Role           | Primary question                                                                     | Focus nodes                                             |
| -------------------------- | -------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| **Researcher overview**    | ALL            | What does the full 5-layer health dataspace look like?                               | All 5 layers                                            |
| **Trust Center operator**  | HDAB           | Which data flows am I resolving pseudonyms for?                                      | TrustCenter · SPESession · ResearchPseudonym            |
| **Hospital / Data Holder** | DATA_HOLDER    | What data do we offer? Who is using it? What contracts are active?                   | Participant · HealthDataset · Contract · HDABApproval   |
| **Researcher / Data User** | DATA_USER      | Which datasets can I use? How do I get access? What analytics can I run?             | HealthDataset · OMOPPerson · SnomedConcept · SPESession |
| **EDC Admin**              | EDC_ADMIN      | Who are my participants? What contracts and transfers are live?                      | Participant · DataProduct · Contract · TransferEvent    |
| **HDAB Authority**         | HDAB_AUTHORITY | What approvals are pending? Which policies govern data use? Are contracts compliant? | HDABApproval · VerifiableCredential · TrustCenter       |
| **Patient / Citizen**      | PATIENT        | What health data do I have? Who is using it? What research can I join?               | Patient · Condition · PatientConsent                    |

### Persona color cues

Switching persona does **not** change node colors — role colors are stable:

- **Participant** (orange `#F97316`): always the key actors, regardless of persona
- **TrustCenter** (red `#EF4444`): visible in trust-center and HDAB views
- **HDABApproval** (pink `#EC4899`): prominent in hospital and HDAB views
- **SPESession** (amber `#F59E0B`): visible in trust-center and researcher views

The "View as" selection changes _which nodes are fetched_, while the
filter presets change _which fetched nodes are highlighted_. They can be
combined: e.g. "Hospital" persona + "Dataset catalog" filter.

---

## Researcher Filter Presets

The sidebar filter panel answers specific research questions by highlighting
relevant nodes (full opacity) and dimming everything else (15% opacity). Click
the same preset again to reset.

| Preset                         | Question answered                                                              | Key labels shown                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| **Who's in the dataspace?**    | Which organisations hold or use data, and under what contracts?                | Participant, Organization, DataProduct, Contract, HDABApproval, OdrlPolicy, VerifiableCredential                          |
| **Pseudonym resolution chain** | How do provider-specific pseudonyms map to cross-provider research pseudonyms? | TrustCenter, SPESession, ResearchPseudonym, ProviderPseudonym, HDABApproval, Participant, Organization                    |
| **HDAB approval chain**        | What is the governance path from application to approved access?               | HDABApproval, AccessApplication, Contract, DataProduct, Participant, VerifiableCredential                                 |
| **Dataset catalog**            | What HealthDCAT-AP datasets are available and how are they distributed?        | HealthDataset, Distribution, DataProduct, Catalog, EEHRxFProfile, NationalProfile, EhdsPurpose                            |
| **Clinical cohort**            | What patient conditions are in scope, with SNOMED CT and ICD-10 coding?        | Patient, Condition, Observation, Encounter, Procedure, MedicationRequest, SnomedConcept, ICD10Code                        |
| **OMOP analytics**             | What OMOP CDM research data exists, with drug and measurement concepts?        | OMOPPerson, OMOPConditionOccurrence, OMOPMeasurement, OMOPDrugExposure, OMOPProcedureOccurrence, RxNormConcept, LoincCode |

---

## Node Sort Order Within Rings

Nodes are sorted within each ring by `LABEL_SORT_ORDER` so related types
cluster together clockwise from 12 o'clock:

| Ring | Order                                                                                                                                                                                                                 |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1   | Participant → Organization → DataProduct → OdrlPolicy → Contract → HDABApproval → AccessApplication → ContractNegotiation → DataTransfer → Catalog → TrustCenter → SPESession → ResearchPseudonym → ProviderPseudonym |
| L2   | HealthDataset → Distribution → EhdsPurpose → EEHRxFProfile → EEHRxFCategory → ContactPoint                                                                                                                            |
| L3   | Patient → Encounter → Condition → Observation → Procedure → MedicationRequest                                                                                                                                         |
| L4   | OMOPPerson → OMOPConditionOccurrence → OMOPMeasurement → OMOPDrugExposure → OMOPProcedureOccurrence → OMOPVisitOccurrence                                                                                             |
| L5   | SnomedConcept → ICD10Code → LoincCode → RxNormConcept → VerifiableCredential → TransferEvent                                                                                                                          |

---

## Edge Validation — `GET /api/graph/validate`

The validation endpoint reports:

| Field                 | Description                                                                   |
| --------------------- | ----------------------------------------------------------------------------- |
| `summary`             | `{ totalNodes, totalEdges, issueCount }`                                      |
| `nodeCounts`          | Count per label, flagged if `known: false` (not in LABEL_LAYER)               |
| `edgeCounts`          | Count per relationship type, flagged if `defined: false` (not in VALID_EDGES) |
| `orphans`             | Nodes with zero relationships                                                 |
| `missingProps`        | Nodes missing their required identifying properties                           |
| `unknownLabels`       | Neo4j labels not mapped in LABEL_LAYER                                        |
| `unexpectedEdgeTypes` | Relationship types between known labels that aren't in the VALID_EDGES list   |
| `validEdgeRules`      | The full list of expected `{ type, from, to }` triples                        |

### Expected edge types (critical relationships)

```
L1 Governance
  (Participant)-[:OFFERS]->(DataProduct)
  (DataProduct)-[:GOVERNED_BY]->(OdrlPolicy)
  (Contract)-[:GOVERNS]->(DataProduct)
  (HDABApproval)-[:APPROVED]->(Contract)
  (Participant)-[:SUBMITTED]->(AccessApplication)

L1→L2
  (DataProduct)-[:DESCRIBED_BY]->(HealthDataset)

L2 HealthDCAT-AP
  (HealthDataset)-[:HAS_DISTRIBUTION]->(Distribution)
  (HealthDataset)-[:CONFORMS_TO]->(EEHRxFProfile)
  (Distribution)-[:CONFORMS_TO]->(NationalProfile)

L3 FHIR R4
  (Patient)-[:HAS_CONDITION]->(Condition)
  (Patient)-[:HAS_OBSERVATION]->(Observation)
  (Patient)-[:HAS_ENCOUNTER]->(Encounter)
  (Patient)-[:HAS_MEDICATION_REQUEST]->(MedicationRequest)
  (Patient)-[:HAS_PROCEDURE]->(Procedure)

L3→L4 (FHIR to OMOP CDM)
  (Patient)-[:MAPPED_TO]->(OMOPPerson)
  (Encounter)-[:MAPPED_TO]->(OMOPVisitOccurrence)
  (Condition)-[:MAPPED_TO]->(OMOPConditionOccurrence)
  (Observation)-[:MAPPED_TO]->(OMOPMeasurement)
  (MedicationRequest)-[:MAPPED_TO]->(OMOPDrugExposure)
  (Procedure)-[:MAPPED_TO]->(OMOPProcedureOccurrence)

L3→L5 (coding)
  (Condition)-[:CODED_BY]->(SnomedConcept)
  (Condition)-[:CODED_BY]->(ICD10Code)
  (Observation)-[:CODED_BY]->(LoincCode)
  (MedicationRequest)-[:CODED_BY]->(RxNormConcept)

Phase 18: Trust Center
  (TrustCenter)-[:GOVERNED_BY]->(HDABApproval)
  (TrustCenter)-[:RESOLVES_PSEUDONYMS_FOR]->(HealthDataset)
  (TrustCenter)-[:MUTUALLY_RECOGNISES]->(TrustCenter)
  (TrustCenter)-[:MANAGES]->(SPESession)
  (ResearchPseudonym)-[:LINKED_FROM]->(ProviderPseudonym)
  (ResearchPseudonym)-[:USED_IN]->(SPESession)
```

### Required node properties

These labels, and Observation, the OMOP labels and the code labels, need at least one identifying property to be non-null:

| Label                | Required properties              |
| -------------------- | -------------------------------- |
| Participant          | `participantId`, `name`          |
| DataProduct          | `productId`, `name`              |
| Contract             | `contractId`                     |
| HDABApproval         | `approvalId`                     |
| HealthDataset        | `datasetId`, `title`             |
| Patient              | `resourceId`                     |
| Condition            | `resourceId`, `code`             |
| TrustCenter          | `name`, `did`                    |
| SPESession           | `sessionId`, `studyId`           |
| ResearchPseudonym    | `rpsnId`, `studyId`              |
| VerifiableCredential | `credentialId`, `credentialType` |

---

## Should We Calculate Embeddings for Edges?

**Short answer**: Not yet — but yes for specific use cases once the graph
stabilises.

**Status (2026-12-21):** the graph has node embeddings since Phase 25
([#13](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/13),
[ADR-019](ADRs/ADR-019-gds-apoc-azure-ai-foundry-graphrag.md)): structural
FastRP ones through the GDS plugin on Neo4j Community
(`neo4j/register-embeddings-fastrp.cypher`, `docker-compose.yml`) and optional
Azure OpenAI ones (`neo4j/register-embeddings-aoai.cypher`), each with a native
vector index, used by the proxy's GraphRAG path
(`services/neo4j-proxy/src/graphrag.ts`). The analysis below is the reasoning
from before that. `GET /api/graph/search` was not built.

### When embeddings add value in this graph

| Use case                                                 | Embedding target                            | Model                  | Value                                                            |
| -------------------------------------------------------- | ------------------------------------------- | ---------------------- | ---------------------------------------------------------------- |
| Semantic dataset search ("find datasets about diabetes") | `HealthDataset.title + description`         | text-embedding-3-small | High — replaces exact keyword search                             |
| Similar condition clustering                             | `Condition.display + SnomedConcept.display` | text-embedding-3-small | Medium — groups ICD-10 + SNOMED synonyms                         |
| Policy similarity ("find contracts like mine")           | `OdrlPolicy` serialised JSON                | text-embedding-3-small | Medium — surfaces equivalent policies with different identifiers |
| Trust center provenance matching                         | Edge narrative (provider + TC + study)      | text-embedding-3-small | Low — deterministic HMAC is already exact                        |

### Why edges specifically are less useful than nodes

Embeddings capture semantic meaning of text. Edges in this graph are typed
relationships (`CODED_BY`, `GOVERNS`, `GOVERNED_BY`) — they carry no
free text, only structure. Embedding _edge labels_ adds no signal beyond what
the type name already provides.

**Embed nodes, not edges.** Specifically:

- `HealthDataset.title` + `description`
- `Condition.display`
- `DataProduct.name` + `description`
- `SnomedConcept.display`

### How to add embeddings (Neo4j Community + OpenAI)

Neo4j Community edition does **not** include the Graph Data Science (GDS)
library needed for `node2vec` or `fastRP`. The practical approach is:

```cypher
// 1. Fetch node text in batches from the proxy
// 2. Call OpenAI text-embedding-3-small (already configured via TC_HMAC_KEY env)
// 3. Store as a float array property:
MATCH (ds:HealthDataset) WHERE ds.datasetId = $id
SET ds.embedding = $vector          // 1536-dim float array

// 4. Cosine similarity search (Neo4j 5.x native):
MATCH (ds:HealthDataset)
WHERE ds.embedding IS NOT NULL
WITH ds,
     reduce(dot = 0.0, i IN range(0, size(ds.embedding)-1) |
       dot + ds.embedding[i] * $queryVector[i]) AS dotProduct,
     sqrt(reduce(n1 = 0.0, i IN range(0, size(ds.embedding)-1) |
       n1 + ds.embedding[i]^2)) AS norm1,
     sqrt(reduce(n2 = 0.0, i IN range(0, size($queryVector)-1) |
       n2 + $queryVector[i]^2)) AS norm2
RETURN ds.title, dotProduct / (norm1 * norm2) AS similarity
ORDER BY similarity DESC LIMIT 10
```

### Recommendation

1. **Now**: Use Neo4j full-text search for graph node search — already fast
   and zero infrastructure cost.
2. **Phase 19 candidate**: Add `GET /api/graph/search?q=<semantic-query>` that
   embeds the query text and runs cosine similarity against pre-computed
   `HealthDataset.embedding` and `DataProduct.embedding` properties.
3. **Not worth doing**: Embedding edge types (`CODED_BY`, `GOVERNED_BY`) —
   the typed graph structure already encodes this information precisely.
4. **Skip Neo4j GDS**: Would require upgrading to Enterprise edition. The
   OpenAI + Cypher cosine approach above works on Community edition and is
   cheaper to maintain.

---

## Shared Constants — Single Source of Truth

All layer/colour/filter configuration lives in:

```
ui/src/lib/graph-constants.ts
```

Imported by:

- `ui/src/app/api/graph/route.ts` — overview query
- `ui/src/app/api/graph/expand/route.ts` — neighbour expansion
- `ui/src/app/api/graph/validate/route.ts` — validation report
- `ui/src/app/graph/page.tsx` — client-side rendering and filter presets
- `ui/src/app/graph/_lib/graph-text.ts`: the texts of the page
- `ui/src/lib/spe-import.ts`: the import into a processing environment

This ensures layer colours, sort orders, and filter preset labels stay
consistent between the API and the UI without duplication.
