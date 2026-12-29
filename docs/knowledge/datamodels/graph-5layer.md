---
type: datamodel
title: 5-layer knowledge graph
description: The unifying model — dataspace, metadata, clinical, analytics, ontology — in one Neo4j database.
resource: neo4j/init-schema.cypher, docs/health-dataspace-graph-schema.md
tags: [neo4j, architecture]
generated: { by: claude-code/fable-5, at: 2026-07-15T15:30:23Z }
verified: { by: human:ma3u, at: 2026-07-15T15:30:23Z }
status: stable
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-21 · [All documents](../../README.md) · Previous: [catalog-enricher](../services/catalog-enricher.md) · Next: [Contract chain](dsp-contract-chain.md)

<!-- docs-index:end -->

L1 Dataspace Marketplace → L2 HealthDCAT-AP → L3 FHIR R4 → L4 OMOP CDM →
L5 Biomedical Ontology. Layers connect via `CODED_BY` (L3/L4 → L5) and
`MAPPED_TO` (L3 → L4). Layer accent colours are fixed in
`ui/src/lib/graph-constants.ts`. Diagram: `docs/diagrams/graph-5layer.mmd`.
Details: [fhir-r4-nodes](fhir-r4-nodes.md), [omop-cdm-nodes](omop-cdm-nodes.md),
[dsp-contract-chain](dsp-contract-chain.md), [healthdcat-ap](healthdcat-ap.md).
