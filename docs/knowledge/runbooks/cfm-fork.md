---
type: runbook
title: Keeping the CFM fork in step with eclipse-cfm
description: Where the hub's fork of eclipse-cfm/cfm lives, how its main stays in sync, and what to do on a new upstream release: drop-check, rebase, re-tag, rebuild, re-check.
resource: issue #973, ADR-085, docs/planning/current/issue-973-cfm-0-0-7-spike.md (round 4)
tags: [runbook, cfm, upstream, fork]
status: draft
---

# Runbook: keeping the CFM fork in step with eclipse-cfm (#973)

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-29 · [All documents](../../README.md) · Previous: [Fewer hops per negotiation](fewer-hops-rollout.md) · Next: [Federated discovery](federated-discovery.md)

<details open>
<summary>Contents</summary>

- [What is where](#what-is-where)
- [From v0.1.0: two repositories (#1285)](#from-v010-two-repositories-1285)
- [Rules](#rules)
- [Every week: the upstream watch](#every-week-the-upstream-watch)
- [On a new upstream release](#on-a-new-upstream-release)
- [When upstream fixes everything](#when-upstream-fixes-everything)
- [Azure](#azure)

</details>

<!-- docs-index:end -->

The hub's `cfm` compose profile runs [eclipse-cfm/cfm](https://github.com/eclipse-cfm/cfm)
with seven fixes that make it work on EDC 1.0 runtimes outside Kubernetes
([ADR-085](../../ADRs/ADR-085-cfm-stays-as-eclipse-cfm-releases.md); the
fixes, why each is needed and how they were measured:
[spike note, round 4](../../planning/current/issue-973-cfm-0-0-7-spike.md)).
They live in Matthias's fork, `ma3u/cfm`. The fork must not drift: each patch
stays a small branch on an upstream release tag, and a patch upstream makes
unnecessary is dropped.

## What is where

| Thing             | Where                                                                                                                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The forks         | [`ma3u/cfm`](https://github.com/ma3u/cfm) (fork of eclipse-cfm/cfm) and, from v0.1.0, [`ma3u/cfm-dataspace`](https://github.com/ma3u/cfm-dataspace) (fork of eclipse-cfm/cfm-dataspace) |
| Local clones      | `../cfm` and `../cfm-dataspace` next to this repository, remote `upstream` = eclipse-cfm, `origin` = the fork                                                                           |
| Patches           | one `fix/*` branch each on the base tag, with Go tests, listed in `.github/upstream.json` (`fork.patches`)                                                                              |
| Integration       | `mvhd/integration`: the base tag with every patch merged, tagged `<base>-mvhd.<n>` (`fork.tag`)                                                                                         |
| Images            | `mvhd/cfm-<name>:<base without v>-mvhd.<n>`, built by `scripts/build-cfm-fork-images.sh` from the tag, labelled with its commit                                                         |
| What the hub runs | the image tags in `docker-compose.jad.yml`, profile `cfm`                                                                                                                               |

`<n>` counts changes to the patches on one base: `v0.0.7-mvhd.1`, `.2`, and
on the next release `v0.0.8-mvhd.1`. A tag is never moved; a new one is made.

`v0.0.9-mvhd.2` (2026-11-19) is such a change: the token exchange patch no
longer adds its option to the Certo agent's launcher, which upstream removes
([eclipse-cfm/cfm#245](https://github.com/eclipse-cfm/cfm/pull/245)) and no
image of ours contains. The eight images are the same code as `.1`. It was
cut because the "Patches on upstream main" check was red on that conflict;
compose and CI use it, and Azure since 2026-11-20.

## From v0.1.0: two repositories (#1285)

eclipse-cfm v0.1.0 (2026-11-24) split CFM in two
([eclipse-cfm/cfm#257](https://github.com/eclipse-cfm/cfm/pull/257)):

| Repository                                                                | What is in it                      | Images                                                                            | Our patches                                                                             |
| ------------------------------------------------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [eclipse-cfm/cfm](https://github.com/eclipse-cfm/cfm)                     | the engine: `common/`, `pmanager`  | pmanager                                                                          | the token provider half of `fix/token-exchange-without-jwtlet` (`common/tokenexchange`) |
| [eclipse-cfm/cfm-dataspace](https://github.com/eclipse-cfm/cfm-dataspace) | `tmanager`, `agent/`, `dataspace/` | tmanager and the six agents (plus keymanagementagent, which the hub does not run) | all seven, the launcher half of the token exchange included                             |

cfm-dataspace imports `github.com/eclipse-cfm/cfm` as a Go module. Its fork
points that at ours with one commit on `mvhd/integration`:

```
replace github.com/eclipse-cfm/cfm => github.com/ma3u/cfm v0.1.0-mvhd.1
```

So the cfm tag is cut and pushed first, then the cfm-dataspace one. Each is
named after its own upstream release, `<release>-mvhd.<n>`: since 2026-12-20
cfm-dataspace is on `v0.1.1-mvhd.1` and cfm stays on `v0.1.0-mvhd.1`, because
upstream cfm has no v0.1.1 (#1442).

Ported on 2026-11-28, tested and pushed:

| Fork               | Tag                                                                         | Commit    | `go test -count=1 ./...`                                 |
| ------------------ | --------------------------------------------------------------------------- | --------- | -------------------------------------------------------- |
| ma3u/cfm           | [`v0.1.0-mvhd.1`](https://github.com/ma3u/cfm/tree/v0.1.0-mvhd.1)           | `6ee866c` | 34 packages ok, sqlstore included                        |
| ma3u/cfm-dataspace | [`v0.1.0-mvhd.1`](https://github.com/ma3u/cfm-dataspace/tree/v0.1.0-mvhd.1) | `7049b40` | 24 packages ok, e2e included, against the pushed cfm tag |
| ma3u/cfm-dataspace | [`v0.1.1-mvhd.1`](https://github.com/ma3u/cfm-dataspace/tree/v0.1.1-mvhd.1) | `2714f45` | `go test -short` ok (2026-12-20), seven patches          |

What the port needed, for the next one:

- The patch diffs were taken with `git diff v0.0.9 fix/<name> -- agent tmanager`
  from the cfm clone and applied with `git apply -3` in cfm-dataspace, with
  the cfm clone fetched there as a remote so the three-way merge finds the
  blobs.
- Conflicts came only from v0.0.10's refactors: launchers now wrap the
  processor in `vpa.AsActivityProcessor`
  ([#249](https://github.com/eclipse-cfm/cfm/pull/249)), and `common/model`
  became `dataspace` ([#250](https://github.com/eclipse-cfm/cfm/pull/250)),
  with the deploy discriminator in `agent/common/vpa`. The Certo hunks are gone
  with the agent.
- To test cfm-dataspace before the cfm tag exists, use a `go.work` outside the
  repository with `replace github.com/eclipse-cfm/cfm => <local cfm checkout>`
  and `GOWORK=<that file>`.
- `Test_VerifyE2E_LeastPrivilegeNatsUsers` (cfm-dataspace e2e) can fail on
  timing under a parallel run; it passes alone and in the full run.

Compose moved to `v0.1.0-mvhd.1` on 2026-11-28, and the Tenant Manager and agents to `v0.1.1-mvhd.1` on 2026-12-20 (#1285, [ADR-102](../../ADRs/ADR-102-cfm-runs-from-two-forks.md)):
`scripts/build-cfm-fork-images.sh` reads both forks from `.github/upstream.json`
and builds pmanager from ma3u/cfm and the rest from ma3u/cfm-dataspace;
`check-cfm-onboarding.sh` 12 passed, 0 failed; the suites at identity 41/0/0, dataspace 37/0/1, health domain 29/0/1. Azure runs it
since the same day: `20-cfm-fork.sh` `images`, `apps`, `seed`, then `check-onboarding` 10 passed, 0 failed.

**On EDC 1.0.0 (2026-12-20, #1442).** With `v0.1.0-mvhd.1`, `check-cfm-onboarding.sh`
gave 4 passed, 8 failed on the 1.0.0 compose stack. There were two breaks:

- IdentityHub 1.0.0 wants a DID service id to be a URI (eclipse-edc/IdentityHub#1339). Upstream
  cfm-dataspace [v0.1.1](https://github.com/eclipse-cfm/cfm-dataspace/commit/4529573d5868285e434d7a180c721c67f1c2b6e0)
  builds `did#<ctx>-credentialservice`, so the fork moved to it; the six patches rebased without a
  conflict.
- The control plane refuses to delete a participant context that still has a config or a data
  plane (409 "still has data"). The new patch `fix/delete-config-on-edc-1` makes `DeleteConfig`,
  a no-op upstream, call `DELETE /v5/participants/{id}/config`; `seed-cfm.sh` lets
  `connector-rollback` wait for `siglet-rollback`.

`v0.1.1-mvhd.1`: 12 passed, 0 failed, three runs in a row, on a fresh CFM database. The
Provision Manager never deletes or replaces an orchestration definition that has run an
orchestration, so a database seeded before keeps the old dispose order, and its disposes leave the
participant context on the control plane until the definition is changed (#1442).

**Upgrading a CFM database from v0.0.x.** v0.1.0's Provision Manager adds
`compensation_type` to `orchestration_definitions` only when it creates the
table; it migrates `namespace` on an existing table, not that column. On a
database created by v0.0.9 every read of the definitions fails with
`column "compensation_type" does not exist` (HTTP 500, and `seed-cfm.sh`
stops at the orchestration definition). Add it once, before or after the new
pmanager starts; it is idempotent and keeps every row:

```bash
docker exec health-dataspace-postgres psql -U cp -d cfm_v007 \
  -c 'ALTER TABLE orchestration_definitions ADD COLUMN IF NOT EXISTS compensation_type VARCHAR(255)'
```

On Azure the same statement went to the database `cfm` on the Flexible
Server before `20-cfm-fork.sh apps` (2026-11-28), from a one-shot Container Apps
job in the environment, as `seed` runs: image `postgres:17-alpine`, `psql -c` with
the statement, the admin password from Key Vault as an ACA secret (`PGPASSWORD`
by `secretRef`), the job deleted afterwards. The 2 orchestration definitions stayed. NATS needed no reset: the JetStream
data of v0.0.9 stayed, and the namespaced subjects fall into `default`.

## Rules

- Commits in the fork are Matthias's: `git config user.email
matthias.buchhorn@web.de` in the clone (his ECA), conventional commit
  messages as upstream uses them, no assistant co-author or "Generated with"
  line, so a branch can go upstream unchanged.
- Nothing is posted to eclipse-cfm (issue, pull request, discussion)
  without Matthias's go.
- The fork's `main` carries no commit of ours. It only ever fast-forwards to
  upstream's `main`; the patches are on `fix/*` branches.

## Every week: the upstream watch

`.github/workflows/upstream-watch.yml` runs `scripts/check-upstream-releases.py`
on Mondays. For eclipse-cfm/cfm it prints a `fork:` line: how far the fork's
`main` is behind upstream's, whether the fork's base is still `known`, and how
many patches are on which tag. When the fork's main is behind:

```bash
gh repo sync ma3u/cfm --branch main
```

(or "Sync fork" on the fork's page). That fast-forwards `main` only and
touches no other branch.

**The "Patches on upstream main" check across the two forks.** Upstream
cfm-dataspace's `main` requires cfm's `main` (a pseudo-version such as
`v0.1.1-0.20261216135701-9832f14d9542`), and our cfm-dataspace tag replaces
that module with ma3u/cfm at its tag. Every upstream bump of cfm therefore
conflicts in `go.sum` with our replace commit, and the merged tree needs cfm
code our cfm tag does not have yet (on 2026-12-18: `natsclient.InboxPrefix`,
from eclipse-cfm/cfm's reply-inbox fix). Neither is a patch problem. Since
2026-12-18 the job handles both
([`cfm-fork.yml`](../../../.github/workflows/cfm-fork.yml)):

- a merge conflict only in `go.mod` and `go.sum` takes upstream's two files;
  any other conflict still fails the job;
- for each `replace` at the tag, it checks out that fork's tag, merges the
  upstream commit that cfm-dataspace's `main` requires, points the replace at
  that checkout and runs `go mod tidy`; the tests run on that tree.

So a red cfm-dataspace check now means a patch conflicts with, or fails on,
both upstream mains together. Our tags stay on the release (ADR-085 decision
5): nothing is re-tagged for an unreleased `main`. To reproduce locally, merge
`upstream/main` into a detached checkout of the tag, take `--theirs` for
`go.sum`, merge the required cfm commit into a checkout of ma3u/cfm's tag, and
`go mod edit -replace github.com/eclipse-cfm/cfm=<that checkout>` before
`go mod tidy`.

## On a new upstream release

The watch opens "Upstream release: eclipse-cfm/cfm vX" with this routine as
tasks. With `OLD` the current base (`fork.base`) and `NEW` the release:

1. **Sync and fetch.**
   ```bash
   gh repo sync ma3u/cfm --branch main
   cd ../cfm && git fetch upstream --tags && git fetch origin
   ```
2. **Drop-check, per patch.** Read the release notes and what changed in the
   files the patch touches (`fork.patches[].drop_when` says what upstream would
   have to do):
   ```bash
   git log --oneline "$OLD..$NEW" -- common/tokenexchange agent tmanager/core
   ```
   A patch upstream now covers is dropped: no longer merged, the branch kept
   as history, and the drop said in the spike note and in #973. A rebase that
   leaves a branch empty is the same signal.
3. **Rebase the remaining patches** onto the release, and test each:
   ```bash
   git switch fix/<name>
   git rebase --onto "$NEW" "$OLD"
   go test -short $(go list ./... | grep -v /sqlstore)
   ```
   The `sqlstore` packages start Postgres through Testcontainers; run them
   when Docker is free. Push a rebased patch branch with
   `git push --force-with-lease origin fix/<name>`: these branches are ours
   and their old state stays reachable through the previous tag.
4. **Integrate and tag.**
   ```bash
   git switch -C mvhd/integration "$NEW"
   git merge --no-ff fix/<name>        # each remaining patch
   go test -short $(go list ./... | grep -v /sqlstore)
   git tag -a "$NEW-mvhd.1" -m "<release> with <patches>"
   git push --force-with-lease origin mvhd/integration && git push origin "$NEW-mvhd.1"
   ```
   Patches that touch the same file conflict only in its copyright header's
   contributor line; keep both descriptions on one line.
5. **Rebuild and switch the hub** (a branch and pull request here):
   ```bash
   CFM_REF="$NEW-mvhd.1" scripts/build-cfm-fork-images.sh
   ```
   Move the image tags in `docker-compose.jad.yml` (profile `cfm`), and in
   `.github/upstream.json` move `known`, `fork.base`, `fork.tag` and the patch
   list.
6. **Re-check locally**, beside the compose stack:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.jad.yml --profile cfm up -d
   ./scripts/seed-cfm.sh && ./scripts/check-cfm-onboarding.sh   # 12 passed, 0 failed
   ./scripts/run-ehds-identity-checks.sh && ./scripts/run-ehds-dataspace-checks.sh && ./scripts/run-ehds-tests.sh
   ```
   The suites at their 1.0 floors. The spike note's round 4 says how the
   stack was shared and reset; leave it as you found it.

## When upstream fixes everything

When the drop-check has dropped every patch, the profile goes back to
eclipse-cfm's own release images (`ghcr.io/eclipse-cfm/cfm/<name>:<tag>`,
pinned by digest), the `fork` block leaves `.github/upstream.json`, and the
fork can be archived.

## Azure

Deployed 2026-11-11 (ADR-085 step 4), on `v0.1.1-mvhd.1` (pmanager `v0.1.0-mvhd.1`) since 2026-12-21 (`v0.1.0-mvhd.1` from 2026-11-28, `v0.0.9-mvhd.2` from 2026-11-20, `v0.0.9-mvhd.1` from 2026-11-18, `v0.0.8-mvhd.1` from 2026-11-12). Three Container Apps, as in compose:
`mvhd-cfm-tmanager` and `mvhd-cfm-pmanager` (internal ingress) and
`mvhd-cfm-agents` (six containers, ports 8081 to 8086 because they share one
network namespace). Each image runs at its own fork's tag, so from #1443 the Tenant
Manager and the agents are at `0.1.1-mvhd.1` and pmanager at `0.1.0-mvhd.1`. The move to
`0.1.1-mvhd.1` goes with EDC 1.0.0, onto a fresh database `cfm_v100`
([edc-1-on-azure](edc-1-on-azure.md), steps 3, 4 and 8; #1442). The definitions are in
[`scripts/azure/cfm/`](../../../scripts/azure/cfm/), and
[`scripts/azure/20-cfm-fork.sh`](../../../scripts/azure/20-cfm-fork.sh) handles them:

```bash
scripts/azure/20-cfm-fork.sh --check                  # report only
scripts/azure/20-cfm-fork.sh render /tmp/cfm --offline  # review the definitions, no az
scripts/azure/20-cfm-fork.sh images                   # docker buildx linux/amd64 of fork.tag, pushed to ACR
CFM_AZURE_GO="mvhd-cfm-tmanager" scripts/azure/20-cfm-fork.sh apps
scripts/azure/20-cfm-fork.sh seed                     # definitions, cell, profile, from a one-shot job
scripts/azure/20-cfm-fork.sh check-onboarding         # onboard and dispose a throwaway participant (10 checks)
```

`check-onboarding` is the Azure counterpart of `check-cfm-onboarding.sh`: a
one-shot job runs `scripts/azure/cfm/check-in-env.py` inside the environment,
deploys `cfm-check-<hex>` through the Tenant Manager, checks what the agents
created, disposes it and checks it is gone. Run it after every `apps`.

`seed` asks the issuer for the MembershipCredential definition's format and
replaces a dataspace profile that asks for another one. On 2026-11-12 Azure
moved to EDC 1.0.0-RC6, whose issuer issues `VC2_0_JOSE`; the profile seeded on
RC5 asked for `VC1_0_JWT`, and every onboarding waited on a `REQUESTED`
credential until the reseed.

`images`, `apps`, `seed` and `check-onboarding` change Azure. Each needs Matthias's go, per app,
and an `az login` first. Before `apps`:

- the `cfm-agents` Keycloak client in the Azure realm, with its secret in Key
  Vault as `cfm-agents-client-secret` (as `scripts/seed-cfm.sh` creates it
  locally, against `https://auth.ehds.mabu.red` with the admin password from
  the `mvhd-keycloak` secret `keycloak-admin-password`). Since eclipse-cfm
  v0.0.8 (eclipse-cfm#234) the client also needs `issuer-admin-api:holders:write`,
  `issuer-admin-api:credentials:read` and `issuer-admin-api:credentials:write`
  as default client scopes; added to the Azure realm on 2026-11-12. A scope a
  release starts asking for goes into the realm before that release's `apps`;
- the database `cfm<EDC_DB_SUFFIX>` (`cfm_v100` from EDC 1.0.0), which the workflow
  **EDC 1.0 databases** creates with the EDC set. Before 1.0.0 the apps ran on `cfm`
  (`CFM_DB=cfm`), once cleared of the old CFM's tables by
  `.github/workflows/edc-retire-v018-azure.yml`.

`mvhd-ui` has no `CFM_TENANT_URL`: the live `/onboarding` still provisions by
the hub itself (ADR-078), and CFM runs beside it until that switch is decided.
The three apps stop and start with the rest of the stack
([`offhours.sh`](../../../scripts/azure/offhours.sh), ADR-053): first at the
stop, after the EDC apps at the start.

On a fresh NATS (every morning start, its JetStream is on temporary storage)
the first manager to start creates `cfm-bucket`, and one that asks before the
bucket is ready panics with `unable to access jetstream key value store ...
context deadline exceeded`. Container Apps restarts it; the tmanager needed a
revision restart once on 2026-11-11.
