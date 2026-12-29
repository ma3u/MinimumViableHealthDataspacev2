---
type: service
title: "UI: Next.js 15 app router"
description: Unified frontend — 69 pages and 110 API route files on 2026-12-29 (the current count is in ui/src/app/docs/docs-facts.json), a view per role, dual live/static operation.
resource: ui/, ACA app mvhd-ui, https://ehds.mabu.red
tags: [nextjs, react, port-3000]
generated: { by: claude-code/fable-5, at: 2026-07-15T15:30:23Z }
verified: { by: human:ma3u, at: 2026-07-15T15:30:23Z }
status: stable
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-29 · [All documents](../../README.md) · Previous: [Index of the bundle](../index.md) · Next: [neo4j-proxy](neo4j-proxy.md)

<!-- docs-index:end -->

Dual mode: live (API routes → Neo4j/Keycloak) and static GitHub Pages export
(`NEXT_PUBLIC_STATIC_EXPORT=true`, API folder renamed by CI, mocks from
`ui/public/mock/` — see [mock-fixtures](../apis/mock-fixtures.md)). Chosen per
ADR-004. Auth: [keycloak](keycloak.md) via NextAuth (`ui/src/lib/auth.ts`).
RBAC role → nav-group table: `.claude/rules/api-conventions.md`.
Gates: tsc (tsconfig.build.json), Oxlint ≤55 warnings, Vitest, Playwright.
