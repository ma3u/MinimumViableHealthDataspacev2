---
type: runbook
title: Full JAD stack + seed phases
description: Start all 15 services on EDC 1.0 and seed them in the mandatory order.
resource: CLAUDE.md (Commands), jad/seed-all.sh, scripts/bootstrap-jad.sh
tags: [runbook, jad, docker]
generated: { by: claude-code/fable-5, at: 2026-07-15T15:30:23Z }
verified: { by: human:ma3u, at: 2026-07-15T15:30:23Z }
status: stable
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-21 · [All documents](../../README.md) · Previous: [Start the small stack](local-minimal-stack.md) · Next: [Azure deployment guide](../../azure-deployment-guide.md)

<!-- docs-index:end -->

Needs 8 GB Docker RAM.

1. `docker compose -f docker-compose.yml -f docker-compose.jad.yml up -d`
2. `./scripts/bootstrap-jad.sh` (idempotent; [vault](../services/vault.md) is
   file-backed since 2026-09-26, so a restart keeps its secrets).
3. `./jad/seed-all.sh`: phases 1–7 strictly sequential: identity layer,
   credential types, policies, data assets, negotiations, federated catalogue,
   transfers. Resume with `--from N`.
4. UI against this stack runs on port 3003; E2E:
   `PLAYWRIGHT_BASE_URL=http://localhost:3003 npm run test:e2e`.
