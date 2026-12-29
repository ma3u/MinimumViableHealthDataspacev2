---
type: datamodel
title: DSP contract chain (L1)
description: The dataspace-protocol trust chain from offer to auditable transfer.
resource: .claude/rules/api-conventions.md (DSP contract chain), neo4j/register-dsp-marketplace.cypher, neo4j/seed-transfer-events.cypher
tags: [dsp, odrl, L1, audit]
generated: { by: claude-code/fable-5, at: 2026-07-15T15:30:23Z }
verified: { by: human:ma3u, at: 2026-07-15T15:30:23Z }
status: stable
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-21 · [All documents](../../README.md) · Previous: [The five layers](graph-5layer.md) · Next: [HealthDCAT-AP](healthdcat-ap.md)

<!-- docs-index:end -->

```
(:Participant)-[:OFFERS]->(:DataProduct)-[:GOVERNED_BY]->(:OdrlPolicy)
(:HDABApproval)-[:APPROVED]->(:Contract)
(:Contract {contractId, status, agreementDate, validUntil})-[:GOVERNS]->(:DataProduct)
(:TransferEvent {eventId, timestamp, consumerDid, providerDid, contractId})-[:UNDER]->(:Contract)
```

`TransferEvent` and `QueryAuditEvent` are append-only (compliance-layer skill).
Participant DIDs use `did:web` (5 fictional orgs — see the DID table in
`.claude/rules/api-conventions.md`). Directory fields:
[participant-directory](participant-directory.md).
