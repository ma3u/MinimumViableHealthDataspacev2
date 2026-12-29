---
type: runbook
title: Turn on the database certificate check, one service at a time
description: Move the Azure services from sslmode=require to a checked certificate and server name, prove it, and go back.
resource: scripts/azure/26-postgres-tls.sh, scripts/azure/env.sh, scripts/test-postgres-tls.sh
tags: [runbook, azure, postgres, tls, vault, keycloak, issue-442, adr-131]
timestamp: 2026-12-28T00:00:00Z
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-29 · [All documents](../../README.md) · Previous: [Keycloak realm drift](keycloak-realm-drift.md) · Next: [TLS proxy](tls-proxy.md)

<details open>
<summary>Contents</summary>

- [The setting per client](#the-setting-per-client)
- [Before](#before)
- [Switch](#switch)
- [Go back](#go-back)

</details>

<!-- docs-index:end -->

Why: `sslmode=require` encrypts but accepts any certificate, so whoever can
redirect the connection reads the password
([#442](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/442)).
The firewall half of that issue is
[ADR-131](../../ADRs/ADR-131-the-database-leaves-the-public-network-through-a-private-endpoint.md).

**State on 2026-12-28:** prepared and tested on local images. Nothing on Azure
is switched yet.

## The setting per client

`scripts/azure/env.sh` holds them, so a rebuild gets them too.

| Client                        | Variable       | Setting                                                                   |
| ----------------------------- | -------------- | ------------------------------------------------------------------------- |
| EDC, Keycloak, migrations     | `PG_TLS_JDBC`  | `sslmode=verify-full&sslfactory=org.postgresql.ssl.DefaultJavaSSLFactory` |
| Vault and its sidecar, `psql` | `PG_TLS_LIBPQ` | `sslmode=verify-full&sslrootcert=system`                                  |
| CFM, siglet                   | `PG_TLS_PLAIN` | `sslmode=verify-full`                                                     |
| neo4j-proxy (task store)      | `TASK_DB_SSL`  | `require`, which already checks the certificate                           |

They are not interchangeable: Java refuses every server without the factory, and
siglet does not start with `sslrootcert=system`.

## Before

1. Not during a load test, and not in the off-hours window: every step restarts
   one service.
2. The local test passes with the images that will run, in about a minute:

   ```bash
   ./scripts/test-postgres-tls.sh
   ```

3. `az login`, then look at how each service connects now. This changes nothing:

   ```bash
   ./scripts/azure/26-postgres-tls.sh check
   ```

4. Prove the live certificate. This starts a one-shot job that only reads:

   ```bash
   ./scripts/azure/26-postgres-tls.sh probe
   ```

   Its first line must be `certificate and name accepted`. If it is not, stop:
   every switch below would fail the same way. It also prints the source address
   of each connection, which ADR-131 relies on.

## Switch

One at a time, in this order. The script waits until the new revision is
Healthy and puts the old setting back when it is not.

```bash
./scripts/azure/26-postgres-tls.sh switch dataplane
```

Then `siglet`, `identityhub`, `issuerservice`, `controlplane`, `vault` and last
`keycloak`. For CFM, whose connection is in its config file:

```bash
CFM_AZURE_GO="mvhd-cfm-pmanager" ./scripts/azure/20-cfm-fork.sh apps
```

Then the same with `mvhd-cfm-tmanager` and `mvhd-cfm-agents`.

Healthy means started, not that a query ran. So after each switch run `probe`
again and look for the service's database in the list. After Vault, the sidecar
must report `ready`; after Keycloak, the script asks the authorize endpoint,
which needs the database.

## Go back

```bash
./scripts/azure/26-postgres-tls.sh rollback keycloak
```

The same for any other service. For CFM, put `PG_TLS_VERIFY=0` in front of its
command.
