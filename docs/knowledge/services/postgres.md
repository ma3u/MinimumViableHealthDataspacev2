---
type: service
title: PostgreSQL — JAD service metadata
description: Relational store for EDC/CFM service state, Keycloak and (on Azure) Vault.
resource: docker-compose.jad.yml (local), Azure Database for PostgreSQL Flexible Server mvhd-pg-b53a0449 (Azure, ADR-041), port 5432
tags: [postgres, edc]
generated: { by: claude-code/fable-5, at: 2026-07-15T15:30:23Z }
verified: { by: human:ma3u, at: 2026-07-15T15:30:23Z }
status: stable
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-21 · [All documents](../../README.md) · Previous: [Keycloak](keycloak.md) · Next: [Vault](vault.md)

<!-- docs-index:end -->

Databases on Azure: keycloak, cfm (and `cfm_v100` since EDC 1.0.0), vault, the EDC 1.0 set (controlplane,
identityhub, issuerservice with the suffix `EDC_DB_SUFFIX`, `_v100`), siglet_v1,
taskdb, dataplane_v1 (source: `scripts/azure/env.sh` PG_DATABASES, which names
the script that creates each; `create-edc-v1-databases.sh` for the EDC set).
Locally: `jad/init-postgres.sql` and `jad/init-postgres-edc1.sql`. The EDC 0.18
databases were dropped (#594, #927). Split from Neo4j per ADR-001.
