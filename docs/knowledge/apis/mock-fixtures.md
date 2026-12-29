---
type: api
title: Static-export mock fixtures
description: The JSON twin of every API route, served on GitHub Pages where API routes don't exist.
resource: ui/public/mock/, ui/src/lib/api.ts (STATIC_MOCK_MAP)
tags: [static-export, mocks, github-pages]
generated: { by: claude-code/fable-5, at: 2026-07-15T15:30:23Z }
verified: { by: human:ma3u, at: 2026-07-15T15:30:23Z }
status: stable
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-21 · [All documents](../../README.md) · Previous: [HDAB tasks](hdab-tasks.md) · Next: [Decisions](../decisions/index.md)

<!-- docs-index:end -->

`fetchApi()` routes GETs to `/mock/*.json` when
`NEXT_PUBLIC_STATIC_EXPORT === "true"` and fakes `{ ok: true }` for mutations.
**Invariant:** mock shape must match the live API response exactly — the
J221–J260 static journeys assert on it. Registry: `STATIC_MOCK_MAP` in
`ui/src/lib/api.ts`; persona-specific variants use suffixed files
(`patient_profile_patient1.json`). Adding a route without a fixture breaks the
published github.io demo (CLAUDE.md gotcha #3);
`ui/__tests__/unit/lib/static-mock-coverage.test.ts` fails when a page GETs an
`/api/...` path with no file under `public/mock/`.

The persona overviews (#271) add `overview_{patient,hdab,hospital,researcher}.json`
and `patient_observations.json`; `ui/scripts/generate-overview-fixture.ts`
rebuilds the four views from the other fixtures without a server, see
[persona-overview](persona-overview.md).
