---
type: runbook
title: Moving Azure from EDC 0.18 to EDC 1.0
description: What crosses over, what is rebuilt, what stays as the archive, and the gated steps, commands and rollback of the 1.0 cutover on rg-mvhd-dev.
resource: issue #881, ADR-078, ADR-055 (the 0.18 move this follows), branch feat/edc-1.0-rc
tags: [runbook, edc, azure, migration]
status: draft
---

# Runbook: moving Azure from EDC 0.18 to EDC 1.0 (#881)

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-29 · [All documents](../../README.md) · Previous: [SPE attestation on Azure](spe-attestation-azure.md) · Next: [Data plane on Azure](dataplane-on-azure.md)

<details open>
<summary>Contents</summary>

- [What happens to the data](#what-happens-to-the-data)
- [Green locally before Azure](#green-locally-before-azure)
- [Azure, in order](#azure-in-order)
- [The control plane restarts when NATS loses its task streams (ADR-084)](#the-control-plane-restarts-when-nats-loses-its-task-streams-adr-084)
- [Moving to the next release candidate (RC5 to RC6, RC6 to RC7, RC7 to RC8, #930)](#moving-to-the-next-release-candidate-rc5-to-rc6-rc6-to-rc7-rc7-to-rc8-930)
- [Moving to 1.0.0 (RC9 to the final release, #930)](#moving-to-100-rc9-to-the-final-release-930)
  - [What the RC moves taught us (RC6 2026-11-12, RC7 2026-11-17, RC8 2026-11-19)](#what-the-rc-moves-taught-us-rc6-2026-11-12-rc7-2026-11-17-rc8-2026-11-19)
- [Rollback](#rollback)
- [After a stable cutover](#after-a-stable-cutover)
- [Known limits on 1.0, as on the local stack](#known-limits-on-10-as-on-the-local-stack)

</details>

<!-- docs-index:end -->

It follows the 0.18 move ([edc-v018-on-azure](edc-v018-on-azure.md)): fresh databases beside the old ones, each app's definition saved first, rollback per app. [ADR-078](../../ADRs/ADR-078-edc-1-on-container-apps-without-cfm.md) decides the shape:

- Container Apps stay.
- CFM leaves; the hub provisions participants itself.
- siglet is the data plane, and the proxy's `/dataspace/data` is the transfer endpoint.

Matthias approves every step that changes Azure. Nothing runs during a live demo or a load test, and nothing merges to `main` while a live job runs. Pin the Docker engine for every local command (`DOCKER_CONTEXT=orbstack`).

Azure runs 1.0.0 since 2026-12-21 (RC5 from 2026-11-06, RC6 from 2026-11-12, RC7 from 2026-11-18, RC8 from 2026-11-20, RC9 from 2026-12-07, #930, #1299). The final 1.0.0 was released on 2026-12-18; its move is the RC procedure plus one step, the Flyway migrations, see "Moving to 1.0.0" below.

## What happens to the data

EDC ships no migration from 0.18 to 1.0, and the schemas differ, so nothing is migrated in place.

| Data                                   | On 0.18                                                       | On 1.0                                                                                                                                                                                          |
| -------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EDC databases                          | `controlplane_v018`, `identityhub_v018`, `issuerservice_v018` | **new** `_v1` databases (workflow `edc-v1-databases.yml`). The `_v018` ones are not written again: they are the archive and the rollback                                                        |
| siglet                                 | database `siglet`, 0.18 transfer types                        | **new** `siglet_v1` (0.1.6 refuses a database a newer build migrated); pull endpoint is the proxy                                                                                               |
| Participants (5 demo)                  | contexts on 0.18                                              | **re-created** by the seeds; same `did:web` identifiers, new context ids                                                                                                                        |
| Participants onboarded through CFM     | CFM tenants                                                   | **re-onboarded through the hub** (`POST /api/participants`, ADR-078) from their names and roles                                                                                                 |
| Keys                                   | Vault, under `<did>#key1`                                     | **new keys**: the seeds use `<did>#key1@<context id>`, the hub uses `<context id>-key1` (the compose Vault's file storage limits names; measured 2026-11-05). The 0.18 keys stay for a rollback |
| Credentials                            | IdentityHub                                                   | **re-issued** over DCP by the seeds and the hub                                                                                                                                                 |
| Assets, policies, contract definitions | 0.18 control plane                                            | **re-seeded**                                                                                                                                                                                   |
| Negotiations, agreements, transfers    | 0.18 control plane                                            | **not migrated**. They stay readable in the `_v018` databases. The DSP audit trail in Neo4j keeps its records; links to an old agreement answer 404 on 1.0                                      |
| Keycloak realm                         | Postgres                                                      | **changed in place** by `scripts/azure/wire-keycloak-edc1-scopes.sh`; 0.18 ignores the additions                                                                                                |
| Neo4j graph, audit chain               | Neo4j                                                         | **unchanged**                                                                                                                                                                                   |

## Green locally before Azure

- [x] The three suites at the 0.18 floors from empty `_v1` databases: identity 27/0/0, dataspace 32/0/1, health domain 27/0/3 (`5d7f2084`).
- [x] The hub's flows: Bruno `03 Data User` with `BRUNO_DSP_LIVE=1`, Playwright J1090 and J1091.
- [x] A new participant onboarded through the hub on 1.0: 201 with 7 steps, MembershipCredential within 6 s, DID resolves (`21aae2a1`).
- [x] The Keycloak delta on a 0.18 realm, applied twice, tokens unchanged for 0.18.
- [x] A rollback rehearsal: the 0.18 images on the old databases and keys, the suites at their floors again. On 2026-11-09 (#927), from the compose files of `80fea9ad^` and with no new seed: identity 27/0/0, dataspace 32/0/1, health domain 27/0/3. Forward again on `main`: identity 31/0/0 (the suite has grown since), dataspace 32/0/1, health domain 27/0/3. How, and why not `ba42e85^`: [the EDC runtimes README](../../../runtimes/edc/README.md#back-to-018-on-the-compose-stack).

## Azure, in order

Every step names its gate. A failed gate stops the run; the next step does not start. The `az` session lasts an hour (conditional access); log in again before each block.

**0. Window.** 07:00 to 20:00 Berlin, when ADR-053 runs the apps; no demo, no load test. Run `az login` with the PIM role active. Gate: `scripts/azure/check-keycloak-health.sh` exits 0.

**1. Save and look.** `scripts/azure/migrate-edc-to-v1.sh backup`, then `check`. Gate: eight YAML files in `~/.mvhd/edc-v1-rollback/latest`, and `check` shows the 0.18 images on the `_v018` databases.

**2. Keycloak.** `scripts/azure/wire-keycloak-edc1-scopes.sh`, then `--check`. Gate: the three admin scopes are on admin and provisioner, the issuer's `sub` mapper is present, and the 0.18 compliance job still passes.

**3. Images and databases.**

- `DOCKER_CONTEXT=orbstack scripts/azure/push-edc1-images.sh build`, then `push`. It prints `EDC1_TAG`; the images built on 2026-11-05 are `1.0.0-RC5-2fed8ce5b44e`.
- The workflow **EDC 1.0 databases** (`edc-v1-databases.yml`, PR #906 merged first), run as the CI identity.
- Gate: `push-edc1-images.sh check` lists the tag, and the workflow summary lists four databases present.

**4. EDC apps, one at a time.** `EDC1_TAG=<tag> scripts/azure/migrate-edc-to-v1.sh app controlplane`, then `identityhub`, then `issuerservice`. Each one runs the launcher image on its `_v1` database, with `prefix.mapping` and policy validation on. Gate per app: the revision is Healthy and its log has no `SEVERE` at boot. Then `scripts/azure/set-edc-log-level.sh`: the launcher's own command logs with ANSI colour codes, and the script appends `--log-level=info --no-color`. Every `app` run writes the plain command back, so run the script again after one.

**5. siglet.** `migrate-edc-to-v1.sh siglet` (0.1.6, `siglet_v1`, pull endpoint `https://<proxy>/dataspace/data`). Gate: `scripts/azure/17-siglet.sh --check` passes, and ports 8081 to 8083 are exposed.

**6. UI and proxy.** Merge `feat/edc-1.0-rc` into `main`; `deploy-azure.yml` builds and rolls both apps. Then run `migrate-edc-to-v1.sh proxy` and `ui`, which set the JWKS and the 1.0 addresses. Gate: both revisions are Healthy, and `/api/participants` lists contexts and does not answer 502.

**6b. Settings against the local stack.** `migrate-edc-to-v1.sh diff` (read-only). It compares the names of the settings the control plane, IdentityHub, IssuerService and siglet run with on Azure against those the compose files give the local 1.0 stack, the one the suites passed on, and fails on a deprecated name or on a difference not listed with its reason in the script. Values are not compared: they differ by host, and some are secrets. Gate: it exits 0. On 2026-11-06 this step was missing: the local gate was green while the control plane still carried the 0.18 key `edc.iam.trusted-issuer`, and every DSP request between participants answered 401 after the seeds (#881 finding 26). Against the definition saved before the cutover, `diff` names that key, the four `prefix-mapping` keys and the missing policy validation. It needs Docker for `docker compose config`, not a running local stack.

**7. Seeds.** Three runs, each after the one before it has succeeded. The workflows run from `main`, so step 6 comes first.

1. `scripts/azure/seed-issuer-identity-azure.sh seed`, then `verify` (job `mvhd-issuer-identity`): the issuer's key, context and credential definitions on `issuerservice_v1`. Gate: the issuer's DID resolves. `EDC_LINE=v1` is the default and applies no activation SQL: 1.0 activates the context through the identity API (state 200), and the 0.18 SQL would set it to 300. `EDC_LINE=v018` is for a rollback.
2. `edc-reseed-identity-layer.yml`, `plan` then `apply`: the five demo participants with `did:web:mvhd-identityhub%3A7083:<slug>`, through the compose sequence (contexts, IdentityHub records, context config with the DSP profile link, STS secrets, holders, a MembershipCredential each). Gate: the job ends with "OK: the five demo participants carry ... DIDs and hold a credential".
3. `edc-seed-data-assets.yml`, `plan` then `apply`: the standard policies (ADR-077), assets, contract definitions and each context's siglet data plane. Gate: `plan` afterwards lists assets and contract definitions for every context.

Negotiations and the federated catalogue have no Azure seed, as on 0.18: Bruno's live flow and the crawler make them. The IdentityHub contexts come up active from their manifests (`active: true`); the control plane contexts stay `CREATED`, which the hub accepts (#878, #891). The addresses match those `migrate-edc-to-v1.sh ui` sets (checked 2026-11-06).

**8. Re-onboard and check.**

- Onboard the former CFM participants through the hub's onboarding page. On 2026-11-06 CFM held six tenants; two were working participants and were onboarded again (Ostsee Klinikum Rostock, Stadtkrankenhaus Lichtenberg: 201, seven steps, a MembershipCredential each). The other four had no DID on Azure: failed test registrations, as #574 removed.
- Run the compliance ACA job (`target=azure`) at the Azure floors.
- Run the hub's own paths, which the #876 work put on `main`:
  - `/api/participants` lists the contexts. They stay `CREATED` on 1.0, and the route falls back to them (#878, #891).
  - `/api/negotiations` sends the offer's policy whole, to the server's DSP address. A stale context id answers 409.
  - `/api/agreements/{id}` gives the period and the policy for Details.
- Run Bruno `Azure-Dev` `03 Data User` 15 to 22 with the live DSP flow (`dspLiveFlow`, on for Azure-Dev): catalogue, FINALIZED, STARTED, data, agreement.
  - The skip on 21, the certificate-demo 404, is gone: the proxy serves the data (2026-11-06).
  - 23 to 26, the SPE import, count on Azure only while the chosen workspace runs (Matthias, 2026-11-06: the import is accepted as a demo for now). A 503 because the workspace is stopped or starting is expected, not a failure. The workspaces start on demand (ADR-072) and keep their store in tmpfs, so an import is lost when the workspace stops; that is accepted. The attested path (a sealed extract loaded after the Trustee releases the key, ADR-068) is a separate issue.
- Run Playwright J1090 and J1091 (`journeys/53`) in Demo Smoke.
- Run one transfer whose data opens, and one new onboarding from the UI.

What the first cutover (2026-11-06) found after the seeds, both fixed in the scripts:

- **Every DSP request between participants answered 401.** Azure's control plane still carried `edc.iam.trusted-issuer.*`: #754 moved the scripts to `edc.iam.trustedissuer` but never redeployed the app, and 0.18 kept reading the deprecated key. 1.0 reads only `trustedissuer`, so it trusted no issuer. `migrate-edc-to-v1.sh` now renames the key. Seen as Bruno 03/16 and the DSP suite's CAT-1.1 to 1.3; 1.0 logs nothing about why.
- **Every transfer ended TERMINATED** with "Refresh endpoint rejected by policy: scheme must be https". siglet's running revision had mounted the 0.18 `siglet.toml`, without `[token.refresh_endpoint_policy] allow_http`: `17-siglet.sh` wrote the new file after starting the revision, and the update that followed started none. The script now restarts the revision after it writes the file.

## The control plane restarts when NATS loses its task streams (ADR-084)

A new `mvhd-nats` revision or replica deletes `cn-stream` and `tp-stream`, and every negotiation answers 500 until the control plane restarts ([ADR-084](../../ADRs/ADR-084-the-control-plane-restarts-when-its-nats-task-streams-are-gone.md), `docs/gotchas.md` 2026-11-09). The launcher's liveness check reports the missing streams, and the control plane's liveness probe restarts it. To roll it out, in the window of step 0:

1. `migrate-edc-to-v1.sh backup`, so `rollback controlplane` returns to the running 1.0 definition.
2. `DOCKER_CONTEXT=orbstack scripts/azure/push-edc1-images.sh build`, then `push`. It prints the new `EDC1_TAG`.
3. `EDC1_TAG=<tag> scripts/azure/migrate-edc-to-v1.sh app controlplane`, then `set-edc-log-level.sh`. The revision gets the image and three probes: startup on `/api/check/startup`, liveness on `/api/check/liveness` (every 30 s, failing after 3), readiness on TCP 8080.
4. Gate: the revision is Healthy, and its liveness lists the streams:

   ```bash
   script -q /dev/null az containerapp exec -n mvhd-controlplane -g rg-mvhd-dev \
     --command "wget -qO- http://127.0.0.1:8080/api/check/liveness"
   ```

   The answer has a component `NATS task streams` with `"isHealthy":true`. `exec` needs a terminal, hence `script`.

5. Drill, optional, about two minutes of 500s: `az containerapp revision restart -n mvhd-nats -g rg-mvhd-dev --revision <its active revision>`. Gate: the control plane's system log shows `ProbeFailed` three times, then `ContainerTerminated` with reason `ProbeFailure` and a new `ContainerStarted`; both streams are back; Bruno `Azure-Dev` `03 Data User` passes.

Done on 2026-11-09: images `1.0.0-RC5-9be6b44cd517`, revision `mvhd-controlplane--0000198`, backup `~/.mvhd/edc-v1-rollback/20261109T155944Z` (revision 196). The drill passed: two minutes from the NATS restart to both streams back, then `03 Data User` 26 of 26 (timeline in `docs/gotchas.md`, 2026-11-09).

A script that changes `mvhd-nats` (`04-edc-services.sh`) restarts the control plane after it (`restart_controlplane_after_nats_change` in `env.sh`). Anything else that touches NATS, an image change by hand included, leaves it to the probe: about two minutes of 500s. `MVHD_NATS_TASKSTREAMS_LIVENESS_ENABLED=false` on the control plane turns the check off.

The check stays: EDC declined it upstream on 2026-11-10 ([eclipse-edc/Connector#6211](https://github.com/eclipse-edc/Connector/pull/6211)), so ADR-084's decision 6 will not remove it. It assumes the control plane creates the streams (`EDC_NATS_CN_SUBSCRIBER_AUTOCREATE=true` and the `TP` one, set by `04-edc-services.sh`). If the streams are ever provisioned outside EDC, as EDC recommends for production, turn the check off, or a lost stream restarts the control plane in a loop (`docs/gotchas.md`, 2026-11-09, "Upstream").

## Moving to the next release candidate (RC5 to RC6, RC6 to RC7, RC7 to RC8, #930)

An EDC release candidate ships no schema migration from the one before it: RC6 changed seven Connector and seven IdentityHub schemas and dropped the column migrations ([Connector #6186](https://github.com/eclipse-edc/Connector/pull/6186)). So each RC starts on fresh databases next to the previous set, which stays as the rollback. The set is named by `EDC_DB_SUFFIX` in `scripts/azure/env.sh` (`_v1` RC5, `_v1rc6` RC6, `_v1rc7` RC7, `_v1rc8` RC8); siglet keeps `siglet_v1`. RC7 changed one Connector schema, the federated catalog's `edc_target_node_directory` (a `counter_party_id` column, [Connector #6209](https://github.com/eclipse-edc/Connector/pull/6209)), and no IdentityHub schema; the rule holds anyway, since a table created on RC6 never gets the column. RC8 changed no schema at all (no `*.sql` in either delta); it gets its own set so that `_v1rc7` stays an untouched rollback.

1. Window, `az login`, `scripts/azure/check-keycloak-health.sh` as in step 0; no load test.
2. `migrate-edc-to-v1.sh backup`: the saved definitions name the previous images and the previous database set.
3. `push-edc1-images.sh build`, then `push` (`EDC_VERSION` defaults to the RC in `runtimes/edc`). Gate: `check` lists the new tag.
4. The workflow **EDC 1.0 databases** creates the new set. Gate: its summary lists them.
5. `EDC1_TAG=<tag> migrate-edc-to-v1.sh app controlplane`, `identityhub`, `issuerservice`, one at a time, then `set-edc-log-level.sh` and `migrate-edc-to-v1.sh diff`. Gate per app as in step 4 above.
6. The seeds of step 7, in order: issuer identity, the identity layer, the data assets. Participants onboarded through the hub or CFM are onboarded again.
7. The compliance job (`target=azure`) and Demo Smoke at their floors.

Rollback: `migrate-edc-to-v1.sh rollback <app>`, newest first. The previous database set and its keys in Vault are untouched.

RC7, done 2026-11-18 (#930): images `1.0.0-RC7-69a2f1c4df35`, revision 0000210 of each EDC app, backup `~/.mvhd/edc-v1-rollback/20261118T065732Z` (RC6 on `_v1rc6`). The compliance job on Azure: dataspace 30/0/3, identity 18/0/23, health domain 28/0/2; Demo Smoke green; CFM `check-onboarding` 10/0. `_v1rc6` stays until step 8.

RC8, done 2026-11-20 (#930): images `1.0.0-RC8-1957081c84ea`, pushed the evening before, since `push` moves no app; revision 0000212 of each EDC app (0000213 after `set-edc-log-level.sh`); backup `~/.mvhd/edc-v1-rollback/20261120T063700Z` (RC7 on `_v1rc7`). No step needed a fix. The compliance job on Azure: dataspace 30/0/3, identity 18/0/23, health domain 29/0/1; Demo Smoke green; CFM on `0.0.9-mvhd.2`, `check-onboarding` 10/0. `_v1rc7` stays until step 8.

RC9, prepared 2026-11-28 (#1299): from RC9 EDC loads its SQL, HashiCorp Vault and NATS task extensions only when `edc.feature.*` selects them, and a runtime without the keys starts on in-memory stores and the in-memory vault with no error ([Connector #6277](https://github.com/eclipse-edc/Connector/pull/6277) to [#6280](https://github.com/eclipse-edc/Connector/pull/6280)). The keys are set ahead, on RC8, which ignores them: `persistence=postgres`, `vault=hashicorp` and `events=nats` for every runtime, `statemachine=task` for the control planes (the TCK one without the vault and events), in `docker-compose.jad.yml`, `docker-compose.tck.yml`, `settings()` here and `04-edc-services.sh`. On compose RC8 gave the same numbers with them (41/0/0, 37/0/1, 29/0/1). Azure takes them with step 5 of the RC9 move.

RC9, local gate 2026-12-07 (#1299): from empty volumes (RC8's backed up as `mvhd_bak_rc8_20261207_*`), `check-edc-features.sh --restart` 25/0/6, identity 41/0/0, dataspace 37/0/1 (with the `streaming` profile), health domain 29/0/1, Bruno 246/0, Vitest green; CFM onboarding not run (CFM unchanged at v0.1.0). No script of ours needed a change for RC9 itself. EDC logs the feature selection at **debug** level only (`FeatureFilter` in Runtime-Metamodel's `boot`, where the boot module moved with [Connector #6283](https://github.com/eclipse-edc/Connector/pull/6283)), so `check-edc-features.sh` skips its log check at the default level and relies on the storage check after a restart. The DSP TCK moves to 1.0.3 with it ([Connector #6292](https://github.com/eclipse-edc/Connector/pull/6292)). Azure followed the same day (next paragraph).

RC9 on Azure, done 2026-12-07 (#1299): images `1.0.0-RC9-8342367aa0e5`, revision 0000215 of the control plane and 0000214 of IdentityHub and IssuerService (0000216, 0000215, 0000215 after `set-edc-log-level.sh`), on `_v1rc9`; backup `~/.mvhd/edc-v1-rollback/20261207T121115Z` (RC8 on `_v1rc8`). `migrate-edc-to-v1.sh app` set the `EDC_FEATURE_*` keys, no app logged `SEVERE` at boot, and `diff` passed. No step needed a fix; `migrate-edc-to-v1.sh` needs PyYAML on PATH. The seeds: issuer identity verified, the five demo participants with a MembershipCredential each, every context ACTIVATED with its assets (IRS has none). Demo Smoke green, Bruno `Azure-Dev` 212/0 with the live DSP flow (FINALIZED, STARTED, data, SPE import). The compliance job on Azure: dataspace 30/0/8, identity 18/0/23, health domain 29/0/1. A first run right after the seeds gave dataspace 28/0/10: XFER-4.2 and 4.3 skip while the consumer holds no transfer, so run it after Bruno's live flow. The five new skips against RC8 are PUSH-4b (ADR-095), which needs the proxy on `localhost`. `_v1rc8` stays until step 8.

8. After the first off-hours stop and start on the new RC (Demo Smoke green after the morning start), drop the previous set: the workflow **EDC databases of a previous release candidate** (`edc-drop-rc-databases.yml`), `plan` with the old suffix, then `drop` on Matthias's go. It refuses the set the apps run on. From then on there is no rollback to the previous RC. RC5's `_v1` set: checked 2026-11-13, it held only the five demo participants, all re-seeded on RC6.

## Moving to 1.0.0 (RC9 to the final release, #930)

From 1.0.0 an EDC runtime creates no tables. The Schema Bootstrapper and `edc.sql.schema.autocreate` are gone; each component ships versioned Flyway scripts and a migration image, `ghcr.io/eclipse-edc/<component>-migrations:<version>`, that applies them and exits 0 ([Connector #6339](https://github.com/eclipse-edc/Connector/pull/6339), [IdentityHub #1347](https://github.com/eclipse-edc/IdentityHub/pull/1347), [the decision record](https://github.com/eclipse-edc/Connector/tree/v1.0.0/docs/developer/decision-records/2026-12-07-database-migrations)). There is no migration from an RC schema ("nuke-and-pave" in upstream's words): a database that holds one has no Flyway history, and the image fails there. So 1.0.0 starts on a new set, `_v100`, and `_v1rc9` stays as the rollback. From 1.0.0 on, a release migrates the same databases, so the suffix stays `_v100`.

What else changed for the hub between RC9 and 1.0.0:

- A credential definition names a DCP profile instead of a format: `"profile": "vc11-sl2021/jwt"` where it said `"format": "VC1_0_JWT"` ([IdentityHub #1345](https://github.com/eclipse-edc/IdentityHub/pull/1345)). The seeds (`jad/seed-issuer-defs.sh`, `jad/seed-ehds-credentials.sh`, `scripts/seed-test-issuer.sh`, `scripts/azure/issuer-identity-job.sh`) and the TCK issuer extension say so now.
- `web.http.protocol.virtual` is `edc.dsp.callback.virtual` ([Connector #6331](https://github.com/eclipse-edc/Connector/pull/6331)); the old key still works with a warning.
- A NATS task not found in the store is retried after 100 ms ([Connector #6382](https://github.com/eclipse-edc/Connector/pull/6382)), so the two `edc.negotiation.send.retry.*` keys of #1430 are gone again.
- No dependency pin of `runtimes/edc` moved: jnats, JUnit, the DataPlane SDK and the TCKs are the versions 1.0.0 uses.
- kafka-clients stays at 4.3.2, below the 4.4.0 of #1394: 4.4.0 cannot push to Azure Event Hubs (`docs/gotchas.md`, 2026-12-21).
- CFM moves with it ([#1442](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1442), [cfm-fork](cfm-fork.md)): the Tenant Manager and the six agents to `0.1.1-mvhd.1` (DID service ids as URIs, and the patch that deletes a participant context's config before the context), pmanager stays `0.1.0-mvhd.1`. CFM starts on a fresh database, `cfm_v100`: its tenants point at participant contexts in the RC9 set, and the Provision Manager never replaces an orchestration definition that has run, so the dispose order 1.0.0 needs (`connector-rollback` after `siglet-rollback`) only reaches a new database. `cfm` stays as the rollback.

The steps, after the RC ones:

1. Window, `az login`, `scripts/azure/check-keycloak-health.sh`; no load test.
2. `migrate-edc-to-v1.sh backup`.
3. `push-edc1-images.sh build`, then `push` (`EDC_VERSION` 1.0.0). Gate: `check` lists the new tag. Also `20-cfm-fork.sh images`, which moves no app either. Gate: `20-cfm-fork.sh --check` lists all eight images `present`, seven at `0.1.1-mvhd.1` and pmanager at `0.1.0-mvhd.1`.
4. Merge the 1.0.0 change into `main`, so that the workflow **EDC 1.0 databases** reads `_v100` from `env.sh`, then run it. Gate: its summary lists `controlplane_v100`, `identityhub_v100`, `issuerservice_v100` and `cfm_v100`.
5. `scripts/azure/run-edc-migrations.sh all`: one job per component, `mvhd-edc-migrate-<x>`, Flyway against `<x>_v100`. Gate: each ends `Succeeded` and its log says `now at version v1.0.0`.
6. `EDC1_TAG=<tag> migrate-edc-to-v1.sh app controlplane`, `identityhub`, `issuerservice`, one at a time; it also drops `EDC_SQL_SCHEMA_AUTOCREATE` and moves `WEB_HTTP_PROTOCOL_VIRTUAL` to `EDC_DSP_CALLBACK_VIRTUAL`. Then `set-edc-log-level.sh` and `migrate-edc-to-v1.sh diff`. Gate per app as in step 4 above.
7. The seeds of step 7, in order: issuer identity, the identity layer, the data assets.
8. CFM, after the issuer identity (its seed reads the MembershipCredential definition from the issuer). Note what `20-cfm-fork.sh --check` reports under `runs` first; that is the way back. Then `CFM_AZURE_GO="mvhd-cfm-tmanager mvhd-cfm-pmanager mvhd-cfm-agents" 20-cfm-fork.sh apps` (on `cfm_v100`, the default since `EDC_DB_SUFFIX` is `_v100`), `seed`, `check-onboarding`. Gates: `--check` shows the three apps Healthy and `runs` the new tags; `seed` prints `MembershipCredential: <id>, VC1_0_JWT` (the definition's profile is `vc11-sl2021/jwt`) and a dataspace profile; `check-onboarding` 10 passed, 0 failed, the dispose included.
9. The push data plane (ADR-095, [dataplane-on-azure](dataplane-on-azure.md)): it has its own image, which `push-edc1-images.sh` does not build. `23-dataplane.sh images`, then `DATAPLANE_AZURE_GO=mvhd-dataplane 23-dataplane.sh app`. Start SPE-1 (it must be attested), then `23-dataplane.sh check-streaming`. Gate: `Kafka-PUSH: COMPLETED`, 121 records, `event hubs in use: 0 of 10`. Stop SPE-1 again.
10. The compliance job (`target=azure`) and Demo Smoke at their floors.

Rollback: `migrate-edc-to-v1.sh rollback <app>`, newest first; the apps go back to the RC9 images on `_v1rc9`. CFM goes back from a worktree of `main` before #1443 (`git worktree add <dir> 55e17c30`; both forks at `v0.1.0-mvhd.1` there, whose images stay in the registry): `CFM_DB=cfm CFM_AZURE_GO="mvhd-cfm-tmanager mvhd-cfm-pmanager mvhd-cfm-agents" scripts/azure/20-cfm-fork.sh apps` from it. The database `cfm` kept its definitions and tenants, so no `seed`.

1.0.0 on Azure, 2026-12-21 (#930): backup under `~/.mvhd/edc-v1-rollback/20261221T070805Z/` (the data plane's spec added the same day). Flyway took all three databases to `v1.0.0`; controlplane, identityhub and issuerservice run `1.0.0-55e17c3070b7` (revisions 0000217, 0000216, 0000217), 0 SEVERE at boot. The issuer identity, the identity layer (all five participants received a MembershipCredential over DCP) and the data assets seeded. CFM: tmanager and agents at `0.1.1-mvhd.1`, pmanager on `cfm_v100` only after a new revision (`docs/gotchas.md`, 2026-12-21; `20-cfm-fork.sh` now starts one), `check-onboarding` 10/0. The push data plane went from RC8 to 1.0.0 and failed `check-streaming` with kafka-clients 4.4.0; with 4.3.2 (`1.0.0-31c7d486d681`, revision 0000003) Kafka-PUSH COMPLETED in 28 s, 121 of 121. Compliance on Azure: dataspace 30/0/8, identity 18/0/23, domain 30/0/0. Demo Smoke: Bruno 214/1, the one failure `03 Data User/32` because Azure's Neo4j has not loaded `neo4j/register-omop-ig-catalogue.cypher` (#1432), not EDC.

1.0.0, local gate 2026-12-19 (#930): from empty volumes (compose project `mvhd-edc100`; RC9's volumes kept under the old project), the Flyway containers applied `V1.0.0__init` to every database before its runtime started. The first seed failed on the service ids (IdentityHub #1339, above); with them fixed, `seed-all.sh`, `seed-simpl-ga.sh` and `seed-second-data-space.sh` ran through, the second one including a test issuer started by `seed-test-issuer.sh` after its own migration. `check-edc-features.sh --restart` 31/0/6, identity 41/0/0, dataspace 37/0/1 with the `streaming` profile (Kafka-PUSH and Kafka-PULL, PUSH-4b.4 and 4b.5, complete; CAT-1.4 skips as always), health domain 29/0/1 after `neo4j/fhir-to-omop-transform.cypher` and `neo4j/register-ehds-credentials.cypher` (OMOP-4.6 skipped, the same as RC9, because the check looked for `HAS_PROCEDURE`, which nothing writes; the transform links `HAS_PROCEDURE_OCCURRENCE`. With the check fixed and a Synthea cohort loaded, 162 patients and 23,319 procedure links, health is 30/0/0 on 1.0.0), Bruno with `BRUNO_DSP_LIVE=1` 248/0, Playwright J1090 to J1092 and J1106 to J1108 green. One Bruno request had to change, and not because of 1.0.0: `03 Data User/16` took the first dataset of AlphaKlinik's catalogue, which since the second data space is `bonus-programme-answer`, bound to an attested purpose PharmaCo cannot prove; it now takes the first one PharmaCo can be granted. A negotiation reached FINALIZED in 254 to 307 ms with the hub's fetch settings and 695 to 786 ms with EDC's defaults (J1091, warm runs 3 to 7, agent off), with no `Task not found` retry in either; see fewer-hops-rollout.md, "The waits between the steps".

### What the RC moves taught us (RC6 2026-11-12, RC7 2026-11-17, RC8 2026-11-19)

The RC6 and RC7 moves broke the same way: EDC changed a contract that our scripts fill in by hand, and the suites failed with no error at the default log level. State that EDC writes and reads itself moved with it every time. RC8 broke no gate; the one thing it changed for us was a log line a diagnostic script reads.

- **Read the delta for what our scripts write, before building.** `gh api repos/eclipse-edc/Connector/compare/v1.0.0-RC6...v1.0.0-RC7 --jq '.total_commits, [.files[].filename]'` (and the same for IdentityHub). Look for `extensions/common/vault`, `*.sql`, DCP credential formats and the data plane registration body. Each break so far was one of these:

  | RC  | Change                                                                                                                           | What of ours it broke                                                                                          |
  | --- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
  | RC6 | IdentityHub [#1248](https://github.com/eclipse-edc/IdentityHub/pull/1248): a credential's format comes from the issuer's profile | the credential requests asked for `VC1_0_JWT`; the holder refused the `VC2_0_JOSE` delivery                    |
  | RC6 | Connector [#6196](https://github.com/eclipse-edc/Connector/pull/6196): a data plane registers `profiles`, not `transferTypes`    | `seed-second-data-space.sh` (surfaced on RC7): AlphaKasse's transfers ended "No dataplane found"               |
  | RC7 | Connector [#6213](https://github.com/eclipse-edc/Connector/pull/6213): a Vault alias is encoded once, not twice                  | the issuer's signing key, written by `jad/bootstrap-vault.sh` and `issuer-identity-job.sh` under the old name  |
  | RC8 | Connector [#6242](https://github.com/eclipse-edc/Connector/pull/6242): Linked Data credentials are opt-in                        | no gate; `run-simpl-issuer-interop.sh` no longer named the refusal ("No verifier could handle the input data") |

- **During the overlap, write both forms.** The issuer key goes under both Vault names and the data plane registration sends both field names, so a rollback to the previous RC still works. Drop the old form with the previous database set (step 8).
- **A stalled issuance shows as a state number, not an error.** The issuance process sits in `APPROVED` (100) when the issuer cannot sign and in `DELIVERING` (150) when the holder refuses the delivery. Turn the issuer to debug (`set-edc-log-level.sh debug` on Azure; locally a compose override that adds `--log-level=debug` to the issuer's `java` command), and when the cause is still empty, capture the holder's credential port 7082 ([gotchas](../../gotchas.md), 2026-11-12 and 2026-11-17).
- **Gate locally from empty volumes**, after backing up the previous RC's (`docker volume` copies named `mvhd_bak_<rc>_<date>_{postgres_data,vault_data,vault_keys,nats_data}`), and run [`check-edc-features.sh --restart`](../../../scripts/check-edc-features.sh) first (#1299: every runtime on Postgres and the HashiCorp Vault, not on the in-memory defaults RC9 falls back to without an error; on RC8 31 passed, 0 failed, 6 skipped, the feature log lines skipped until RC9), then all five: identity, dataspace, health domain, Bruno, and the CFM onboarding check. RC7's numbers: 41/0/0, 32/0/1, 27/0/3, 226/0, 12/0; RC8's: 41/0/0, 32/0/1, 28/0/2, 226/0, 12/0. Back up `cfm7_nats_data` as a fifth volume and reset it with the others. The Neo4j volume is not reset: when it is kept, load the seed files `main` changed since ([gotchas](../../gotchas.md), 2026-11-19). The second data space's checks (DELIVER-8, TRUST-6, PURPOSE-7) were the only ones to find the data plane break.
- **Compose, when the stack runs from a worktree:** set `COMPOSE_PROJECT_NAME=minimumviablehealthdataspacev2` or a second project starts beside the running one; leave `cfm` out of `COMPOSE_PROFILES` for `bootstrap-jad.sh`, whose pull step fails on the local-only CFM images, and start the `cfm` profile after it; start the wellbeing issuer only after `seed-test-issuer.sh` has created its database, or restart it.
- **CFM moves on its own clock.** Its release can carry the same rename (eclipse-cfm/cfm#243 for `profiles`); move it in the same branch when it does ([cfm-fork](cfm-fork.md)). The fork workflow's "Patches on upstream main" check warns ahead of a release: on 2026-11-17 upstream's removal of the Certo agent ([eclipse-cfm/cfm#245](https://github.com/eclipse-cfm/cfm/pull/245)) conflicted with our patch in `agent/orchestration/certo/launcher/launcher.go`; `v0.0.9-mvhd.2` (2026-11-19) takes that hunk out of the patch, and the check passes again.

## Rollback

The way back to 0.18 is closed since 2026-11-09 (#927): the CFM apps and the 0.18 data planes are deleted, and `edc-retire-v018-azure.yml` (#927 step 6, PR #1048) drops the `_v018` databases. What follows is the record of the cutover's rollback, not a step to take.

- **EDC apps and siglet:** `migrate-edc-to-v1.sh rollback <name>` for each app, newest first. The saved definitions name the 0.18 images and the `_v018` databases, which 1.0 never wrote, and the 0.18 keys are still in Vault.
- **UI and proxy:** revert the merge on `main`. Their saved definitions name `:latest`, which the merge moved; `rollback ui` and `rollback proxy` only restore the settings.
- **Keycloak:** the additions stay; 0.18 ignores them.
- **Databases:** keep the `_v1` databases until the cause is understood.

## After a stable cutover

- Done 2026-11-09 (#927): retire the CFM apps (tenant manager, provision manager, the four agents, the shim) and the 0.18 data planes `mvhd-dp-fhir` and `mvhd-dp-omop` (ADR-078).
- Done: remove the CFM views from `/api/admin/components` and `/topology`.
- Done 2026-11-11: the `_v018` databases were dropped by the guarded workflow `edc-retire-v018-azure.yml` (#927 step 6, PR #1048).

CFM itself stays, as eclipse-cfm releases ([ADR-085](../../ADRs/ADR-085-cfm-stays-as-eclipse-cfm-releases.md)); until its step 3 the hub's own provisioning is the default.

## Known limits on 1.0, as on the local stack

- siglet renews an access token after its hour once each participant has a signing key mapping ([gotchas](../../gotchas.md), 2026-11-19; shown on Azure 2026-11-25, #888). On compose the mappings are in memory: run `./jad/seed-all.sh --only 5` after a siglet restart.
- The EHDS policy constraints are declared, not enforced (finding 21), as on 0.18.
- Upstream: the hidden key-alias error (finding 18), and whether 1.0 can log why an issuer is refused (TRUST-6.4).
