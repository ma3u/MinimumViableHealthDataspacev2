---
type: runbook
title: SPE attestation on Azure (ACI confidential containers and Trustee)
description: Set up, pin, check, stop and start the two SPE workspaces on ACI confidential container groups, attested to the access body's Trustee; with every failure seen on 2026-11-01/02, its log line and its fix.
resource: scripts/azure/21-aci-confidential-spe.sh, scripts/azure/aci/spe-workspace.template.json, scripts/check-confcom-measurement.sh, services/spe-loader/, services/spe-loader/patches/snp-attester-plain-report.patch, trustee/reference-values-aci.example.json, trustee/policies/attestation-ear-cpu.rego, ui/src/app/admin/attestation/
tags:
  [
    runbook,
    azure,
    aci,
    confidential-computing,
    sev-snp,
    trustee,
    spe,
    issue-774,
    issue-833,
  ]
generated: { by: claude-code/opus-5.5, at: 2026-11-02T00:00:00Z }
verified: { by: UNKNOWN, at: UNKNOWN }
status: draft
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-29 · [All documents](../../README.md) · Previous: [Query audit chain](query-audit-chain.md) · Next: [EDC 1.0 on Azure](edc-1-on-azure.md)

<details open>
<summary>Contents</summary>

- [What runs where](#what-runs-where)
- [Prerequisites](#prerequisites)
- [Phase 21, in order](#phase-21-in-order)
  - [The prebuilt store (ADR-110)](#the-prebuilt-store-adr-110)
- [First attestation and pinning the reference values](#first-attestation-and-pinning-the-reference-values)
- [Checking](#checking)
- [Stopping, starting, costs](#stopping-starting-costs)
- [Troubleshooting by symptom](#troubleshooting-by-symptom)
- [Related](#related)

</details>

<!-- docs-index:end -->

How the hub's two secure processing environments (EHDS Art. 73) prove
themselves on Azure before they get any data. Design:
[ADR-068](../../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md)
(Trustee run by the access body, Neo4j loaded per permit from a sealed extract);
placement on Azure:
[ADR-069](../../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)
(accepted 2026-11-02); TCB minimums:
[ADR-073](../../ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md)
(accepted 2026-11-24). Everything below was done live in
[#774](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/774) on
2026-11-01 and 2026-11-02. For the concepts behind these steps (CNCF
Confidential Containers, the chain of trust, what a query goes through), read
[the secure processing environment](../../developer/secure-processing-environment.md)
in the developer manual first.

## What runs where

| Part                      | Azure resource                                            | What it does                                                                                                                                                    |
| ------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SPE-1, AlphaKlinik Berlin | ACI group `mvhd-spe-1`, `sku: Confidential`, westeurope   | init `spe-unlock` attests and gets the key; `neo4j` (Bolt with TLS, CA pinned); sidecar `spe-ingest` loads the extract and serves the gateway on 8443 (ADR-100) |
| SPE-2, Limburg MC         | ACI group `mvhd-spe-2`, same shape                        | same, the other half of the synthetic patients                                                                                                                  |
| Trustee (MedReg DE)       | ACA app `mvhd-trustee`, job `mvhd-trustee-admin`          | KBS with the built-in attestation service, v0.22.0; verifies SEV-SNP evidence, compares reference values and HOST_DATA, releases `default/spe-<n>/extract-key`  |
| Trustee state             | shares `trustee-keys`, `trustee-data`                     | admin key, token key, resource policy, reference values, extract keys, the workspaces' Bolt TLS keys (ADR-105); never the hub's Key Vault                       |
| Sealed extracts           | share `spe-extracts`, baked into `mvhd-spe-loader-spe<n>` | ciphertext only; the extract's digest is part of the policy hash                                                                                                |
| Federation and audit      | ACA app `mvhd-neo4j-proxy`                                | asks the workspaces the SPE questions, appends their `spe.*` events to the hub's audit chain `spe`                                                              |

The chain of trust, in one line: the AMD-signed SEV-SNP report carries the
launch measurement of Microsoft's utility VM and, as HOST_DATA, the SHA-256 of
the group's ccePolicy; Trustee checks the signature back to AMD (VCEK from AMD
KDS), the measurement against a pinned reference value and the TCB against a
pinned minimum (ADR-073), and HOST_DATA
against the permit's policy hash, and only then releases the key. No key, no
data.

**What the policy hash covers.** `az confcom acipolicygen` measures image
digests and environment values, so changing any of them changes HOST_DATA.
The loader's user and group (1000:7474) are the image's `USER`: ACI refuses
a `securityContext` other than `privileged` (`SecurityContextNotSupported`,
2026-11-29), and the image digest covers them. It does not measure the contents of
the secret volume or the exposed ports
([ADR-105](../../ADRs/ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md)
Context). [`scripts/check-confcom-measurement.sh`](../../../scripts/check-confcom-measurement.sh)
pins this. It copies the template with public images, makes one change per
row, runs the confcom version phase 21 pins and fails when a row measures
otherwise. One row is the Neo4j bind address `127.0.0.1`: the template does
not set it yet (ADR-100 step 3), so the copy adds it. It needs Docker, and no
Azure login. CI runs it in `test.yml` (SPE Policy Measurement) when the
template, the check or phase 21 changes. Before raising `CONFCOM_VERSION` in
phase 21, run it with the new version:

```bash
CONFCOM_VERSION=<new> ./scripts/check-confcom-measurement.sh
```

## Prerequisites

- **PIM first, then `az login`.** Activate `rol-ssg-prd-project_owner`
  (identities, role assignments, shares) and log in afterwards; a token from
  before the activation lacks the role although the activation reports success
  (`AuthorizationFailed` on share `trustee-data`). The session lasts one hour:
  split the work at the hour.
- `az extension add --name confcom` (2.4.1 was used), Docker (for `--policy`:
  the images are pulled and measured; `acipolicygen` refuses macOS, so on a Mac
  the script runs it in a linux/amd64 container), `jq`, a clone at the commit
  you want to deploy.
- The stack is up (`scripts/azure/offhours.sh start` off hours): `--extracts`
  reads the hub's Neo4j. Working past 20:13 Berlin: hold the stack with the tag on
  `mvhd-ui`. Set it with `az tag update`, as the off-hours runbook has it;
  `az resource update` fails on the app's secrets ("value or keyVaultUrl and
  identity should be provided"):

  ```bash
  az tag update --operation Merge --tags live-demo-hold-until=2026-11-01T22:00Z \
    --resource-id "$(az containerapp show -n mvhd-ui -g rg-mvhd-dev --query id -o tsv)"
  ```

- Local state, outside the repository: `~/.mvhd/spe-state/` (image digests,
  policy hashes, FQDNs, your reference values file) and `~/.mvhd/spe-ca/` (the
  Bolt CA, mode 700). Nothing secret is printed by the script.

## Phase 21, in order

All steps are `scripts/azure/21-aci-confidential-spe.sh <phase>`; each is
idempotent and can run again.

| #   | Command                                                          | What it does                                                                                                                                                                                                            |
| --- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `--trustee`                                                      | identity, shares, images (the KBS imported by digest; kbs-client with the plain-report patch, tag `v0.22.0-<commit>`), `mvhd-trustee`, its admin job, the attestation policy. Deny-all until a permit is bound.         |
| 2   | `--extracts` (`--rekey` on a re-run)                             | exports each SPE's patients of its permit (ADR-121, ADR-125; 421 eligible on 2026-12-29: 221 to SPE-1, 200 to SPE-2), seals it, puts the key into Trustee, bakes the ciphertext into `mvhd-spe-loader-spe<n>`.          |
| 3   | `--tls-keys` (`--rekey-tls` for new keys)                        | the admin job makes each workspace's Bolt key and puts it into Trustee as `default/spe-<n>/tls-key`; only a signing request leaves it (share `spe-extracts`). The CA here signs it into `tls-<n>/public.crt` (ADR-105). |
| 3a  | `--coordinator-cert <request.csr>`                               | the CA here signs the coordinator's client certificate for the gateways into `coordinator/client.crt` (CN `mvhd federation coordinator`, clientAuth only). No Azure call; the key stays where the request was made.     |
| 4   | `--policy`                                                       | Neo4j passwords (written to Key Vault without a trailing newline), `az confcom acipolicygen` per group; prints each policy hash, records it on the permit, binds it in Trustee.                                         |
| 5   | `--workspaces`                                                   | deploys `mvhd-spe-1` and `mvhd-spe-2`. The first attestation is refused, by design (next section).                                                                                                                      |
| 6   | `--check`                                                        | prints each group's state, the `spe-unlock` lines (`attested`, `refused`, `pinnable claims`, `platform`, `HOST_DATA`) and the last `spe-ingest` lines.                                                                  |
| 7   | pin reference values, then `--trustee --reference-values <file>` | see the next section.                                                                                                                                                                                                   |
| 8   | `--workspaces` again                                             | **not** `az container restart`: a restart does not re-run `spe-unlock` (see gotchas).                                                                                                                                   |
| 9   | `--check`                                                        | both groups `attested: Attested: confidential workload, ear.status affirming` and `unlocked; the sidecar loads it`.                                                                                                     |
| 10  | `--wire-proxy`                                                   | points `mvhd-neo4j-proxy` at both groups (Bolt with TLS, CA pinned); records what it replaces (undo: `--unwire-proxy`).                                                                                                 |
| 11  | `scripts/azure/18-offhours-jobs.sh`                              | lets the off-hours identity stop and start the groups; see "Stopping, starting, costs" for the role it actually got.                                                                                                    |

The policy hashes on permit `hdab-medreg-spe-2026-001` after the 2026-12-29 run:
SPE-1 `sha256:0a659a4e…4bc57d`, SPE-2 `sha256:31efe076…c9202d`. A new image,
extract or template changes them: run `--tls-keys --policy --workspaces`
after `--extracts`, and the permit records the new hash. `--tls-keys` keeps
keys Trustee already holds.

**When the CPU or memory of a container changes** (`InvalidContainerGroupUpdate`
on `--workspaces`): ACI cannot change it on an existing group, so the group has
to be deleted first. No data is lost: the store is in memory and is loaded from
the sealed extract at every start. The role assignments made on the group are
deleted with it: `id-mvhd-offhours` stops it at night, the identity of
`mvhd-ui` starts it when it is needed (ADR-072). `18-offhours-jobs.sh` grants
both again. Do all of it right after a fresh `az login`: conditional access ends
the session after about four hours, and a deleted group cannot be made again
without one.

```bash
az container delete -n mvhd-spe-1 -g rg-mvhd-dev --yes
az container delete -n mvhd-spe-2 -g rg-mvhd-dev --yes
scripts/azure/21-aci-confidential-spe.sh --workspaces
scripts/azure/18-offhours-jobs.sh                      # the roles on the new groups
scripts/azure/21-aci-confidential-spe.sh --check
```

**Rollout of ADR-105 (once).** The private key left the secret volume:
[ADR-105](../../ADRs/ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md).
The images and the mounts change, so every permit's policy hash changes
once. In this order: a new loader image (`--trustee` builds it; `--extracts`
reuses the one `state.env` names), `--extracts --rekey`, `--tls-keys`,
`--policy`, `--workspaces`, then `--check` with one forced refusal: `--force-refusal 2` binds SPE-2's permit
to a hash no workload has and restarts the group; within a sync the proxy's
chain `spe` has `spe.unattested` for SPE-2 (`certificate_not_trusted`).
`--end-refusal 2` binds the recorded hashes again and restarts it, and the
chain gets `spe.attested`. Once the new groups run, delete the old
laptop-made key in `~/.mvhd/spe-state/tls-<n>/` (`--check` names it).

**Rollout of ADR-100 step 4 (the gateway, once).** `spe-ingest` serves
`POST /federated/run` on port 8443 with mutual TLS on the key Trustee
released ([ADR-100](../../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md)
decision 2, `services/spe-loader/src/gateway.ts`). Its command, its
environment (the SPE CA as `SPE_GATEWAY_CLIENT_CA`, the coordinator's name,
k = 5), its mounts and the group's ports change, so every permit's policy
hash changes once more. A merge alone changes nothing on Azure: the groups
run the loader image their template pins by digest, and the proxy keeps
asking the workspaces over Bolt while no gateway URL is set on it. In this
order:

1. `--trustee`: a loader image with the gateway.
2. `--extracts --rekey`: the per-SPE images built from it.
3. `--tls-keys`: keeps the keys and certificates; the CA must exist.
4. The coordinator's key and request, made where the key will live (the
   proxy's Key Vault, in the next step), never on this laptop for longer
   than it takes:
   `openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj "/CN=mvhd federation coordinator" -keyout <key> -out coordinator.csr`;
   then `--coordinator-cert coordinator.csr`.
5. `--policy`: binds the new hashes in Trustee.
6. `--workspaces`.
7. `--check`: `spe-ingest` logs `gateway: POST /federated/run on port 8443,
mutual TLS`. Without a client certificate the gateway refuses the
   handshake: `curl -sk https://<fqdn>:8443/federated/run` fails, which is
   the expected answer.
8. The Key Vault step, which ADR-100 step 4 leaves to the next change: the
   client key and certificate reach `mvhd-neo4j-proxy` as `keyvaultref`
   secrets (`NEO4J_SPE_CLIENT_KEY`, `NEO4J_SPE_CLIENT_CERT`), with
   `NEO4J_SPE1_GATEWAY_URL` and `NEO4J_SPE2_GATEWAY_URL` =
   `https://<fqdn>:8443` and `SPE_DIRECT_BOLT=false`. From then on the
   workspaces answer federated queries only through their gateways, and the
   chain `spe` gets one `spe.federated_query` per workspace and query, with
   the query's `federationQueryId`.

Bolt stays on 7687 after this rollout: the proxy's minute sync, its
opt-out writes, the transfer imports and the push inbox, `/spe/status` and
the pinned handshake of ADR-105 read or write the workspaces over Bolt, and
the gateway answers queries only.

**Rollout of ADR-106 (Bolt requires the coordinator's client certificate).**
[ADR-106](../../ADRs/ADR-106-bolt-requires-the-coordinators-client-certificate.md). The groups of the gateway rollout already ask
Bolt clients for a certificate: `spe-unlock` writes the SPE CA and this
boot's loader certificate into `bolt-tls/trusted`, the loader's key into
`loader-tls`, and the template's `boltClientAuth` is `OPTIONAL`. A client
without a certificate still gets in; one with an untrusted certificate does
not. `REQUIRE` must not go live before the proxy presents the coordinator's
certificate, or the federation and the chain's sync lose every workspace at
once. In this order:

1. The Key Vault step above (8): the proxy gets `NEO4J_SPE_CLIENT_KEY` and
   `NEO4J_SPE_CLIENT_CERT` and presents them on Bolt, the gateway and the
   pinned handshake.
2. `--check`: no new `spe.unattested`, and `/admin/attestation` shows both
   workspaces as before.
3. `--bolt-client-auth REQUIRE --policy --workspaces`. `--bolt-client-auth
REQUIRE` refuses while the proxy has no client key and certificate (it
   reads the names of its settings, never a value). The value is measured,
   so this is a new policy hash, recorded on the permit.
4. `--check`.

Back to `OPTIONAL`: `--bolt-client-auth OPTIONAL --policy --workspaces`.

### The prebuilt store (ADR-110)

Since [ADR-110](../../ADRs/ADR-110-a-workspace-starts-on-a-sealed-prebuilt-store.md)
`--extracts` also seals each extract as a Neo4j store, in the image
`mvhd-spe-store-builder` (the workspaces' Neo4j image with the loader in it,
built by `--trustee`), and bakes it into the per-SPE image as
`/extracts/spe.store.enc`. `spe-unlock` lays it into Neo4j's data volume and
`spe-ingest` then reports within seconds instead of loading for a minute or
two.

Rolling it out changes both images and `spe-unlock`'s command, so every
permit's policy hash changes once. In this order, with the workspaces free
to be down for the length of it:

```bash
scripts/azure/21-aci-confidential-spe.sh --trustee
scripts/azure/21-aci-confidential-spe.sh --extracts --rekey
scripts/azure/21-aci-confidential-spe.sh --tls-keys
scripts/azure/21-aci-confidential-spe.sh --policy
scripts/azure/21-aci-confidential-spe.sh --workspaces
scripts/azure/21-aci-confidential-spe.sh --check
```

What `--check` shows when it worked, and when it did not:

| Line                                                                       | Meaning                                                                                                   |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `spe-unlock`: `prebuilt store laid into /neo4j-data: N files`              | the store was opened with the released key and is in place                                                |
| `spe-ingest`: `ready from the prebuilt store: N patients`                  | Neo4j holds what the store's header says; nothing was loaded                                              |
| `spe-unlock`: `no prebuilt store: <reason>; the extract is loaded instead` | another extract, another Neo4j image (`NEO4J_VERSION` changed without `--extracts --rekey`), or no store  |
| `spe-ingest`: `the prebuilt store does not hold what its header says`      | Neo4j started without it or with something else; the extract was loaded, the start took as long as before |

A workspace that loads the extract is as correct as one that starts on the
store; only slower. `SPE_PREBUILT_STORE=0` on `--extracts` makes images
without a store. Every `spe-loader` line now starts with the time, so a start
can be timed from `az container logs` alone.

## First attestation and pinning the reference values

There is no unlock on first use. With no launch measurement pinned, Trustee's
token says `ear.status contraindicated` and the resource policy refuses the key:

```
[spe-loader] attested: Attested: confidential workload, ear.status contraindicated
[spe-loader] pinnable claims: {"measurement":"dc3f5a93…b9866","reported_tcb_bootloader":10,…}
[spe-loader] refused: Trustee refused default/spe-1/extract-key (ear.status contraindicated): …
```

1. **Collect** the `pinnable claims` line of both groups from `--check`.
2. **Check the launch measurement against Microsoft's endorsement** before
   pinning it. The UVM puts `reference-info-base64` into
   `$UVM_SECURITY_CONTEXT_DIR` of every confidential group. The workspaces'
   ccePolicy allows no exec, so it was read from a throwaway confidential group
   with an allow-all policy (deployed, read, deleted, as in ADR-069's probe).
   Decoded it is a COSE_Sign1. On 2026-11-01:

   - issuer `did:x509:…::eku:1.3.6.1.4.1.311.76.59.1.2`, feed
     `ContainerPlat-AMD-UVM`, chain to Microsoft Supply Chain RSA Root CA 2022,
     signed 2026-03-26;
   - payload `x-ms-sevsnpvm-launchmeasurement` = `dc3f5a93…b9866` (guest SVN
     104), the measurement both groups reported.

   A quick read of the measurement without a COSE library (the payload's
   fields are plain text in the decoded bytes; the pipeline was tested on a
   synthetic file, not re-run on the live one):

   ```bash
   base64 -d < reference-info-base64 |
     grep -a -o -E 'x-ms-sevsnpvm-launchmeasurement[^0-9a-f]*[0-9a-f]{96}'
   ```

   **Honest limit:** the issuer and content were read; the COSE signature was
   not verified cryptographically. Until it is, the pinned measurement rests on
   the issuer string, not on a checked signature.

3. **Write the file** outside the repository, e.g.
   `~/.mvhd/spe-state/reference-values-aci.json`, shaped like
   [`trustee/reference-values-aci.example.json`](../../../trustee/reference-values-aci.example.json):
   11 values. Lists mean "one of", scalars an exact value. The loader refuses a
   file that still contains `REPLACE`, and a `_min` that is not one
   non-negative integer.
4. **The TCB is a minimum per component, not a list of hosts**
   ([ADR-073](../../ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md),
   #833). `snp_bootloader_min`, `snp_microcode_min`, `snp_snp_svn_min` and
   `snp_tee_svn_min` are integers; a reported value at or above its minimum
   passes, so a host with newer AMD firmware is accepted without a change
   here. Start with the lowest value seen across the hosts: on 2026-11-02 the
   two groups reported bootloader 10 and 12, microcode 84 and 88, snp 23 and
   28, tee 0, so 10, 84, 23, 0. Raise a minimum when AMD revokes the firmware
   below it; never lower it to admit an older host. The attestation policy
   that reads them,
   [`trustee/policies/attestation-ear-cpu.rego`](../../../trustee/policies/attestation-ear-cpu.rego),
   replaces Trustee's `default_cpu` on every `--trustee` run; without a
   `_min` a component falls back to the lists of #801 and #805
   (`snp_bootloader` and so on), which RVPS still holds.
5. `21-aci-confidential-spe.sh --trustee --reference-values ~/.mvhd/spe-state/reference-values-aci.json`.
   The admin job's log and the script then say:

   ```
   [spe-loader] attestation policy default_cpu set from /app/trustee/policies/attestation-ear-cpu.rego
   [spe-loader] 11 reference values set (TCB minimums: snp_bootloader_min=10, snp_microcode_min=84, snp_snp_svn_min=23, snp_tee_svn_min=0)
   attestation policy: TCB minimums (attestation-ear-cpu.rego, as committed)
   ```

   Then `--workspaces`, or `az container stop` and `az container start` for
   both groups (not restart), then `--check`.

**Moving a running hub from lists to minimums (once, #833).** Add the four
`_min` keys to your file; the four lists may stay, a minimum wins over its
list. From a clone at the commit that carries ADR-073, run step 5: `--trustee`
builds a new `spe-loader` image (its tag follows `trustee/` and
`services/spe-loader`), sets the attestation policy and the reference values.
The old lists stay in RVPS, unused while a minimum is set. Nothing changes for
a running group until it starts again.

When Microsoft updates the UVM, the measurement changes and Trustee refuses
until the new one is checked and pinned: fails safe, and needs this section
again.

## Checking

**The unlock log** (`--check`, or
`az container logs -n mvhd-spe-<n> -g rg-mvhd-dev --container-name spe-unlock`):

```
[spe-loader] platform: SNP device /dev/sev-guest, UVM security context present
[spe-loader] attested: Attested: confidential workload, ear.status affirming
[spe-loader] unlocked; the sidecar loads it
```

`spe-ingest` then prints `loaded; staying up so the pod keeps running`.

**The proxy log** (`az containerapp logs show -n mvhd-neo4j-proxy -g rg-mvhd-dev`):
`connected to Neo4j SPE-1` and `connected to Neo4j SPE-2`, with `tls: true`,
and no `Neo.ClientError.Security.Unauthorized`.

**The page** https://ehds.mabu.red/admin/attestation (EDC_ADMIN), per SPE.
At the top, the traffic light and five checks:

| What                  | Expected on Azure                                                     |
| --------------------- | --------------------------------------------------------------------- |
| Traffic light         | Green: proven by hardware                                             |
| Confidential hardware | green, "Runs on confidential hardware"                                |
| The permit's software | green, "Runs exactly the software the permit allows"                  |
| Key                   | green, "Key released only after the check"                            |
| Where the key is kept | amber until the access body runs Trustee in a subscription of its own |
| Audit chain           | green, "Every step recorded on the audit chain"                       |

![SPE-1 on Azure after a start on 24 November 2026: green, proven by AMD SEV-SNP](../../images/screenshots/spe-attestation-azure-sev-snp.png)

An amber light on Azure means the evidence came from the sample attester or
was not compared with the permit; red means a refusal, a failed proof or a
HOST_DATA that differs from the policy hash. Under "Technical evidence, for
auditors":

| Field                          | Expected on Azure                                    |
| ------------------------------ | ---------------------------------------------------- |
| Verdict                        | Verified, key released                               |
| Label, Hardware                | Attested: confidential workload                      |
| Scope                          | Workload level; Host data = the permit's policy hash |
| Verifier, Trustee operator     | snp, MedReg DE                                       |
| Measurement                    | `dc3f5a93…b9866` (until Microsoft updates the UVM)   |
| Reported TCB                   | each component at or above its pinned minimum        |
| Key released, Workspace loaded | times of this start                                  |
| Environment chip               | Azure                                                |

**The audit tab** `/admin/audit`, tab "Secure processing": per SPE
`spe.attestation`, `spe.key_release`, `spe.workspace_loaded` with
`demo: false`; a replaced load adds `spe.workspace_destroyed`. A workspace
that does not complete the TLS handshake pinned to the SPE CA (refused,
stopped, unreachable) adds `spe.unattested` with the class of failure, once
per change, and `spe.attested` when it presents its certificate again
(ADR-105). The proxy syncs every 60 s, so allow a minute.

**Cold start, measured 2026-11-02:** about 1 minute from `az container start`
to attested and key released; 3 to 4 minutes until both workspaces answer
queries. Until then the proxy leaves a workspace out of federated answers and
keeps retrying. They start on demand since
[ADR-072](../../ADRs/ADR-072-spe-workspaces-start-on-demand.md) (see "On
demand, not every morning" below).

## Stopping, starting, costs

```bash
az container stop  -n mvhd-spe-1 -g rg-mvhd-dev
az container stop  -n mvhd-spe-2 -g rg-mvhd-dev
az container start -n mvhd-spe-1 -g rg-mvhd-dev   # fresh start: re-attests, reloads
az container start -n mvhd-spe-2 -g rg-mvhd-dev
az container show  -n mvhd-spe-1 -g rg-mvhd-dev --query instanceView.state -o tsv
```

- A stopped group bills nothing and keeps no row-level data (the store is in
  memory). A start runs `spe-unlock` again, so it re-attests and reloads from
  the sealed extract; this is what you want after pinning, too.
- **Costs:** each group requests 2 vCPU and 8 GB (Neo4j 1.5/4, `spe-ingest`
  0.5/4 since 2026-12-25); at EUR 0.051 per vCPU-hour and EUR 0.0056 per GB-hour
  (westeurope, read 2026-10-31, `ui/src/lib/azure-pricing.ts`) that is about
  EUR 0.15 an hour per group, EUR 0.29 for both, about EUR 42 a month if they ran all office
  hours; since ADR-072 they run only while someone uses them. The
  2026-11-01 overnight run (about 9 hours, both groups) cost roughly EUR 2.40.
  `mvhd-trustee` is a small ACA app and stops with the others.
- **On demand, not every morning**
  ([ADR-072](../../ADRs/ADR-072-spe-workspaces-start-on-demand.md)): the
  groups are stopped by default. A federated query by `EDC_ADMIN`,
  `HDAB_AUTHORITY` or `DATA_USER`, or Start on `/admin/components`, starts
  them; the query answers 503 with `Retry-After` until they are up (about 3 to
  4 minutes). The ACA job `mvhd-spe-idle-stop` runs `offhours.sh idle-stop`
  every 15 minutes and stops a group nobody has queried for
  `SPE_IDLE_STOP_MINUTES` (30).
- **Off hours:** `offhours.sh` stops both groups first in the evening. The
  morning run starts `mvhd-trustee` but not the groups, unless the jobs were
  set up with `SPE_START_WITH_STACK=true` (the old morning start). The custom role
  `mvhd-aci-power` that `18-offhours-jobs.sh` tries to create cannot be: the
  PIM role has `Microsoft.Authorization/roleDefinitions/write` in its
  notActions. Instead the maintainer gave `id-mvhd-offhours` the built-in
  "Azure Container Instances Contributor Role" on the two groups only. The
  script still warns that it could not create the custom role; that warning is
  expected.

## Troubleshooting by symptom

| Symptom and log line                                                                                                                                                                               | Cause                                                                                                                                                                                                                                    | Fix                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trustee logs `POST /kbs/v0/auth` 200 every second and no `/kbs/v0/attest`; `spe-unlock`: `RCAR handshake failed … get composite evidence failed … GetEvidence("Failed to get attestation report")` | The attester never produced a report. Trustee v0.22.0's snp-attester asks for the _extended_ report, which ACI does not serve                                                                                                            | The patched kbs-client ([#798](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/798)), `--trustee` to rebuild                                                                     |
| `GetEvidence("Failed to get attestation report (extended: FirmwareError(UnknownSevError(0)))")` although a plain-report fallback exists                                                            | A failed extended request makes the guest driver drop its VMPCK, so every later request fails, the plain one included (`ENOTTY`; probed on kernel 6.1.10). A fallback after the failure can never work                                   | Ask for the plain report only ([`snp-attester-plain-report.patch`](../../../services/spe-loader/patches/snp-attester-plain-report.patch)); Trustee fetches the VCEK from AMD KDS             |
| `attested: … ear.status contraindicated`, then `refused: Trustee refused default/spe-<n>/extract-key`                                                                                              | First run: nothing pinned yet; or a measurement not in the pinned list (a new UVM); or a TCB component below its minimum                                                                                                                 | Compare the `pinnable claims` with your file; check a new measurement against the endorsement and add it; `--trustee --reference-values <file>`, then `--workspaces`                         |
| A group that worked is refused after a stop and start                                                                                                                                              | It landed on a host with older firmware than a minimum, or Trustee still runs its built-in `default_cpu` (lists only): `--check` prints `attestation policy (default_cpu): Trustee's built-in default`                                   | Below a minimum: refused by design, start it again to land elsewhere. Built-in default: `--trustee` sets the policy                                                                          |
| After pinning and `az container restart`, nothing changes; Trustee sees no request                                                                                                                 | A restart does not re-run the init container `spe-unlock`                                                                                                                                                                                | `--workspaces` (redeploy) or `az container stop` + `az container start`                                                                                                                      |
| `attested: … ear.status affirming`, then `refused: Trustee refused default/spe-<n>/extract-key (ear.status affirming)`                                                                             | The evidence verified, but the resource policy denied: HOST_DATA is not the policy hash bound for that SPE (template, image or extract changed since `--policy`), or no permit is bound (deny-all)                                       | `--policy --workspaces`, so the new hash is recorded on the permit and bound                                                                                                                 |
| Proxy: `Neo.ClientError.Security.Unauthorized` for SPE-1/SPE-2; `/admin/attestation` shows no evidence                                                                                             | The Key Vault passwords carried a trailing newline: the shell drops it when the group gets the password, a Key Vault reference keeps it                                                                                                  | Fixed in the proxy ([#809](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/809)) and in `--policy`; rewriting the secrets without the newline also works (the maintainer's call) |
| `AuthorizationFailed` on share `trustee-data` during `--trustee`                                                                                                                                   | `az login` before the PIM activation                                                                                                                                                                                                     | `az login` again                                                                                                                                                                             |
| `spe-ingest` says `staying up` but its restart count climbs (exit 0)                                                                                                                               | Before #833: a promise that never resolves does not keep Node alive, so the sidecar ended with 0 after the load and restartPolicy Always restarted it (#833)                                                                             | Fixed in #833: a referenced timer keeps it up until SIGTERM. Takes effect once the loader image is rebuilt and the groups redeployed (`--extracts`, then `--workspaces`)                     |
| Proxy logs `SPE workspace presents no attested certificate`; the chain has `spe.unattested`, `certificate_not_trusted`                                                                             | The workspace got no TLS key from Trustee (`spe-unlock`: `Bolt TLS: no key from Trustee`), or its certificate is not for the key in Trustee (`--tls-keys --rekey-tls` without `--policy --workspaces` after), or it is not our workspace | Read `spe-unlock`; for a refusal see the rows above; after new keys run `--policy --workspaces`. `connection_refused` or `timeout` is a stopped or starting group                            |
| `spe-unlock` exits after 40 attempts and the group still reports `Succeeded`                                                                                                                       | Fail closed by design: no key, so a throwaway TLS key and no data; the workspace records the refusal and the proxy records `spe.unattested` (ADR-105)                                                                                    | Read the attempt errors (each attempt now prints the attester's own error) and fix the cause above                                                                                           |
| A federated query answers SPE-<n> with `_error: "SPE query failed"`; the proxy logs `gateway answered 503`                                                                                         | The workspace could not write its `SpeEvent` for the query, so its gateway answered nothing (ADR-100, fail closed); `spe-ingest` logs `not recorded, not answered`                                                                       | Check Neo4j in that group (`az container logs --container-name neo4j`); the next query is recorded again once it answers                                                                     |
| The proxy logs `gateway answered 403`                                                                                                                                                              | `refused` in the answer names the rule the coordinator should have applied first; `only the coordinator's certificate is accepted` means the proxy presented another certificate than the one `--coordinator-cert` signed                | The first: a bug in the coordinator, report it. The second: the proxy's `NEO4J_SPE_CLIENT_*` settings                                                                                        |
| The proxy logs `has no gateway configured and SPE_DIRECT_BOLT is off`                                                                                                                              | A workspace without `NEO4J_SPE<n>_GATEWAY_URL` while the direct path is off                                                                                                                                                              | Set the URL (`https://<fqdn>:8443`), or `SPE_DIRECT_BOLT=true` until it is                                                                                                                   |
| After `--bolt-client-auth REQUIRE`, the proxy logs `SPE-<n> not answering yet` and the chain gets no new events                                                                                    | The proxy presents no client certificate, or one the SPE CA did not sign; Neo4j's `debug.log` says `Empty client certificate chain` or `PKIX path building failed`                                                                       | Give the proxy the coordinator's certificate (the Key Vault step), or `--bolt-client-auth OPTIONAL --policy --workspaces`                                                                    |
| `spe-ingest` loops on `workspace did not answer` with `client_auth` REQUIRE                                                                                                                        | It has no loader certificate: `spe-unlock` ran without `--loader-tls` or `SPE_BOLT_CLIENT_CA`                                                                                                                                            | The template sets both; redeploy with `--workspaces`                                                                                                                                         |

## Related

[live-demo-off-hours](live-demo-off-hours.md) ·
[query-audit-chain](query-audit-chain.md) ·
[azure-deploy](azure-deploy.md) ·
[docs/gotchas.md](../../gotchas.md) (2026-11-01, 2026-11-02)
