---
type: service
title: neo4j-proxy — Express FHIR/OMOP/NLQ bridge
description: TypeScript Express service exposing FHIR, OMOP, catalog, NLQ (4-tier), federated query, and Trust Center endpoints over Neo4j.
resource: services/neo4j-proxy/src/ (index.ts, routes/, nlq/engine.ts), ACA app mvhd-neo4j-proxy
tags: [express, nlq, federated, port-9090]
generated: { by: claude-code/fable-5, at: 2026-07-15T15:30:23Z }
verified: { by: human:ma3u, at: 2026-07-15T15:30:23Z }
status: stable
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-30 · [All documents](../../README.md) · Previous: [UI](ui.md) · Next: [Neo4j](neo4j.md)

<!-- docs-index:end -->

Port 9090. NLQ resolves in 4 tiers: template → fulltext → GraphRAG → LLM
(source: ADR-020 baseline table). Federated `/federated/query` enforces
dual-side k-anonymity + caller ODRL — rules in `docs/architecture/federation.md`.
DCP discovery loop (`DCP_DISCOVERY_URL`) upserts participants — see
[participant-directory](../datamodels/participant-directory.md).
Endpoints: [neo4j-proxy-endpoints](../apis/neo4j-proxy-endpoints.md).
Tests: `services/neo4j-proxy/__tests__/` (Vitest + supertest, mocked driver).

Every tier's query runs through `forAssistant()`: without persons who opted out, app accounts, and
records whose status says the event did not happen (`NotRealised`,
[ADR-135](../../ADRs/ADR-135-the-question-assistant-leaves-out-records-that-did-not-happen.md)).

Every answer of `/nlq` carries `basis` (`src/nlq/basis.ts`, #1581): for each kind of record the query
reads, the latest month from which at least five people have one, the latest day from which at least five have one read from its source
([ADR-140](../../ADRs/ADR-140-every-clinical-record-says-where-and-when-it-was-imported.md)) and the share that carries a code, for
all such records on the hub; and how many people who opted out, app accounts and unrealised records
were left out. The record figures are kept for ten minutes. A federated answer says `workspaces`: the
workspaces do not report theirs yet.

Questions with known answers: `npm run test:questions` asks `/nlq` over a real, empty Neo4j and
compares the whole answer with numbers counted by hand (`__tests__/fixtures/question-set.json` and
`question-set.cypher`; how to start the database is in `__tests__/question-set.neo4j.test.ts`). A new
template that counts patients needs a question there. CI runs it in `test.yml`.
