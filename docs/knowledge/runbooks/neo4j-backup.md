# Runbook: The graph's backup and restore

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-11-30 · [All documents](../../README.md) · Previous: [Logging and its cost](cost-efficient-logging.md) · Next: [Keycloak realm drift](keycloak-realm-drift.md)

<details open>
<summary>Contents</summary>

- [What runs, and where](#what-runs-and-where)
- [First setup on Azure (needs the maintainer's go)](#first-setup-on-azure-needs-the-maintainers-go)
- [When the page says something](#when-the-page-says-something)
- [Restore on Azure](#restore-on-azure)
- [Compose](#compose)
- [Restore drill](#restore-drill)

</details>

<!-- docs-index:end -->

[ADR-107](../../ADRs/ADR-107-the-graph-is-dumped-after-the-evening-stop-and-restored-before-it-is-kept.md)
(Proposed). Neo4j holds the audit hash chains (`AuditChain`, `AuditEvent`,
[query-audit-chain](query-audit-chain.md)), the opt-outs and the grants. The
seeds rebuild the clinical graph; they do not rebuild those. Neo4j Community
dumps only a stopped store, so the dump follows the evening stop
([live-demo-off-hours](live-demo-off-hours.md)).

## What runs, and where

| Part                              | Where                                                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Dump, verify, load (in the image) | `scripts/dump-neo4j.sh`                                                                                      |
| Azure: job, roles, container      | `scripts/azure/24-neo4j-backup.sh`, job `mvhd-neo4j-backup`, identity `id-mvhd-neo4j-backup`                 |
| Azure: trigger                    | `scripts/azure/offhours.sh stop`, once the apps are stopped; `start` waits for a running backup              |
| Azure: where the dumps are        | blob container `neo4j-backup` in the hub's storage account: `daily/` 35 days, `monthly/` 400 days, Cool tier |
| Compose                           | `scripts/backup-neo4j.sh`, into `backups/neo4j/<UTC stamp>/` (git-ignored)                                   |
| What the hub shows                | `/admin` and `/admin/components`, Backups: newest dump, size, audit events, whether its check passed         |

Each run dumps the database `neo4j`, loads the dump into a scratch store in the
job's `EmptyDir`, starts Neo4j there on `127.0.0.1`, and checks every chain the
way `verifyChain()` does: `seq`, the link to the record before, the head on
`AuditChain`, and each record's SHA-256. `verify.json` beside the dump holds
the counts; the same values are the dump's blob metadata (`restored`,
`chainintact`, `auditevents`). A dump whose check fails is kept, and the run
fails.

## First setup on Azure (needs the maintainer's go)

Needs the PIM role (role assignments, a new identity), a fresh `az login`
(the session lasts an hour), and PyYAML for `python3`.

```bash
~/.claude/scripts/az-pim-activate.sh --check
```

```bash
./scripts/azure/24-neo4j-backup.sh
```

```bash
./scripts/azure/24-neo4j-backup.sh --check
```

The first dump comes with the next evening stop. To make one now, Neo4j and
its consumers must be stopped first, and started again afterwards:

```bash
./scripts/azure/set-app-power.sh stop mvhd-neo4j-proxy mvhd-neo4j
```

```bash
./scripts/azure/24-neo4j-backup.sh --run
```

```bash
./scripts/azure/set-app-power.sh start mvhd-neo4j mvhd-neo4j-proxy
```

Proof it worked: `--run` prints `Succeeded`, `--list` shows the dump with
`chainIntact true`, and the admin page's Backups line shows "restore and chain
checked" with no attention item for Neo4j.

Reading the list from a laptop needs Storage Blob Data Reader on the container
for your own account; the job and the hub have theirs.

## When the page says something

| The page says                                        | Look at                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| No backup job                                        | `24-neo4j-backup.sh` has not run, or the container does not exist                                                                                                                                                                                                                                |
| The hub may not read the dumps                       | `mvhd-ui`'s identity lacks Storage Blob Data Reader on `neo4j-backup`; run the phase again                                                                                                                                                                                                       |
| The newest dump did not restore, or its check failed | the run's logs, container `dump` then `upload`: `az containerapp job logs show -n mvhd-neo4j-backup -g rg-mvhd-dev --execution <name> --container dump`. A wrong hash or link is the chain itself: run `scripts/verify-audit-chain.sh` against the live graph and compare with the previous dump |
| The newest dump is N days old                        | did the evening stop run (`mvhd-offhours-stop`)? A hold or keep-up date skips it on purpose; a failed `guard` means Neo4j was still running                                                                                                                                                      |
| `mvhd-neo4j-backup` "The newest run failed"          | as the two rows above                                                                                                                                                                                                                                                                            |

## Restore on Azure

A restore replaces the database `neo4j` on the `neo4j-data` share. It first
dumps the current store to `pre-restore/<stamp>/`, so it can be undone the
same way.

1. Pick the dump:

   ```bash
   ./scripts/azure/24-neo4j-backup.sh --list
   ```

2. Stop the apps that write to the graph, then Neo4j (the evening stop does
   all of it):

   ```bash
   ./scripts/azure/offhours.sh stop
   ```

3. Restore (the prefix as `--list` prints it, without `/neo4j.dump`):

   ```bash
   ./scripts/azure/24-neo4j-backup.sh --restore daily/2026-11-30T191512Z --yes
   ```

4. Start the stack and check the chain on the live graph:

   ```bash
   ./scripts/azure/offhours.sh start
   ```

   ```bash
   NEO4J_URI=bolt://<neo4j fqdn>:7687 NEO4J_PASSWORD=<from Key Vault> ./scripts/verify-audit-chain.sh
   ```

The password is unchanged: the dump holds only the database `neo4j`; users
and the password live in `system`, which stays on the share. On a new, empty
share Neo4j takes the password from `NEO4J_AUTH` (Key Vault `neo4j-password`)
on its first start, then loads as above.

Records written after the dump are gone after a restore; the chain then ends
at the dump's head, and the next record links to it. Say so in the issue that
called for the restore.

## Compose

```bash
./scripts/backup-neo4j.sh dump
```

stops `health-dataspace-neo4j`, dumps and verifies into
`backups/neo4j/<stamp>/`, and starts it again. `verify <dir>` checks a dump
without touching the running store; `restore <dir> --yes` dumps the current
store to `backups/neo4j/pre-restore-<stamp>/` first, then loads. Another
container: `NEO4J_CONTAINER=<name>`.

Tested 2026-11-30 against `neo4j:5.26.28-community` with a throwaway volume:
a store with a valid chain dumped, restored and passed (with hashes, APOC from
`labs/`); a dump attempted while Neo4j ran was refused; one altered record was
reported as one wrong hash and the dump kept; a restore replaced the altered
store with the good dump, and a dump of the result passed again.

## Restore drill

The nightly verify restores every dump. Once a quarter, also restore one end
to end on the compose stack, from a dump taken on Azure:

```bash
az storage blob download --account-name <account> -c neo4j-backup -n daily/<stamp>/neo4j.dump -f backups/neo4j/drill/neo4j.dump --auth-mode login
```

```bash
./scripts/backup-neo4j.sh verify backups/neo4j/drill
```
