---
type: api
title: neo4j-proxy endpoints
description: The Express bridge's public surface — FHIR, OMOP, catalog, NLQ, federated, Trust Center.
resource: services/neo4j-proxy/src/routes/ (one module per capability; index.ts startup log lists all endpoints)
tags: [express, fhir, omop, nlq, federated]
generated: { by: claude-code/fable-5, at: 2026-07-15T15:30:23Z }
verified: { by: human:ma3u, at: 2026-07-15T15:30:23Z }
status: stable
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-30 · [All documents](../../README.md) · Previous: [API routes](nextjs-api-routes.md) · Next: [Persona overview](persona-overview.md)

<!-- docs-index:end -->

Core (from `.claude/rules/api-conventions.md` + startup log):
`GET /health` · `GET /fhir/Patient` · `GET /fhir/Patient/:id/$everything` ·
`POST /omop/cohort` · `GET /catalog/datasets` · `POST /nlq` (4-tier resolver) ·
`GET /nlq/templates` · `POST /federated/query` · `GET /federated/stats` ·
`POST /trust-center/resolve` (HDAB only) · `GET /tck`.

FHIR facade (#1174, `services/neo4j-proxy/src/fhir-capability.ts` is the one table):
`GET /fhir/metadata` (CapabilityStatement generated from that table) ·
`GET /fhir/Observation?patient=&code=&date=` and `GET /fhir/Patient?gender=&name=`
(R4 token, date-prefix and reference semantics; `_count`/`_offset`, `next` link;
an undeclared parameter is named in a `search.mode: outcome` OperationOutcome
and left out of `self`, or 400 under `Prefer: handling=strict`) ·
`GET /fhir/{Patient|Observation}/{id}` (dataspace pull only, 401 otherwise) ·
`POST /fhir/$validate`, `POST /fhir/{type}/$validate` (forwarded to Matchbox,
`MATCHBOX_URL`: `docker-compose.matchbox.yml` locally, the Container App
`mvhd-matchbox` on Azure, ADR-097; 503 without it).
Errors under `/fhir` are OperationOutcomes. Details: `services/neo4j-proxy/README.md`.

`POST /trust-center/resolve`, `DELETE /trust-center/revoke/:rpsn` and `GET /trust-center/audit` take a Keycloak
access token (`Authorization: Bearer`) whose `realm_access.roles` holds `HDAB_AUTHORITY`
or `TRUST_CENTER_OPERATOR`: 401 `{error: "Unauthorized"}` without a valid one, 403
`{error: "Forbidden"}` with another role (#1029, `services/neo4j-proxy/src/realm-auth.ts`,
keys from `KEYCLOAK_ISSUER`, issuer `KEYCLOAK_PUBLIC_URL` or `KEYCLOAK_ISSUER`). An
unhandled error answers 500 `{error: "Internal Server Error"}`, and an SPE that fails a
`/federated/query` shows as `_error: "SPE query failed"`; the messages go to the log only.

`/federated/query` response contract (Phase 26e): `{results, sources, totalRows,
filtered, speCount, minKApplied, aggregateSuppressed, suppressionReason}` —
suppression rules in `docs/architecture/federation.md`. `/nlq` adds
`minKApplied, filtered, aggregateSuppressed, suppressionReason` to its answer
and applies the same rules, with or without `federated: true`, and `basis`: `{scope: "hub",
records: [{kind, newest, imported, codedPct, withheldBelow?}], leftOut: {optedOut, ownUse, notRealised}}`, or
`{scope: "workspaces"}` or `{scope: "none"}` (#1581). Rate limits: 100 req/min
per user (`X-Caller`), 1,000 per participant (`X-Participant`), else per IP;
heavier limiter (20 per user) on federated/NLQ (#519, `services/neo4j-proxy/src/app.ts`).
