# Knowledge bundle change log

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-11-28 · [All documents](../README.md) · Previous: [Decisions](decisions/index.md) · Next: [How we build this, in plain language](../SDLC-explained.md)

<!-- docs-index:end -->

- 2026-07-15 — Initial OKF v0.1 bundle generated from CLAUDE.md,
  .claude/rules/\*, docs/architecture/federation.md, docs/gotchas.md,
  scripts/azure/env.sh, docker-compose files, and the 2026-07-15
  Keycloak login incident. 23 concepts across services/datamodels/apis/
  runbooks/decisions.
- 2026-09-08 — Migrated the bundle from OKF v0.1 to **v0.2** across 26 concept
  files. `timestamp:` → `generated: { by: claude-code/fable-5, at: … }` (both
  breaking v0.2 renames; no concept used the body `# Citations` list, so nothing
  moved to `sources:`). Added `verified: { by: human:ma3u, at: … }` — the
  bundle's originating commits are human co-authored and merged via PR — and
  `status: stable`. `generated.at` now comes from each file's last git commit
  rather than a hand-written date, which corrected
  `runbooks/postgres-16-to-17-azure.md` from 2026-07-15 to 2026-07-17.
- 2026-10-02 · Added `runbooks/cost-efficient-logging.md` (status draft): logging
  strategy for #418 / ADR-045, from a measured `mvhd-logs` baseline (91 % of 31 days'
  console bytes were crash-loop stack traces; 14 days hit the 1 GB cap).
- 2026-10-04 · `runbooks/aca-postgres-ephemeral-recovery.md` set to deprecated: the
  `mvhd-postgres` container app is deleted (ADR-041 phase 4). `services/postgres.md`
  now names the Flexible Server `mvhd-pg-b53a0449` as the Azure resource.
- 2026-10-04 · `runbooks/cost-efficient-logging.md`: Phase B steps 8 (neo4j-proxy), 9 and 10
  (local) marked done, with what was verified; UI logging and the Azure observability app
  remain open.
- 2026-10-27 · Added `datamodels/secondary-use-opt-out.md` (status draft) for the
  Art. 71 opt-out of #694 / ADR-062. `datamodels/healthdcat-ap.md` now names
  HealthDCAT-AP Release 8 and its namespace (ADR-063, superseding ADR-003).
- 2026-10-27 · `datamodels/healthdcat-ap.md`: the Release 8 content of #700 (seed,
  variables model, serialiser, SHACL validation, federation).
- 2026-11-02 · Added `runbooks/spe-attestation-azure.md` (status draft): phase 21 of
  #774 / ADR-069, the two SPE workspaces on ACI confidential containers attested to
  the access body's Trustee; pinning reference values, checks, stop and start, and
  the failures of 2026-11-01/02 by symptom.
- 2026-11-09 · Added `datamodels/bonus-programme-consent.md` (status draft): #934
  steps 3 and 4 / ADR-080, AlphaKasse's bonus programme as a crawled DCAT-AP
  `dcat:DataService`, the person's consent to it, and the transfer gate that
  answers 403 after a withdrawal. The process is published at
  `docs/ehds/bonus-programme-data-flow.md`.
- 2026-11-18 · `runbooks/edc-1-on-azure.md`: "What the RC moves taught us" (#930),
  from the RC6 and RC7 moves: read the delta for what our scripts write by hand
  (Vault aliases, credential formats, data plane registration), write both forms
  during the overlap, find a stalled issuance by its state at debug level, gate
  locally from empty volumes with all five suites.
- 2026-11-18 · `runbooks/edc-1-on-azure.md` and `runbooks/cfm-fork.md`: Azure runs
  EDC 1.0.0-RC7 and CFM `v0.0.9-mvhd.1` (#930), with the cutover's images,
  backup and gate results.
- 2026-11-19 · `runbooks/edc-1-on-azure.md`: the RC8 row (#930). RC8 broke no
  gate; Linked Data credentials became opt-in (Connector #6242), which changed
  the refusal `run-simpl-issuer-interop.sh` reads. A rehearsal that keeps the
  Neo4j volume needs the seed files `main` changed since.
- 2026-11-20 · `runbooks/edc-1-on-azure.md` and `runbooks/cfm-fork.md`: Azure runs
  EDC 1.0.0-RC8 and CFM `v0.0.9-mvhd.2` (#930), with the cutover's images,
  backup and gate results. `20-cfm-fork.sh --check` reports the database
  missing while the estate is stopped; read it on a running estate.
- 2026-11-23 · Added `services/dataplane.md` (status draft): the hub's own data
  plane on the DataPlane SDK (ADR-095, #888), five transfer types into an
  attested SPE inbox over HTTP and Kafka, its checks and its limits.
- 2026-11-24 · Added `runbooks/dataplane-on-azure.md` (status draft): the gated
  steps of `scripts/azure/23-dataplane.sh` that bring the push data plane
  (ADR-095) to Azure with Event Hubs (ADR-096), the open decision on the proxy's
  replicas, the gap against ADR-096 decision 3, and the rollback.
- 2026-11-28 · `runbooks/cfm-fork.md`: eclipse-cfm v0.1.0 split CFM into cfm and
  cfm-dataspace; both are forked and tagged `v0.1.0-mvhd.1` with the six
  patches, tests green (#1285). The hub still runs `v0.0.9-mvhd.2`.
- 2026-11-28 · `runbooks/cfm-fork.md`: compose runs CFM `v0.1.0-mvhd.1` from both
  forks (ADR-102, #1285), onboarding check 12/0; a v0.0.x database needs
  `orchestration_definitions.compensation_type` added by hand.
- 2026-11-28 · `runbooks/cfm-fork.md`: Azure runs CFM `v0.1.0-mvhd.1` (#1285 step 9):
  `compensation_type` added to the `cfm` database by a one-shot job, the three apps
  rolled, seeded, `check-onboarding` 10/0.
- 2026-11-28 · `runbooks/edc-1-on-azure.md`: RC9 prepared on RC8 (#1299): the
  `edc.feature.*` keys set in compose, the TCK compose and the Azure app settings;
  RC8 suites unchanged with them.
- 2026-11-28 · `runbooks/edc-1-on-azure.md`: the RC gate starts with
  `scripts/check-edc-features.sh --restart` (#1299 step 2), which fails when a
  runtime runs on EDC's in-memory stores or vault.

## 2026-11-28: the off-hours jobs never matched their Berlin hour

The stop job ran at 20:13 Berlin, read 19 and did nothing, so the estate stayed up on a Saturday night (#1282 added the hour gate the day before). The `azure-cli` image has no zone data, so `TZ=Europe/Berlin date` is UTC without an error. Installing `tzdata` in the job was tried and is killed for memory (exit 137 at 1 GiB, which also failed `mvhd-spe-idle-stop` for an hour). `offhours.sh` now uses the POSIX rule `CET-1CEST,M3.5.0,M10.5.0/3`, which needs no zone file.
