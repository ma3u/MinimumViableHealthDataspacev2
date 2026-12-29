---
title: "CFM spike (#973, ADR-085 step 1): onboarding and dispose through CFM work on our stack, with six fixes in Matthias's fork of eclipse-cfm"
status: current
owner: ma3u
updated: 2026-11-12
issue: https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/973
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-11-10 · [All documents](../../README.md) · Previous: [EEHRxF epics](eehrxf-epics-2026-11.md) · Next: [After the load tests](issue-571-after-the-load-tests.md)

<details>
<summary>Contents</summary>

- [eclipse-cfm v0.0.8, 2026-11-12: the fork moves to `v0.0.8-mvhd.1`](#eclipse-cfm-v008-2026-11-12-the-fork-moves-to-v008-mvhd1)
- [Round 4, 2026-11-10: the fork](#round-4-2026-11-10-the-fork)
  - [Where it is](#where-it-is)
  - [The fixes, and when each can go](#the-fixes-and-when-each-can-go)
  - [What changed here](#what-changed-here)
  - [Measured on the OrbStack stack](#measured-on-the-orbstack-stack)
  - [A seventh upstream behaviour](#a-seventh-upstream-behaviour)
- [Round 3, two activities of our own (superseded by round 4)](#round-3-two-activities-of-our-own-superseded-by-round-4)
  - [What is ours, why, and when it can go](#what-is-ours-why-and-when-it-can-go)
  - [Onboarding through `/onboarding`](#onboarding-through-onboarding)
  - [Suites, and the cleanup](#suites-and-the-cleanup)
  - [What is left](#what-is-left)
- [Step 3, 2026-11-10: the hub removes a participant, with CFM or without](#step-3-2026-11-10-the-hub-removes-a-participant-with-cfm-or-without)
- [Round 2, the proxy: what CFM 0.0.7 does on our stack (superseded by round 3)](#round-2-the-proxy-what-cfm-007-does-on-our-stack-superseded-by-round-3)
  - [What was built](#what-was-built)
  - [Results](#results)
  - [Why the control plane refuses](#why-the-control-plane-refuses)
  - [Three upstream behaviours found on the way](#three-upstream-behaviours-found-on-the-way)
  - [Suites after the spike](#suites-after-the-spike)
  - [Cleanup](#cleanup)
  - [What Matthias decided after round 2: option 2, an activity of our own](#what-matthias-decided-after-round-2-option-2-an-activity-of-our-own)
- [Round 1: Keycloak alone, 2026-11-09](#round-1-keycloak-alone-2026-11-09)
- [What Matthias decided after round 1: option 1, the proxy](#what-matthias-decided-after-round-1-option-1-the-proxy)
- [Reproduce](#reproduce)

</details>

<!-- docs-index:end -->

[ADR-085](../../ADRs/ADR-085-cfm-stays-as-eclipse-cfm-releases.md) step 1, in
four rounds on 2026-11-09 and 2026-11-10:

1. **Keycloak alone** cannot serve the agents' token exchange (below, "Round
   1"). Matthias chose ADR-085 step 2, a proxy.
2. **With the proxy** every token exchange succeeds and CFM provisions the
   IdentityHub half of a participant; our control plane refuses the EDC-V
   agent's config (below, "Round 2"). Matthias chose an activity of our own.
3. **With two activities of our own** in place of the EDC-V and IdentityHub
   agents, a participant registered at `/onboarding` is provisioned through
   CFM end to end: all six steps complete, siglet included, and the new
   participant fetches AlphaKlinik Berlin's catalogue over DSP. Dispose still
   fails, on the upstream `participantContextId` bug alone (below, "Round 3").
4. **With six fixes in a fork of eclipse-cfm** (Matthias: "Fix them in my own
   fork"), CFM runs on our stack with no proxy and no agent of our own:
   onboarding through `/onboarding`, the DSP catalogue, and dispose through
   the Tenant Manager all work (below, "Round 4").

## eclipse-cfm v0.0.8, 2026-11-12: the fork moves to `v0.0.8-mvhd.1`

v0.0.8 (2026-11-11) no longer merged into `v0.0.7-mvhd.3`, and the "CFM
fork" workflow went red. The routine of the
[runbook](../../knowledge/runbooks/cfm-fork.md):

- **Drop-check: nothing dropped.** v0.0.8 is three commits:
  [#232](https://github.com/eclipse-cfm/cfm/pull/232) (the failing
  activity's error in the profile),
  [#233](https://github.com/eclipse-cfm/cfm/pull/233) (dispose revokes the
  participant's credentials, queried by the holder's DID) and
  [#234](https://github.com/eclipse-cfm/cfm/pull/234) (the agents ask the
  IssuerService for `issuer-admin-api:holders:write`, `credentials:read` and
  `credentials:write` under the issuer's context, no longer
  `issuer-admin-api:admin`). None does what a patch's `drop_when` asks.
- **Rebase.** Only `fix/holder-id-for-did-with-port` conflicted, with #234's
  IssuerService signatures; its comment now says the onboarding agent queries
  credentials by the DID.
- **A seventh fix, g** ([#1105](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1105)):
  #233's revocation reaches the IssuerService, which answers `204`; the
  client wanted `200`, so every dispose ended in error although the
  credential was revoked.
- **Two hub changes.** `scripts/seed-cfm.sh` creates the three IssuerService
  scopes of #234 for `cfm-agents`, and gives the dataspace profile the
  MembershipCredential format the issuer's definition has. On EDC
  1.0.0-RC6 (#1094) that is `VC2_0_JOSE`; a profile asking for `VC1_0_JWT`
  left the credential request `REQUESTED` until the onboarding agent gave up.

Tag [`v0.0.8-mvhd.1`](https://github.com/ma3u/cfm/tree/v0.0.8-mvhd.1)
(`90b7ef1`). On the compose stack (RC6), `check-cfm-onboarding.sh`: 12 of 12,
deploy in 7 s, dispose in 4 s; the revoked credentials are in state 600 at
the IssuerService. Without fix g 11 of 12; with the old format 8 of 12.

## Round 4, 2026-11-10: the fork

### Where it is

[`ma3u/cfm`](https://github.com/ma3u/cfm), Matthias's fork of
[eclipse-cfm/cfm](https://github.com/eclipse-cfm/cfm), created on 2026-11-10
with his go: on
[`v0.0.7`](https://github.com/eclipse-cfm/cfm/releases/tag/v0.0.7), one branch
per fix, each with Go tests, merged into
[`mvhd/integration`](https://github.com/ma3u/cfm/tree/mvhd/integration) and
tagged [`v0.0.7-mvhd.2`](https://github.com/ma3u/cfm/tree/v0.0.7-mvhd.2)
(`8894f669`). Commits are Matthias's, with his private address and no
assistant attribution, so each branch can go upstream unchanged. The fork's
`main` is upstream's, untouched.

[`scripts/build-cfm-fork-images.sh`](../../../scripts/build-cfm-fork-images.sh)
builds the eight images from the tag as `mvhd/cfm-*:0.0.7-mvhd.2`, each
labelled with the commit; without a local checkout it clones the fork.
Nothing is reported to eclipse-cfm.

Keeping it in step with upstream (sync, drop-check per patch, rebase,
re-tag, rebuild, re-check) is the routine of
[runbook cfm-fork](../../knowledge/runbooks/cfm-fork.md). The weekly
upstream watch reads the fork from `.github/upstream.json` and, on a new
eclipse-cfm release, opens an issue that lists that routine as tasks.

### The fixes, and when each can go

| Branch                                   | Commit               | What it fixes                                                                                                                                                                                                                                                                                                    | Replaces here                                     | Can go when                                                                             |
| ---------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `fix/token-exchange-without-jwtlet` (a)  | `bd12c58`, `2189c08` | `tokenexchange.subjectTokenType` and `tokenexchange.clientId`/`clientSecret`: Keycloak's token exchange instead of jwtlet, a client-credentials subject token instead of a ServiceAccount file; the jwtlet agent skips resource mappings without `management.url`. Defaults unchanged (`tokenprovider.go` L123). | `jad/cfm/token-exchange.mjs`                      | upstream makes the token type and client authentication configurable                    |
| `fix/sts-in-identityhub` (b, c)          | `0e33eb1`            | `identityhub.sts.enabled`: the IdentityHub agent provisions an STS account and no Vault partition; the EDC-V agent writes `edc.iam.sts.oauth.*`.                                                                                                                                                                 | both activities of `services/cfm-connector-agent` | upstream supports IdentityHub's STS again, or our control plane takes CFM's Vault model |
| `fix/dispose-participant-context-id` (d) | `98ccd06`            | the Tenant Manager gives the dispose orchestration the deploy's outputs (`participantContextId`) at the top level                                                                                                                                                                                                | nothing (dispose did not work)                    | upstream fixes dispose                                                                  |
| `fix/edcv-delete-accepts-204` (e)        | `bb21a46`            | the EDC-V agent accepts `204` on a context delete                                                                                                                                                                                                                                                                | nothing                                           | upstream accepts `204`                                                                  |
| `fix/holder-id-for-did-with-port` (f)    | `7d36c57`            | the issuer holder is keyed by the participant context id, so a DID with `%3A` can be deleted, and the onboarding agent's revocation query (by that id) matches                                                                                                                                                   | nothing                                           | upstream keys holders so                                                                |

`go test` passes for every package except the three `sqlstore` ones, which
start Postgres through Testcontainers and were not run.

### What changed here

- The `cfm` profile runs `mvhd/cfm-*:0.0.7-mvhd.2`. `cfm7-token-exchange`,
  `jad/cfm/token-exchange.mjs` and `services/cfm-connector-agent` are removed;
  the agents' configs point the token exchange at Keycloak with client
  credentials, and the IdentityHub and EDC-V agents set
  `identityhub.sts.enabled`.
- `scripts/seed-cfm.sh` seeds upstream's `edcv-activity` and
  `identityhub-activity` again, and puts the IdentityHub participant in the
  dispose orchestration too (upstream leaves it out).
- `cfm-provision.ts` asks for the DSP profile through the connector VPA and
  writes the registration's details onto the context after provisioning
  (upstream's EDC-V agent creates it without properties).

### Measured on the OrbStack stack

| Check                                                  | Result                                                                                                                                                                                                                      |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/check-cfm-onboarding.sh` (Tenant Manager)     | 12 of 12: deploy `active` in 10 s; context, config, IdentityHub, DID document, holder, MembershipCredential; DSP catalogue from AlphaKlinik Berlin `200`; dispose in 4 s; context, holder and IdentityHub participant `404` |
| `/onboarding` on a dev server with `CFM_TENANT_URL`    | all six agents complete, credential `ISSUED`; listed as "Fork Check Clinic · data-holder"; context carries `registeredAt`                                                                                                   |
| Dispose of that participant through the Tenant Manager | `disposed` in 4 s; context, IdentityHub participant and holder `404`                                                                                                                                                        |

With the fork's CFM running and its test participants disposed, the suites
stay at their 1.0 floors: identity 31/0/0, dataspace 32/0/1, health domain
27/0/3. Afterwards the `cfm7-*` containers, their volume and images,
`cfm_v007`, the `cfm-agents` client and its scopes were removed again.

### A seventh upstream behaviour

A disposed participant profile stays in the Tenant Manager: a second DELETE
answers `500`, and the tenant cannot be deleted ("cannot delete tenant with
participants"). Only CFM's own database keeps the record; nothing is left on
the stack. Not fixed in the fork, as it was not among the six.

## Round 3, two activities of our own (superseded by round 4)

### What is ours, why, and when it can go

`services/cfm-connector-agent` (removed in round 4) is a
small Go module on eclipse-cfm v0.0.7's own agent runtime and control-plane
client. One image, two containers (`MVHD_AGENT` picks the activity):

| Activity                                    | In place of                     | Why                                                                                                                                                                                                                                                                                                                                                                                                       | It can go when                                                                                          |
| ------------------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `mvhd-connector-activity` (`activity.go`)   | eclipse-cfm's EDC-V agent       | Its config has no STS entries and a per-participant Vault partition ([`controlplane.go` L52-L66](https://github.com/eclipse-cfm/cfm/blob/v0.0.7/agent/common/controlplane/controlplane.go#L52-L66)); our control plane answers `400 'edc.iam.sts.oauth.client.id' is required`. Ours writes the context, the STS entries `provision.ts` writes, the DSP profile and the registration's details.           | Our control plane takes CFM's model (STS signing in a Vault partition), or CFM writes STS entries again |
| `mvhd-identityhub-activity` (`identity.go`) | eclipse-cfm's IdentityHub agent | It creates the participant with `provisionStsAccount: false` and a Vault partition ([`identityhub.go` L208-L255](https://github.com/eclipse-cfm/cfm/blob/v0.0.7/agent/common/identityhub/identityhub.go#L208-L255)); IdentityHub then makes no STS client, and DSP fails at "Failed to fetch client secret from the vault with alias: `<ctx>-sts-client-secret`". Ours creates it as `provision.ts` does. | The same: it belongs with the connector activity                                                        |

Ordering an activity _before_ the EDC-V agent, as first proposed, cannot
work: that agent creates the context and accepts only a `200`, so a context
created first fails it, and its config would still point the control plane
at a Vault partition our launchers do not use. Replacing it in the
orchestration is the smallest change that works.

The four upstream agents stay: jwtlet (behind the proxy), registration,
onboarding and siglet.

### Onboarding through `/onboarding`

The page posts to `/api/participants`; with `CFM_TENANT_URL` set the route
calls [`cfm-provision.ts`](../../../ui/src/lib/edc/cfm-provision.ts) instead of
`provision.ts`: a tenant, a participant profile (with the data plane mapping
siglet's agent needs and the registration's details), a wait until every
agent is active or one failed, then the context by its DID. Unset, nothing
changes. Measured on a dev server against the OrbStack stack, signed in with
a forged `edcadmin` session (Keycloak redirects only to the stack's own UI
ports):

| Step                                         | Result                                                                                               |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `/onboarding` "Register Participant"         | "Registration Submitted"; the participant is listed with its name and role                           |
| jwtlet, connector (ours), IdentityHub (ours) | complete: context with STS config and profile, IdentityHub participant with an STS client            |
| registration, onboarding                     | complete: issuer holder, MembershipCredential `ISSUED`                                               |
| siglet                                       | complete: transfer type mapping and data plane registered                                            |
| DSP catalogue request to AlphaKlinik Berlin  | `200`, 2 datasets                                                                                    |
| Dispose through the Tenant Manager           | **fails**: all five agents, ours included, get no `participantContextId`; the profile stays in error |

The hub itself has no route that removes a participant (`provision.ts` only
undoes a failed registration), so there is no hub path to hand dispose to
yet. The test participants were removed by hand (below).

### Suites, and the cleanup

On the stack rebuilt from `main` at `e1492052` (#1009's verification), with
the three CFM test participants present, then after removing them:

| Suite                                              | With the CFM participants | After the cleanup | Floor  |
| -------------------------------------------------- | ------------------------- | ----------------- | ------ |
| Identity (`scripts/run-ehds-identity-checks.sh`)   | 31 / 0 / 0                | (not rerun)       | 31/0/0 |
| Dataspace (`scripts/run-ehds-dataspace-checks.sh`) | 28 / 0 / 5                | 32 / 0 / 1        | 32/0/1 |
| Health domain (`scripts/run-ehds-tests.sh`)        | 27 / 0 / 3                | (not rerun)       | 27/0/3 |

The four extra skips were the test data, not CFM: the dataspace suite finds
its consumer by the slug `pharmaco`, and took the test participant
`pharmaco-research-ag-cfm-check-…`, which has no negotiations. A test
participant must not carry a seeded participant's slug in its name.

Cleanup: the three contexts, IdentityHub participants (which took their keys
and STS secrets from Vault), siglet mappings and issuer holders (three rows
in `issuerservice_v1`, keyed by DID, which the API cannot delete); then the
`cfm7-*` containers, volumes and image, `cfm_v007`, the `cfm-agents` client
and its twelve scopes. Nothing of the spike is left on the stack.

### What is left

- **Dispose.** Needs eclipse-cfm to carry `participantContextId` into the
  dispose orchestration. Until then the hub removes participants itself (step
  3, below). Not reported upstream: an outward message needs Matthias's go.
- **Azure (step 4).** The agent image would need building and pushing to ACR,
  and CFM's NATS streams need their own answer to a NATS restart (they live
  on `mvhd-nats`'s container storage and come back only when the managers
  start; `docs/gotchas.md` 2026-11-09, PR #1028).

## Step 3, 2026-11-10: the hub removes a participant, with CFM or without

The participant list and `/onboarding`'s cards already follow CFM: both read
the control plane's contexts, and the connector activity writes the
registration's details onto them. What step 3 added is
[`DELETE /api/participants/{id}`](../../../ui/src/app/api/participants/[id]/route.ts)
([`remove-participant.ts`](../../../ui/src/lib/edc/remove-participant.ts)),
`EDC_ADMIN` only:

- Only a context with `registeredAt` (registered through `/onboarding`) is
  removed; a seeded one answers `409` and nothing is touched, so the suites
  keep their providers and consumers.
- Issuer holder, siglet mapping (only with CFM), IdentityHub participant
  (its keys, STS client and credentials go with it), control plane context
  last, so a removal that stopped halfway can run again. Every step is in
  the answer; `complete` is false when one failed.
- With `CFM_TENANT_URL` set, the CFM profile and tenant first, best effort.
- `/onboarding` shows an `EDC_ADMIN` a "Remove participant" button, with a
  confirmation, on a participant registered there and on no other.
- With `CFM_TENANT_URL` set, `GET /api/participants` adds `cfm` to each
  participant: its Tenant Manager profile and state (`active`, `pending`,
  `disposed`, `error`), or `null` for one CFM did not provision. A Tenant
  Manager that does not answer leaves the field out
  ([`cfmStatesByDid()`](../../../ui/src/lib/edc/cfm-provision.ts), Bruno
  `05/33`).

Measured on the OrbStack stack with a dev server:

| Case                        | Answer                                                                                                                                                                                                                                                                 |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Seeded AlphaKlinik Berlin   | `409`, nothing touched                                                                                                                                                                                                                                                 |
| Unknown id / no session     | `404` / `401`                                                                                                                                                                                                                                                          |
| Onboarded by the hub itself | `200`, `complete: true`; control plane, IdentityHub, holder, STS client and Vault entries gone; again: `404`                                                                                                                                                           |
| Onboarded through CFM       | `200`, `complete: false`: context and IdentityHub participant gone; the CFM tenant stays ("cannot delete tenant with participants", dispose never finishes upstream); the holder CFM's registration agent keyed by DID cannot be deleted through the IssuerService API |

What remains for a CFM participant after removal, the DID-keyed holder and
the CFM tenant, disappears only with upstream's dispose fixed, or with a
registration activity of our own that keys the holder by context id.

## Round 2, the proxy: what CFM 0.0.7 does on our stack (superseded by round 3)

### What was built

- `jad/cfm/token-exchange.mjs` (removed in round 4): the
  proxy. It exists **only because of
  [`tokenprovider.go` L123](https://github.com/eclipse-cfm/cfm/blob/v0.0.7/common/tokenexchange/tokenprovider.go#L123)**,
  the fixed `subject_token_type` `jwt` Keycloak refuses, and can go once
  eclipse-cfm makes the type configurable (the clean long-term fix; not asked
  upstream). It rewrites that one parameter, adds the `cfm-agents` client's
  credentials as HTTP Basic (the agents send none), and passes the rest of
  the form and Keycloak's answer through unchanged. Two more things the agents
  need from a jwtlet: the subject token file, which it writes and renews, and
  jwtlet's mapping API, which it accepts without storing anything (a Keycloak
  token is not scoped per participant, so there is nothing to map; the jwtlet
  agent's step needs the 2xx).
- The compose profile `cfm` in `docker-compose.jad.yml`: the 0.0.7 Tenant
  Manager, Provision Manager and six agents, pinned by digest, configured in
  `jad/cfm/*.dotenv` after core-platform-distribution v0.0.39, with their own
  NATS (token auth) and database `cfm_v007`.
- [`scripts/seed-cfm.sh`](../../../scripts/seed-cfm.sh): the database, the
  `cfm-agents` client and the scopes CFM asks for, upstream's activity and
  orchestration definitions, a cell and an EHDS dataspace profile with our
  issuer's MembershipCredential.
- [`scripts/check-cfm-onboarding.sh`](../../../scripts/check-cfm-onboarding.sh):
  onboards one participant through the Tenant Manager, checks the control
  plane, IdentityHub, DID document, issuer holder and credential, disposes it
  and checks that it is gone.

Run beside the running OrbStack stack (`--no-deps`, own container names, own
NATS and database); nothing of the stack was restarted or reconfigured.
Onboarding went through the Tenant Manager's API, not the `/onboarding` page:
pointing the page at CFM is ADR-085 step 3.

### Results

| Part                                                    | Result                                                                                                                              |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Token exchange through the proxy                        | Works: 12 of 12 exchanges `200`, every scope the agents ask for                                                                     |
| Tenant Manager and Provision Manager with Keycloak auth | Work: definitions, cell, dataspace profile, tenant, participant profile                                                             |
| jwtlet agent (mapping no-op, derives the context id)    | Works                                                                                                                               |
| IdentityHub agent                                       | Works: participant, keys, DID document with CredentialService, DSP and DataService endpoints                                        |
| Registration agent (issuer holder)                      | Works (round 2; in round 1 the IssuerService timed out reading Keycloak's JWKS once)                                                |
| Onboarding agent (MembershipCredential over DCP)        | Works: the credential is issued and stored in the IdentityHub                                                                       |
| EDC-V agent (control plane context and config)          | **Fails**: `400 'edc.iam.sts.oauth.client.id' is required`                                                                          |
| Siglet agent                                            | Not reached: it depends on the EDC-V agent                                                                                          |
| Dispose                                                 | **Fails**: the registration and onboarding agents get no `participantContextId`; the orchestration stays open and the profile stays |
| Compensation after the failed deploy                    | **Fails**: the EDC-V agent's rollback calls our control plane's `204` on delete an error                                            |

With an orchestration that leaves out the two control-plane steps, a deploy
is `active` in 15 seconds.

### Why the control plane refuses

Since v0.0.3, CFM no longer provisions STS credentials
([eclipse-cfm/cfm#148](https://github.com/eclipse-cfm/cfm/pull/148): "We
switched to sts signing service with token exchange and vault"). Its
participant config is the two ids and a per-participant Vault partition the
control plane reaches by jwtlet token exchange
([`controlplane.go` L52-L66](https://github.com/eclipse-cfm/cfm/blob/v0.0.7/agent/common/controlplane/controlplane.go#L52-L66)).
Our launchers' control plane signs through the IdentityHub's STS with a
client id and a secret alias per participant, as
[`provision.ts`](../../../ui/src/lib/edc/provision.ts) sets them, and requires
`edc.iam.sts.oauth.client.id`. This is not a token problem: the token was
accepted, the config was refused.

### Three upstream behaviours found on the way

Not reported upstream (an outward message needs Matthias's go):

- Dispose does not carry `participantContextId` to the registration and
  onboarding agents, which require it; the dispose orchestration then blocks
  deleting its definition ("has ongoing orchestrations").
- The EDC-V agent's rollback accepts only `200` from a context delete;
  EDC 1.0 answers `204`
  ([`controlplane.go` L127-L150](https://github.com/eclipse-cfm/cfm/blob/v0.0.7/agent/common/controlplane/controlplane.go#L127-L150)).
- The registration agent keys the issuer holder by its DID. A DID with `%3A`
  in it makes the holder undeletable through our IssuerService's API (`400`,
  the ambiguous path encoding `provision.ts` already works around).

### Suites after the spike

Run on the same stack after both rounds and the cleanup, 2026-11-09 17:52 to
17:54, all at the 1.0 floors measured locally the same day (#927):

| Suite                                              | Passed / failed / skipped | Floor  |
| -------------------------------------------------- | ------------------------- | ------ |
| Identity (`scripts/run-ehds-identity-checks.sh`)   | 31 / 0 / 0                | 31/0/0 |
| Dataspace (`scripts/run-ehds-dataspace-checks.sh`) | 32 / 0 / 1                | 32/0/1 |
| Health domain (`scripts/run-ehds-tests.sh`)        | 27 / 0 / 3                | 27/0/3 |

They show the spike left the stack as it was; they say nothing about CFM,
which provisioned no participant they use.

### Cleanup

Both test participants were removed: their IdentityHub participants through
the API, round 2's issuer holder in `issuerservice_v1` (one row,
`cfm-check-31827f`, the API cannot delete it). Then the
`cfm7-*` containers and volumes, the `cfm_v007` database, the `cfm-agents`
client and the twelve client scopes `seed-cfm.sh` had added were removed, so
the stack is as it was. `--profile cfm up -d` and `seed-cfm.sh` recreate them.

### What Matthias decided after round 2: option 2, an activity of our own

1. **Make our control plane take CFM's config:** the upstream model, STS
   signing in a per-participant Vault partition reached by token exchange. A
   change to the launchers and to Vault (JWT auth trusting the proxy's
   tokens), locally and on Azure, and the partition would be guarded by a
   dataspace-wide token. The largest option, and the one that converges with
   upstream.
2. **A CFM activity of our own** that writes the STS entries and the
   IdentityHub STS secret, ordered before the EDC-V agent. CFM is built for
   extra agents (orchestration definitions are data), but it is Go code we
   own, and dispose still needs upstream's fix.
3. **ADR-078 decision 2 stays:** the hub provisions participants itself,
   which passes the suites today. ADR-085 decision 2.3 foresaw this.

Whichever it is, the three upstream behaviours above are worth reporting,
with his go.

## Round 1: Keycloak alone, 2026-11-09

Keycloak 26.8.2 (the compose stack's image), the `edcv` realm plus a
`cfm-agents` client with standard token exchange enabled. The request was
replayed twice: through eclipse-cfm v0.0.7's own `tokenexchange` package,
and with [`scripts/check-cfm-token-exchange.sh`](../../../scripts/check-cfm-token-exchange.sh),
which anyone can run again.

| Request                                                                  | Keycloak answers                                                                 |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| As the agents send it, no client credentials                             | `401 invalid_client`                                                             |
| As sent, client credentials as HTTP Basic (from `user:pass@` in the URL) | `400 invalid_request`: "Parameter 'subject_token' supports access tokens only"   |
| The same on the deprecated exchange (`--features=token-exchange:v1`)     | `400 invalid_request`: "Invalid token type, must be access token"                |
| As sent, but `subject_token_type` set to `...:token-type:access_token`   | `200`: a token with `role: admin` and the API scopes our runtimes already accept |

The one refusal that cannot be configured away is the token type. The agents
send `subject_token_type=urn:ietf:params:oauth:token-type:jwt`, fixed in code
([`tokenprovider.go` L123](https://github.com/eclipse-cfm/cfm/blob/v0.0.7/common/tokenexchange/tokenprovider.go#L123)).
RFC 8693 allows it ([section 3](https://datatracker.ietf.org/doc/html/rfc8693#section-3));
Keycloak accepts only `access_token` for a token it issued itself.

Everything else in the request would work:

- **Client authentication.** The agents send none, but Go's HTTP client sends
  HTTP Basic when the URL carries user info, so `tokenexchange.url` can be
  `http://cfm-agents:<secret>@keycloak:8080/realms/edcv/protocol/openid-connect`
  (the agent appends `/token`, [L129](https://github.com/eclipse-cfm/cfm/blob/v0.0.7/common/tokenexchange/tokenprovider.go#L129)).
  The secret then sits in the agent's configuration.
- **`resource`** (the participant context) is ignored by Keycloak. The token is
  dataspace-wide, as ADR-085 decision 2 expected.
- **`scope`.** Keycloak returns the client's default scopes, not the one asked
  for. `identity-api:credentials:read` and `identity-api:credentials:write`
  ([identityhub.go L37-L38](https://github.com/eclipse-cfm/cfm/blob/v0.0.7/agent/common/identityhub/identityhub.go#L37-L38))
  and the siglet scopes are not in our realm yet and would be added.
- **`audience`** has to name the requesting client (`cfm-agents`); another
  client's id is refused ("Requested audience not available").

Not measured, because the exchange fails first: whether the control plane,
IdentityHub and IssuerService accept the exchanged token, whose `aud` is
`cfm-agents`, and whether the CFM
managers, NATS and the orchestration run against our stack.

## What Matthias decided after round 1: option 1, the proxy

Each of these unblocks step 1; none is started.

1. **ADR-085 step 2, a token exchange of ours.** A small service with jwtlet's
   `POST /token` and mapping API, answering with a Keycloak client-credentials
   token. It can be as thin as a proxy that rewrites the one parameter to
   `access_token` and forwards to Keycloak. Ours to keep in step with jwtlet.
2. **An upstream change in eclipse-cfm:** make `subject_token_type`
   configurable, defaulting to `jwt`. One constant today, and it would let any
   RFC 8693 server that is not jwtlet serve the agents. Asking upstream is an
   outward message, so it needs Matthias's go; it does not help before a
   release that contains it.
3. **ADR-078 decision 2 stays** (ADR-085 decision 2.3), if neither is wanted.

Options 1 and 2 can go together: the proxy now, dropped once a release
carries the setting.

## Reproduce

Round 3, on the compose stack:

```bash
docker compose -f docker-compose.yml -f docker-compose.jad.yml --profile cfm up -d --build
./scripts/seed-cfm.sh
./scripts/check-cfm-onboarding.sh   # deploy, DSP catalogue, then dispose (fails upstream)
```

For `/onboarding`, run the UI with `CFM_TENANT_URL=http://localhost:18181/api`
and `CFM_CLIENT_SECRET=cfm-agents-local-dev`. `go test ./...` in
`services/cfm-connector-agent` and
`npx vitest run __tests__/unit/lib/edc-cfm-provision.test.ts` in `ui` cover
the code without a stack.

Round 1, Keycloak alone:

```bash
DOCKER_CONTEXT=desktop-linux scripts/check-cfm-token-exchange.sh
```

It starts its own Keycloak on port 18080 (`KC_PORT` to change it), removes it
on exit, and exits 1 while Keycloak refuses the agents' request as sent. It
does not touch the compose stack.
