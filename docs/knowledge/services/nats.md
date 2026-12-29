---
type: service
title: NATS — async event bus
description: Message bus carrying crawled catalogs and the control plane's negotiation and transfer tasks.
resource: docker-compose.jad.yml, ACA app mvhd-nats, port 4222
tags: [nats, messaging]
generated: { by: claude-code/fable-5, at: 2026-07-15T15:30:23Z }
verified: { by: human:ma3u, at: 2026-07-15T15:30:23Z }
status: stable
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-29 · [All documents](../../README.md) · Previous: [Data plane](dataplane.md) · Next: [catalog-crawler](catalog-crawler.md)

<!-- docs-index:end -->

Key subject: `dataspace.catalog.raw` ([catalog-crawler](catalog-crawler.md) →
[catalog-enricher](catalog-enricher.md)). The EDC control plane queues its
negotiation and transfer tasks on it too (ADR-084). ACA gotcha: needs `--transport tcp` +
`--exposed-port` (docs/gotchas.md 2026-04-21).
