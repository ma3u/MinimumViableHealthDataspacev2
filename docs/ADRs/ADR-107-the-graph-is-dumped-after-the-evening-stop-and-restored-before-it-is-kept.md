# ADR-107: The graph is dumped after the evening stop, and each dump is restored before it is kept

**Status:** Proposed (2026-11-30), for the maintainer to accept.
**Date:** 2026-11-30
**Relates to:** [ADR-017](ADR-017-persistent-storage-aca.md) (the `neo4j-data` share), [ADR-045](ADR-045-observability-and-regulatory-audit-trail.md) (the audit chain, plane 2), [ADR-053](ADR-053-everything-stops-off-hours.md) and [ADR-058](ADR-058-azure-triggers-the-off-hours-schedule.md) (the evening stop), [ADR-056](ADR-056-neo4j-grows-to-2-vcpu-and-4-gib.md), [ADR-041](ADR-041-managed-postgres-on-azure-containerised-locally.md) (Postgres has Azure's own backup)

## Context

Neo4j on Azure is the Container App `mvhd-neo4j`, `5.26.28-community`
(`NEO4J_VERSION` in `scripts/azure/env.sh`), with its store on the Azure Files
share `neo4j-data` (10 GiB quota) mounted at `/data`
(`scripts/azure/02-data-layer.sh`). Nothing backs it up: no script, job or
runbook did before this ADR, and the components page reports it as "No backup"
(`ui/src/app/api/admin/components/managed/route.ts`).

What is in the graph decides what a backup must keep:

| Content                                                                    | Can it be rebuilt?                                                                                                                                                                                              |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The clinical graph, ontologies, catalogue, DSP chain                       | Yes, from `neo4j/*.cypher` and the seed jobs (`scripts/azure/run-seed-job.sh`, `09-fhir-loader.sh`)                                                                                                             |
| `AuditChain` and `AuditEvent` (`services/neo4j-proxy/src/audit-chain.ts`)  | **No.** Every NLQ, federated, transfer and SPE step leaves a hash-chained FHIR AuditEvent there, written once. It is the evidence for Art. 50 (the SPE's logs) and the access body's records (ADR-045 plane 2). |
| Things operators and users did on the live hub: opt-outs, consents, grants | No. They are records of a person's choice.                                                                                                                                                                      |

Constraints, as found on 2026-11-30:

- **Community has no online backup.** `neo4j-admin database backup` is an
  Enterprise feature. `neo4j-admin database dump` works on Community but needs
  the database stopped; it takes the store lock and refuses a store that is in
  use, the same lock that kept a second revision out on 2026-10-04
  (`docs/gotchas.md`).
- **The graph is already stopped every working evening.** `offhours.sh stop`
  (ADR-053, run by `mvhd-offhours-stop` at 20:13 Berlin, ADR-058) stops
  `mvhd-neo4j` with the backend. Nothing writes to the store between that stop
  and the morning start (07:17 Berlin, working days). On a held evening, a
  keep-up date or a weekend there is no stop, and also no window.
- **The off-hours jobs cannot do it.** They run `mcr.microsoft.com/azure-cli`
  with 0.5 vCPU and 1 GiB, which has no `neo4j-admin`. The neo4j image has no
  `az`. A Container Apps job runs its init containers in order before its main
  container, and they share an `EmptyDir` volume, so one job can use both
  images in sequence.
- **A dump nobody has restored is a hope.** The only proof a dump is usable is
  loading it and reading it back. For the audit chain, reading it back means
  the check `verifyChain()` makes: each record's `seq`, its link to the record
  before it, and its hash, `SHA-256(JCS({chain, seq, prevHash, resource}))`.
  Because `resource` is stored as its canonical JSON, that string can be
  rebuilt in Cypher and hashed with APOC's `apoc.util.sha256`, which the image
  ships in `labs/`.

## Decision

1. **A nightly dump, right after the evening stop.** `offhours.sh stop`, once
   the apps are stopped, starts the manual job `mvhd-neo4j-backup` (when it
   exists). The job dumps the database `neo4j` with `neo4j-admin database dump`
   from the `neo4j-data` share. A run on a day without a stop does nothing,
   because nothing has changed since the last dump. The morning start waits for
   a running backup before it starts Neo4j (at most 20 minutes).

2. **The job, three steps in one replica** (`scripts/azure/24-neo4j-backup.sh`):

   | Step            | Image                                                   | Does                                                                                                                                                             |
   | --------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `guard` (init)  | `mcr.microsoft.com/azure-cli`                           | refuses unless ARM reports `mvhd-neo4j` as `Stopped`; never a dump of a live store                                                                               |
   | `dump` (init)   | `neo4j:5.26.28-community` from the ACR, `/data` mounted | `scripts/dump-neo4j.sh dump`, then `verify`: loads the dump into a scratch store in the `EmptyDir`, starts Neo4j on `127.0.0.1` only, counts, checks every chain |
   | `upload` (main) | `mcr.microsoft.com/azure-cli`                           | uploads the dump and `verify.json` to blob storage, with the counts and the result as blob metadata; fails the job when the chain check failed                   |

   The job signs in as its own user-assigned identity `id-mvhd-neo4j-backup`:
   Reader on `mvhd-neo4j`, AcrPull on the registry, Storage Blob Data
   Contributor on the backup container only. The scripts are embedded in the
   job definition when the phase runs, so a backup does not depend on GitHub
   and runs exactly what the operator applied; `--check` says when the embedded
   copy differs from the repository.

3. **Every dump is restored before it is trusted.** The `verify` step is part
   of every run, not a quarterly drill. A dump whose restore fails, or whose
   chain check finds a wrong link, head or hash, is still uploaded (a backup of
   a damaged chain is better than none, and shows when the damage happened),
   marked `restored=false` or `chainintact=false`, and the job run fails, which
   the admin overview lists as needing attention.

4. **Where the dumps go.** A blob container `neo4j-backup` in the hub's storage
   account (`stmvhddev…`, the one that holds the shares), not a file share:

   - `daily/<UTC timestamp>/neo4j.dump` and `verify.json`, kept **35 days**
     (about 25 working-day dumps);
   - the first dump of each month also as `monthly/<YYYY-MM>/`, kept **400
     days**;
   - a lifecycle rule (`mvhd-neo4j-backup-daily`, `-monthly`) deletes them, in
     the Cool tier;
   - a container-level time-based retention policy of 35 days, **unlocked**:
     nobody, the job's identity included, can delete or overwrite a dump in its
     first 35 days, and the maintainer can still remove the policy (teardown,
     a change of mind). Locking it is a separate, irreversible decision.

   The dump of `system` is left out: it holds the users and the password, which
   Key Vault already holds (`neo4j-password`), and a store loaded on an empty
   share gets the password from `NEO4J_AUTH` on its first start.

5. **A restore is a job too.** `24-neo4j-backup.sh --restore <timestamp>`
   creates `mvhd-neo4j-restore`: the same guard, a dump of the current store to
   `pre-restore/<timestamp>/` first, then `neo4j-admin database load` from the
   chosen dump onto the share. It refuses a running Neo4j and asks for `--yes`.
   The runbook is `docs/knowledge/runbooks/neo4j-backup.md`.

6. **The hub reads the newest dump.** The managed-services route lists
   `daily/` in the container with the UI's identity (Storage Blob Data Reader
   on that container) and reports the newest dump's time, size, event count and
   whether its restore and chain check passed. No dump, an unreadable
   container, a failed check, or a newest dump older than 7 days is an
   attention item.

7. **The compose stack** gets the same steps as `scripts/backup-neo4j.sh`:
   `dump` stops `health-dataspace-neo4j`, dumps and verifies into
   `backups/neo4j/<timestamp>/` (git-ignored), and starts it again; `verify`
   checks a dump without touching the running store; `restore` loads one.

## Consequences

- The audit chain survives the loss of the share, of the Container App or of
  the store, with at most one working day of records lost (those since the last
  evening stop).
- A restore is tested every night on the real data, and the result is on the
  admin page, not in a log nobody opens.
- Each night adds a job run of a few minutes at 2 vCPU and 4 GiB, and a few
  hundred MB in the Cool tier; the blob cost stays below a euro a month at the
  current store size. The `EmptyDir` of a 2 vCPU replica holds 8 GiB, which
  covers the dump plus a scratch copy of a store up to about 3 GiB; beyond that
  the verify step needs its own share.
- A stop that is skipped (a hold, a keep-up date) skips the backup too, so
  records written during a demo night are first dumped the next evening.
- The dumps contain the synthetic patients and the audit records (which hold
  hashes, never questions or Cypher, ADR-045). They stay in the hub's own
  storage account, readable by the job and the hub only.
- Teardown (`scripts/azure/teardown.sh`) must remove the unlocked retention
  policy before the storage account can go; it does.
- Applying this needs the PIM role once (identity, roles, container, policies,
  job); the CI identity does not need to change anything afterwards.

## Alternatives considered

- **A Cypher export of the audit chain only (`apoc.export.json.query`), online,
  before the stop.** Small and needs no stop, but it keeps only the chain, not
  the opt-outs and grants beside it, and a restore would have to re-create
  nodes with their exact properties for the hashes to hold. It stays possible
  as a complement if records written on a held night ever need to leave the
  same night.
- **Dumping to a second Azure Files share.** Same image only, but Azure Files
  has no immutable retention, and reading the newest file from the hub needs
  the File data plane with the backup intent header; blob storage has both
  WORM and lifecycle deletion.
- **Neo4j Enterprise for online backup.** A licence, for a demo stack that is
  stopped every night anyway.
- **Azure Backup for Azure Files (share snapshots).** A snapshot of a share
  that holds a stopped store is consistent, but it lives and dies with the same
  storage account and share, gives no proof that it restores, and the hub
  cannot read when the last one was taken with its current roles.
- **A separate scheduled job at a fixed time.** It could run while Neo4j runs
  (a hold, a late stop) and would only fail at the guard; starting it from the
  stop is the one moment Neo4j is known to be stopped.
