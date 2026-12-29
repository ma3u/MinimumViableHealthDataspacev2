---
type: service
title: catalog-enricher — DSP→HealthDCAT-AP mapper
description: NATS durable consumer that MERGEs crawled catalogs into Neo4j L2 as federated datasets.
resource: services/catalog-enricher/ (Python), ACA app mvhd-catalog-enricher
tags: [federation, enricher, issue-8]
generated: { by: claude-code/fable-5, at: 2026-07-15T15:30:23Z }
verified: { by: human:ma3u, at: 2026-07-15T15:30:23Z }
status: stable
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-21 · [All documents](../../README.md) · Previous: [catalog-crawler](catalog-crawler.md) · Next: [The five layers](../datamodels/graph-5layer.md)

<!-- docs-index:end -->

Durable consumer `enricher` on `dataspace.catalog.raw`; writes idempotent
`MERGE`-only Cypher: `:HealthDataset {source:'federated', publisherDid,
lastSeenAt}`, `:OdrlPolicy` verbatim, `:CatalogEnrichmentEvent` audit
(source: Phase 26c spec in `docs/planning/cross-cutting-and-architecture.md`).
Deploy workflow: `.github/workflows/catalog-enricher.yml` (there is no
numbered enricher script in `scripts/azure/`).
