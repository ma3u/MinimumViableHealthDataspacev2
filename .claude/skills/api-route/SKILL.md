---
name: api-route
description: Use when the user adds or modifies a Next.js API route under ui/src/app/api/.
paths: ["ui/src/app/api/**", "ui/src/lib/api.ts", "ui/public/mock/**"]
---

# Next.js API routes

Sources: `.claude/rules/api-conventions.md`, `ui/src/lib/api.ts`, CLAUDE.md gotcha #3.

## Procedure

1. Read an existing route in the same domain for the pattern (named `GET`/`POST`/
   `DELETE` exports, `NextResponse.json`, `{ error: string }` error shape).
2. Auth: `requireAuth([roles])` from `@/lib/auth-guard` in every handler, narrowed
   with `isAuthError()` (ADR-044: every route needs a session).
3. Neo4j access via `runQuery()` from `@/lib/neo4j` — parameterised Cypher only.
4. **Static-export fallback is mandatory:** create `ui/public/mock/<name>.json`
   matching the live response shape exactly, and register it in the
   `STATIC_MOCK_MAP` in `ui/src/lib/api.ts`.
5. Vitest unit test in `ui/__tests__/unit/api/` — mock `@/lib/neo4j` (see
   `admin-participants-route.test.ts` for the current pattern); the global setup
   opens `@/lib/auth-guard` as EDC_ADMIN; a test of the gate closes it itself.
6. Verify: `npx tsc --noEmit -p tsconfig.build.json` and the targeted vitest file.

## Output contract

Route file + mock fixture + STATIC_MOCK_MAP entry + unit test — all four, always.
