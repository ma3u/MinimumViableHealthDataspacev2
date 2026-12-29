# Runbook: The live demo off hours, and working on it at night or at the weekend

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-10 · [All documents](../../README.md) · Previous: [Deploy to Azure](azure-deploy.md) · Next: [Dashboards](../../operations/dashboards.md)

<details open>
<summary>Contents</summary>

- [The schedule](#the-schedule)
- [A session at night or at the weekend](#a-session-at-night-or-at-the-weekend)
  - [1. Hold the stack, so the evening stop leaves it alone](#1-hold-the-stack-so-the-evening-stop-leaves-it-alone)
  - [2. Start it](#2-start-it)
  - [3. If you need the catalog crawler](#3-if-you-need-the-catalog-crawler)
  - [4. Deploying during the session](#4-deploying-during-the-session)
  - [5. When you are done](#5-when-you-are-done)
- [What state is it in](#what-state-is-it-in)
- [When something is wrong](#when-something-is-wrong)

</details>

<!-- docs-index:end -->

[ADR-053](../../ADRs/ADR-053-everything-stops-off-hours.md). Outside office
hours, `ehds.mabu.red` stops completely: every Container App except the UI,
and the PostgreSQL Flexible Server. The UI stays reachable at zero replicas
and answers every page with an offline notice that links the same page on the
static site. This runbook covers the schedule, how to bring the stack up for a
session at night or at the weekend, how to keep it up, and how to put it back.

## The schedule

Azure triggers it, not GitHub ([ADR-058](../../ADRs/ADR-058-azure-triggers-the-off-hours-schedule.md), #595):
two Container Apps jobs run `scripts/azure/offhours.sh` on Azure's own cron,
signed in as the managed identity `id-mvhd-offhours`. Nobody logs in for it.

| When (UTC)              | What                                                      | Berlin time                     | Who                                                                                                                                                                  |
| ----------------------- | --------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mon to Fri 05:17, 06:17 | Start: Postgres, then core apps, EDC, CFM, UI goes online | 07:17, whichever run falls then | ACA job `mvhd-offhours-start`                                                                                                                                        |
| Every day 18:13, 19:13  | Stop: UI goes offline, all other apps stop, Postgres last | 20:13, whichever run falls then | ACA job `mvhd-offhours-stop`                                                                                                                                         |
| Mon to Fri 07:17        | Start again if the job did not (else nothing)             | 08:17 CET / 09:17 CEST          | `aca-schedule.yml`, if GitHub fires it                                                                                                                               |
| Every day 20:13         | Stop again if the job did not (else nothing)              | 21:13 CET / 22:13 CEST          | `aca-schedule.yml`, if GitHub fires it                                                                                                                               |
| Mon to Fri, 05:00–17:55 | Catalog crawler, every five minutes                       | office hours                    |                                                                                                                                                                      |
| Berlin public holiday   | No start; the stack stays stopped                         |                                 |                                                                                                                                                                      |
| Date in `KEEP_UP_DATES` | No evening stop on that date (committed, for events)      |                                 |                                                                                                                                                                      |
| After each evening stop | Neo4j dump, restored and checked, to blob `neo4j-backup`  | about 20:15                     | ACA job `mvhd-neo4j-backup` ([ADR-107](../../ADRs/ADR-107-the-graph-is-dumped-after-the-evening-stop-and-restored-before-it-is-kept.md), [runbook](neo4j-backup.md)) |

Azure's cron is UTC, so each job fires at two hours, one for winter time and one
for summer time. The job passes `BERLIN_HOUR` (20 for the stop, 7 for the
start), and the run that falls outside that hour logs "the other UTC run does
it" and does nothing. Until 2026-11-27 the jobs fired once, at the summer
times, so in winter the stack stopped at 19:13 and started at 06:17. A start by
hand outside 07:xx Berlin goes through `aca-schedule.yml` (action `start`) or
`scripts/azure/offhours.sh start`: a plain `az containerapp job start` of the
start job does nothing then.
| Before a hold | No stop at all (see "Hold the stack" below) | | |

GitHub's scheduler is not to be relied on: on 2026-10-06 it dropped every
scheduled run of this repository, and the stack neither started nor stopped.
A second attempt does nothing when the first has finished: a start is done
once the UI is out of offline mode, a stop once the UI is offline and Vault is
stopped (`offhours.sh decide`). The jobs run the scripts of the commit last
deployed (`REPO_REF`, set by `deploy-azure.yml`).

Check the jobs, and prove the identity can sign in and decide without
changing anything:

```bash
scripts/azure/18-offhours-jobs.sh --check     # cron, commit, last executions
scripts/azure/18-offhours-jobs.sh --dry-run   # runs mvhd-offhours-check
```

The logic is `scripts/azure/offhours.sh`; the stop and start of single apps
go through `scripts/azure/set-app-power.sh`. Apps that exist only once their
own phase has run are left out until then: the CFM apps (`20-cfm-fork.sh`),
Trustee (`21-aci-confidential-spe.sh`) and Matchbox (`22-matchbox.sh`,
ADR-097), which starts first among the core apps, before the proxy that
calls it, and stops after it.

**Local development is not affected.** `docker compose` and `npm run dev` know
nothing of the schedule; the flag `LIVE_DEMO_OFFLINE` is unset there, so the
UI is online. To look at the offline notice locally:

```bash
cd ui && LIVE_DEMO_OFFLINE=true npm run dev   # every page shows the notice
```

## A session at night or at the weekend

### 1. Hold the stack, so the evening stop leaves it alone

```bash
# Until when, in UTC. Every scheduled stop before this instant is skipped.
# The tag on mvhd-ui holds the Azure job and the workflow.
az tag update --operation Merge --tags live-demo-hold-until=2026-10-10T22:00Z \
  --resource-id "$(az containerapp show -n mvhd-ui -g rg-mvhd-dev --query id -o tsv)" -o none
az containerapp show -n mvhd-ui -g rg-mvhd-dev --query 'tags."live-demo-hold-until"' -o tsv
```

Set the tag through the tags API, as above, and not with `az resource update
--set tags...`: that command reads the whole app and writes it back, and the
write fails on the app's Key Vault secrets (`ContainerAppSecretInvalid`:
"value or keyVaultUrl and identity should be provided"). `az tag update`
touches nothing but the tags and makes no new revision. It needs
`Microsoft.Resources/tags/write`, which the Container Apps Contributor role
does not list, so activate the project owner role in PIM first. Run this way
on 2026-12-10.

The same tag holds the SPE idle stop (ADR-072): while it lies in the future,
`mvhd-spe-idle-stop` logs `held until ... : no idle stop` and leaves both
workspaces running. For a demo day, set it to the evening stop
(`19:00Z` in winter, `18:00Z` in summer) and start the workspaces; the evening
stop then runs as usual.

The repository variable `LIVE_DEMO_HOLD_UNTIL` still holds the workflow, but
**not the Azure job**, which cannot read GitHub variables: use the tag.

Set it **before** 20:13 Berlin if you are starting in the afternoon and want to
carry on into the evening; then step 2 is not needed, the stack never stops.

### 2. Start it

```bash
gh workflow run aca-schedule.yml -f action=start
gh run watch "$(gh run list --workflow aca-schedule.yml --limit 1 --json databaseId -q '.[0].databaseId')"
```

A manual start runs on any day, holidays included. It takes about ten
minutes: Postgres first (a few minutes from Stopped), then the apps in
dependency order, then the UI leaves offline mode, then the Keycloak login
check. The run is green only when a login can be served.

Check it from the laptop:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://ehds.mabu.red/api/graph   # 401, not 503
./scripts/azure/check-keycloak-health.sh https://auth.ehds.mabu.red edcv  # exit 0
```

### 3. If you need the catalog crawler

It runs in office hours only. One crawl by hand:

```bash
az containerapp job start --name mvhd-catalog-crawler --resource-group rg-mvhd-dev
```

### 4. Deploying during the session

Merge as usual; `deploy-azure.yml` updates images on running apps. **Start
first, then merge.** What a deploy does to a stopped app has not been tried
yet; expect its post-deploy checks to fail against a stack that is not there.
`az containerapp update --image` keeps the UI's environment, so a deploy at
night does not take the UI out of offline mode, and one in the day does not
put it in.

### 5. When you are done

```bash
az tag update --operation Delete --tags live-demo-hold-until \
  --resource-id "$(az containerapp show -n mvhd-ui -g rg-mvhd-dev --query id -o tsv)" -o none
gh workflow run aca-schedule.yml -f action=stop
```

Forgot? The first scheduled stop after the hold expires stops it, which is
20:13 Berlin on the day after at the latest. A hold that ends on a Sunday night
leaves the stack running through Monday, which is office hours anyway.

## What state is it in

```bash
az containerapp list -g rg-mvhd-dev \
  --query "sort_by([].{app:name, status:properties.runningStatus, min:properties.template.scale.minReplicas}, &app)" -o table
az containerapp show -n mvhd-ui -g rg-mvhd-dev \
  --query "properties.template.containers[0].env[?name=='LIVE_DEMO_OFFLINE'].value | [0]" -o tsv
az postgres flexible-server show -n mvhd-pg-b53a0449 -g rg-mvhd-dev --query state -o tsv
az containerapp show -n mvhd-ui -g rg-mvhd-dev --query 'tags."live-demo-hold-until"' -o tsv
scripts/azure/18-offhours-jobs.sh --check
```

Off hours the expected picture is: every app `Stopped` except `mvhd-ui`
(`Running`, min 0, flag `true`), Postgres `Stopped`.

## When something is wrong

| Symptom                                               | Cause and fix                                                                                                                                            |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start run red at "Start Postgres first"               | The server did not reach Ready in five minutes. `az postgres flexible-server show ... --query state`; start it by hand and re-run the start.             |
| UI still shows the offline notice after a green start | The flag is still `true`: re-run the start, or `az containerapp update -n mvhd-ui -g rg-mvhd-dev --set-env-vars LIVE_DEMO_OFFLINE=false`.                |
| UI online at night, pages full of errors              | The flag is `false` but the backends are stopped (a manual flag change, or a failed stop). Run the stop again.                                           |
| Start green but sign-in fails                         | See [keycloak-realm-drift](keycloak-realm-drift.md); `scripts/azure/restore-keycloak-realm.sh`.                                                          |
| IdentityHub logs `Private key ... not found`          | Vault started before its unseal finished; see `docs/gotchas.md` (2026-09-26). Restart `mvhd-vault`, then re-run `mvhd-vault-bootstrap`.                  |
| Postgres `Ready` on a weekend nobody started          | Azure starts a stopped Flexible Server by itself after seven days. Stop it again: `az postgres flexible-server stop -n mvhd-pg-b53a0449 -g rg-mvhd-dev`. |
| `mvhd-*-down` alerts every evening                    | Expected: the replica alerts of `scripts/azure/07-observability.sh` fire when the stop has worked. Mute them off hours or read them in office hours.     |
| Klarbefund cannot connect or analyse in the evening   | Expected: Keycloak and the hosted analysis are stopped. Analysis on the device still works.                                                              |
