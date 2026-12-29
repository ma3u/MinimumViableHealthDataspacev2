---
type: service
title: "Vault: secrets store (file-backed)"
description: Holds participant keys and JWT config for the JAD stack; file-backed since 2026-09-26, so a restart keeps every secret.
resource: docker-compose.jad.yml, jad/vault.hcl, ACA app mvhd-vault, port 8200
tags: [vault, secrets]
generated: { by: claude-code/fable-5, at: 2026-07-15T15:30:23Z }
verified: { by: human:ma3u, at: 2026-07-15T15:30:23Z }
status: stable
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-21 · [All documents](../../README.md) · Previous: [PostgreSQL](postgres.md) · Next: [Data plane](dataplane.md)

<!-- docs-index:end -->

**File-backed since 2026-09-26** (`jad/vault.hcl`, volumes `vault_data` and
`vault_keys`, the `vault-unseal` sidecar): a restart keeps every secret.
Before that it ran `-dev`, in memory. `./scripts/bootstrap-jad.sh` stays
idempotent. Top gotcha #1 in CLAUDE.md. On Azure, `mvhd-vault` stores in the
`vault` database on the Flexible Server (ADR-046,
`scripts/azure/14-vault-on-postgres.sh`).
JWT validation wired to Keycloak JWKS in `scripts/azure/06-post-deploy.sh`.
