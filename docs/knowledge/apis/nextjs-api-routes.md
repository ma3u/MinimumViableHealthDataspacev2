---
type: api
title: Next.js API routes contract
description: Conventions every route under ui/src/app/api/ follows, and their static-export twin.
resource: .claude/rules/api-conventions.md
tags: [nextjs, api, rbac]
generated: { by: claude-code/fable-5, at: 2026-07-15T15:30:23Z }
verified: { by: human:ma3u, at: 2026-07-15T15:30:23Z }
status: stable
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-21 · [All documents](../../README.md) · Previous: [Bonus programme consent](../datamodels/bonus-programme-consent.md) · Next: [Proxy endpoints](neo4j-proxy-endpoints.md)

<!-- docs-index:end -->

Named `GET/POST/DELETE` exports returning `NextResponse.json`; errors always
`{ error: string }` (401 unauthenticated, 403 wrong role, 404, 502 backend).
Auth: `requireAuth(roles?)` from `@/lib/auth-guard` in every handler, narrowed
with `isAuthError()`; every route needs a session (ADR-044).
`/api/admin/*` requires `EDC_ADMIN`.
Neo4j via parameterised `runQuery()` only. Every route has a mock twin:
[mock-fixtures](mock-fixtures.md). Full role table:
`.claude/rules/api-conventions.md`.

A route that reads person-level data for secondary use passes its Cypher
through `forRoles()` or `secondaryUseView()` from `@/lib/opt-out`, so persons
who opted out (Art. 71) are left out:
[secondary-use-opt-out](../datamodels/secondary-use-opt-out.md).
