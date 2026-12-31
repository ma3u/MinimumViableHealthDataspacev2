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

**Last updated:** 2026-12-31 · [All documents](../../README.md) · Previous: [UI](ui.md) · Next: [Neo4j](neo4j.md)

<!-- docs-index:end -->

Port 9090. NLQ resolves in 4 tiers: template → fulltext → GraphRAG → LLM
(source: ADR-020 baseline table). Federated `/federated/query` enforces
dual-side k-anonymity + caller ODRL — rules in `docs/architecture/federation.md`.
DCP discovery loop (`DCP_DISCOVERY_URL`) upserts participants — see
[participant-directory](../datamodels/participant-directory.md).
Endpoints: [neo4j-proxy-endpoints](../apis/neo4j-proxy-endpoints.md).
Tests: `services/neo4j-proxy/__tests__/` (Vitest + supertest, mocked driver).

A template matches only if it answers every word of the question (`answersFor`, #1581): "What are the
top conditions in women?" goes on to the next tier instead of being answered for everyone. The three
templates that search the catalogue look for the remaining words in the dataset itself (`$words`).
A disease from the glossary finds the datasets that carry its code, the code of a kind of it ("diabetes"
includes type 2), or one of its names in the title or description.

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

Questions no template answers go to a language model, and have a set of their own
(`fixtures/model-questions.json`): only the number is compared, whatever the model calls it. CI runs it
with a stand-in for the model on every pull request, and `nlq-model-questions.yml` with a real one,
each week and when the assistant changes. Locally: `npm run test:model` with `MODEL_QUESTIONS=1`,
`OLLAMA_URL` and `OLLAMA_MODEL`. An average over people is withheld by the small-group rule.

A model at its limit (429, 503 or 529) is asked once more if it names a wait of up to 15 seconds.
Otherwise the next connected model is asked, and if there is none the answer says that the model is
busy and when to ask again. On Azure the deployment's capacity sets that limit: 10 units are 10,000
tokens and 10 requests a minute for `gpt-5-mini`, and a question reserves up to 4,000 tokens for its
answer besides the prompt.

Full-text search answers the whole question or none of it (`wholeQuestionSearch()`): a record has to
match every word that is not filler, and a question with "not" or "without" is never searched. So
"cough" is answered by the search, and "How many women with cough are older than 60?" by the model.
Without a model the answer is that there is none.

What is wrong with the records themselves says `scripts/check-data-quality.sh`
(`neo4j/check-data-quality.cypher`): missing codes and names, codes in several units, records of
nobody, codes with contradicting names. The nightly run puts it in its summary.
