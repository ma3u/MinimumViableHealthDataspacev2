# The secure processing environment (SPE) and its confidential containers

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-29 · [All documents](../README.md) · Previous: [Graph or relational](../graph-vs-relational-rag.md) · Next: [SPE tools and standards](spe-tools-and-standards.md)

<details>
<summary>Contents</summary>

- [1. The idea in one paragraph](#1-the-idea-in-one-paragraph)
- [2. The framework: CNCF Confidential Containers (CoCo)](#2-the-framework-cncf-confidential-containers-coco)
- [3. Terms](#3-terms)
- [4. Where it runs, and what each place proves](#4-where-it-runs-and-what-each-place-proves)
- [5. The parts on Azure](#5-the-parts-on-azure)
- [6. The chain of trust](#6-the-chain-of-trust)
- [7. Inside a workspace](#7-inside-a-workspace)
- [8. What a federated query goes through](#8-what-a-federated-query-goes-through)
- [9. Running it on a laptop](#9-running-it-on-a-laptop)
- [10. Deploying it on Azure](#10-deploying-it-on-azure)
- [11. Zero trust instead of a copy per permit](#11-zero-trust-instead-of-a-copy-per-permit)
- [12. What is not done yet](#12-what-is-not-done-yet)
- [13. The decisions, in order](#13-the-decisions-in-order)

</details>

<!-- docs-index:end -->

A data user never receives the patients' rows. They ask a question, the
question runs inside a **secure processing environment** (SPE) next to the
data, and only aggregates that pass the output checks come back (Regulation
(EU) 2025/327, [Art. 73](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_73)). This page explains how the hub builds that
environment from confidential containers, so that the claim "the operator
cannot read the data either" rests on hardware rather than on trust. It
covers what runs where, how a workspace gets its key, what a query goes
through, how to run it on a laptop and what is not done yet.

The decisions are [ADR-037](../ADRs/ADR-037-secure-processing-environment-confidential-computing.md)
(the pattern), [ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md)
(the design), [ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)
(the Azure deployment) and [ADR-072](../ADRs/ADR-072-spe-workspaces-start-on-demand.md)
(start on demand). The operator's step-by-step is the runbook
[SPE attestation on Azure](../knowledge/runbooks/spe-attestation-azure.md).

> **Our position on the draft implementing act.** The Commission's draft
> (Ares(2026)10903532) builds an SPE as a copy per data permit: a new
> instance, a staging area, an upload by the access body, and a deletion to
> prove, for every permit. That makes SPEs expensive to run, and it leaves
> out what data spaces already have: organisational and workload identities,
> eIDAS 2.0 and machine-readable permits. The hub builds zero trust instead, with
> one attested workspace per data holder, and each permit as a governed view,
> a key and a log scope inside it ([ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md), accepted). Section 11 lists the
> clear points we build first. Our feedback to the Commission is in
> [#1225](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1225).

## 1. The idea in one paragraph

Each of the two data holders has a **workspace**: SPE-1 for AlphaKlinik
Berlin, SPE-2 for Limburg Medical Centre. A workspace is a confidential
container group: its memory is encrypted by the CPU ([AMD SEV-SNP](https://docs.kernel.org/arch/x86/amd-memory-encryption.html#secure-nested-paging-snp)), and the
CPU signs a report of exactly what was started in it. The workspace's data
arrives sealed, and the key is held by a **Trustee** that the health data
access body (MedReg DE) runs. Trustee releases the key only when the signed
report proves that the workspace runs the code the data permit was issued
for. **No key, no data**: a changed image, command or environment variable
gives a different policy hash, and the key stays where it is.

## 2. The framework: CNCF Confidential Containers (CoCo)

The SPE is built on [Confidential Containers](https://confidentialcontainers.org/) (CoCo), a
[CNCF incubating project](https://www.cncf.io/blog/2026/07/22/confidential-containers-becomes-a-cncf-incubating-project/) since July 2026 that runs containers inside
hardware TEEs and releases secrets only to workloads that prove what they
are ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md), decision 1). CoCo has three parts; the hub uses two
of them today:

| CoCo part                                                                           | What it is                                                                                                                                                                                                                                                                                                                                                                                                            | Used here                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **[Trustee](https://github.com/confidential-containers/trustee)**                   | The key broker service ([KBS](https://github.com/confidential-containers/trustee/tree/v0.22.0/kbs)), the attestation service ([AS](https://github.com/confidential-containers/trustee/tree/v0.22.0/attestation-service)) and the reference value provider service ([RVPS](https://github.com/confidential-containers/trustee/tree/v0.22.0/rvps)): it verifies a TEE's evidence and releases secrets against a policy. | Yes, [v0.22.0](https://github.com/confidential-containers/trustee/releases/tag/v0.22.0), run by the access body: ACA app `mvhd-trustee` on Azure, service `trustee` in [`docker-compose.trustee.yml`](../../docker-compose.trustee.yml#L61) locally.                                                                                                                                                                         |
| **[Guest components](https://github.com/confidential-containers/guest-components)** | What runs inside the TEE to collect the evidence and talk to Trustee: the [attesters](https://github.com/confidential-containers/guest-components/tree/v0.22.0/attestation-agent/attester) and [`kbs-client`](https://github.com/confidential-containers/trustee/tree/v0.22.0/tools/kbs-client).                                                                                                                      | Yes: the init container `spe-unlock` uses `kbs-client` with the SEV-SNP attester, patched to ask ACI for the plain report ([`kbs-client.aci.Dockerfile`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/services/spe-loader/kbs-client.aci.Dockerfile)).                                                                                                                                                   |
| **[Kata Containers](https://katacontainers.io/) runtime**                           | Starts each pod in its own confidential micro-VM, through a Kubernetes [`RuntimeClass`](https://kubernetes.io/docs/concepts/containers/runtime-class/) or as [peer pods](https://github.com/confidential-containers/cloud-api-adaptor) on a cloud.                                                                                                                                                                    | Not on Azure: the tenant policy refused AKS, and the peer pods' Azure tests are switched off. ACI's confidential container groups provide the SEV-SNP utility VM instead ([ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)). On a Mac it is an optional local runtime check ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision), M2). |

So on Azure the isolation comes from ACI, and the trust decision (which
workload gets a key) from CoCo's Trustee. Moving to Kata on Kubernetes later
changes the runtime and the policy generator ([`genpolicy`](https://github.com/kata-containers/kata-containers/tree/main/src/tools/genpolicy) instead of
[`az confcom`](https://learn.microsoft.com/en-us/cli/azure/confcom)), not Trustee, the permit or its policy hash.

## 3. Terms

| Term                                                                                                                                                               | What it is                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Confidential computing**                                                                                                                                         | Running code in a trusted execution environment (TEE) whose memory the host, the hypervisor and the cloud operator cannot read.                                                                                                                                                         |
| **[AMD SEV-SNP](https://docs.kernel.org/arch/x86/amd-memory-encryption.html#secure-nested-paging-snp)**                                                            | The TEE the workspaces use (EPYC 9V74, Genoa). It encrypts the VM's memory and produces an attestation report signed by a key that chains back to AMD. Intel TDX is not used.                                                                                                           |
| **Confidential container**                                                                                                                                         | A container group that runs inside its own SEV-SNP utility VM. On Azure: an [Azure Container Instances](https://learn.microsoft.com/en-us/azure/container-instances/container-instances-confidential-overview) (ACI) group with `sku: Confidential`.                                    |
| **[ccePolicy](https://learn.microsoft.com/en-us/azure/container-instances/container-instances-confidential-overview#confidential-computing-enforcement-policies)** | The confidential computing enforcement policy of an ACI group: the images by digest, the commands, the environment and the mounts that may run. Generated with [`az confcom acipolicygen`](https://learn.microsoft.com/en-us/cli/azure/confcom#az-confcom-acipolicygen).                |
| **HOST_DATA**                                                                                                                                                      | A field of the SEV-SNP report set at launch. ACI puts the [SHA-256](https://csrc.nist.gov/pubs/fips/180-4/upd1/final) of the ccePolicy there, so the hardware vouches for which policy the group started with.                                                                          |
| **Policy hash**                                                                                                                                                    | That SHA-256, recorded on the permit (`HDABApproval.policyHash`) and in Trustee's resource policy. It binds a permit to one exact workload.                                                                                                                                             |
| **Trustee**                                                                                                                                                        | The [CNCF Confidential Containers](https://confidentialcontainers.org/) key broker: KBS (key broker service), AS (attestation service) and RVPS (reference values). Version [v0.22.0](https://github.com/confidential-containers/trustee/releases/tag/v0.22.0), run by the access body. |
| **Reference values**                                                                                                                                               | What Trustee compares the report against: the launch measurement of Microsoft's utility VM and the minimum TCB (firmware and microcode versions).                                                                                                                                       |
| **Sealed extract**                                                                                                                                                 | A workspace's half of the synthetic patients, format `mvhd-spe-extract/1`: JSON lines, gzipped, encrypted with [AES-256-GCM](https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf) under a new key per permit.                                                 |

## 4. Where it runs, and what each place proves

The design is the same everywhere; what differs is whether real hardware
signs the evidence. The UI says which, with one of three labels
([`ui/src/lib/spe.ts`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/ui/src/lib/spe.ts)),
and never claims more than the evidence shows ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision) decision 5).

| Where                        | What is real                                                                                                                                                                                         | Label                             |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| **Laptop, CI, static demo**  | Trustee, the permit's hash in its policy, key release, the sealed extract, Neo4j loading it, the audit trail. Evidence comes from Trustee's sample attester, because a laptop has no TEE.            | "Simulated attestation"           |
| **Azure, node level (A1)**   | SEV-SNP hardware with a measured boot, but not which container ran. Not deployed.                                                                                                                    | "Attested: SEV-SNP node"          |
| **Azure, per workload (A2)** | ACI confidential containers in westeurope: the per-workload policy is checked by hardware. Ran end to end on 2026-11-02 ([#774](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/774)). | "Attested: confidential workload" |

The seeded `SPESession` nodes in the Trust Center graph
([`neo4j/seed-trust-center.cypher`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/neo4j/seed-trust-center.cypher))
carry `simulated: true`; they illustrate the model and are not evidence.

## 5. The parts on Azure

| Part                      | Azure resource                                                  | What it does                                                                                                                       |
| ------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| SPE-1, AlphaKlinik Berlin | ACI group `mvhd-spe-1`, `sku: Confidential`, westeurope         | init container `spe-unlock` attests and gets the key; `neo4j` holds the data; sidecar `spe-ingest` loads it                        |
| SPE-2, Limburg MC         | ACI group `mvhd-spe-2`, same shape                              | the same, with the other half of the synthetic patients                                                                            |
| Trustee (MedReg DE)       | ACA app `mvhd-trustee`, job `mvhd-trustee-admin`                | verifies the SEV-SNP evidence against AMD's chain, the reference values and HOST_DATA, then releases `default/spe-<n>/extract-key` |
| Trustee's state           | file shares `trustee-keys`, `trustee-data`                      | admin key, token key, policies, reference values, extract keys. Never the hub's Key Vault                                          |
| Sealed extracts           | share `spe-extracts`, baked into image `mvhd-spe-loader-spe<n>` | ciphertext only; the extract's digest is part of the policy hash                                                                   |
| Federation and audit      | ACA app `mvhd-neo4j-proxy`                                      | sends the federated questions to the workspaces, applies the output checks, appends their `spe.*` events to the audit chain        |

The group template is
[`scripts/azure/aci/spe-workspace.template.json`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/scripts/azure/aci/spe-workspace.template.json).
Everything else in the hub stays on Azure Container Apps (ACA), which has no
confidential workload profile in an EU region yet. [Azure Attestation](https://learn.microsoft.com/en-us/azure/attestation/overview) and [Key
Vault secure key release](https://learn.microsoft.com/en-us/azure/confidential-computing/concept-skr-attestation) were considered and are deliberately **not** in the
key path: the access body, not the cloud operator, decides who gets a key
([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision) decision 1, [ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md#alternatives-considered) "Alternatives considered").

## 6. The chain of trust

```mermaid
sequenceDiagram
    participant HDAB as Access body (MedReg DE)
    participant T as Trustee
    participant W as Workspace (ACI, SEV-SNP)
    participant CPU as AMD SEV-SNP
    HDAB->>T: permit's policy hash, reference values, extract key
    W->>CPU: launch with ccePolicy
    CPU-->>W: report signed by AMD, HOST_DATA = SHA-256(ccePolicy)
    W->>T: spe-unlock sends the report
    T->>T: AMD signature (VCEK), launch measurement, TCB minimum, HOST_DATA = policy hash
    alt every check holds
        T-->>W: extract key
        W->>W: decrypt into memory, load Neo4j, delete plaintext
    else any check fails
        T-->>W: refused (exit code 3)
        W->>W: Neo4j starts empty, the refusal is recorded
    end
```

1. **The permit fixes the workload.** [`21-aci-confidential-spe.sh --policy`](../../scripts/azure/21-aci-confidential-spe.sh)
   generates the ccePolicy from the template. Its SHA-256 is written to the
   permit (`HDABApproval`) and into Trustee's resource policy
   ([`trustee/policies/resource-azure.rego.tmpl`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/trustee/policies/resource-azure.rego.tmpl)).
2. **The hardware vouches for it.** ACI launches the group in a SEV-SNP
   utility VM and puts the policy's hash into HOST_DATA of the signed report.
3. **Trustee checks four things:** the signature back to AMD ([VCEK](https://kdsintf.amd.com/) from
   AMD's key distribution service), the utility VM's launch measurement
   against a pinned reference value, the TCB against a minimum per component
   ([ADR-073](../ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md),
   [`attestation-ear-cpu.rego`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/trustee/policies/attestation-ear-cpu.rego)),
   and HOST_DATA against the permit's hash.
4. **Only then does the key leave Trustee.** With no reference value pinned,
   the policy refuses: there is no "unlock on first use".

Secrets do not travel in the policy. They reach the group through its secret
volume, so rotating one does not change the hash.

What the hash covers is pinned by a check, one change at a time
([ADR-105](../ADRs/ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md)
Context):

| Change to the template                                 | HOST_DATA |
| ------------------------------------------------------ | --------- |
| Another image digest                                   | changes   |
| Another environment value                              | changes   |
| Neo4j's Bolt `client_auth`, `OPTIONAL` to `REQUIRE`    | changes   |
| The Neo4j bind address `127.0.0.1`, changed or removed | changes   |
| Other contents of the secret volume                    | the same  |
| Another exposed port                                   | the same  |

[`scripts/check-confcom-measurement.sh`](../../scripts/check-confcom-measurement.sh)
runs `az confcom acipolicygen` on a copy of the template that uses public
images. It uses the az CLI and confcom versions that phase 21 pins, runs in
the azure-cli container (confcom refuses macOS) and needs no Azure login. It
fails when a row measures otherwise, the "same" rows included, so a confcom
that starts measuring secrets or ports is noticed. The template does not set
the bind address yet ([ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md)
step 3), so the copy adds it.

## 7. Inside a workspace

Each group has three containers, built from
[`services/spe-loader`](https://github.com/ma3u/MinimumViableHealthDataspacev2/tree/main/services/spe-loader):

- **`spe-unlock`** (init container): attests with `kbs-client` built with the
  `snp-attester` feature, gets the key, decrypts the extract into the
  `emptyDir` volume `work`. With the same token it gets the workspace's Bolt
  TLS key, made beside Trustee and held there, and writes it into the
  in-memory volume `bolt-tls` that Neo4j serves Bolt from; without it, a
  throwaway key and no data ([ADR-105](../ADRs/ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md)).
  It also writes who may connect to Bolt into `bolt-tls/trusted`: the SPE
  CA, for the coordinator's client certificate, and a self-signed client
  certificate it makes on every boot for `spe-ingest`, whose key goes to the
  in-memory volume `loader-tls` only ([ADR-106](../ADRs/ADR-106-bolt-requires-the-coordinators-client-certificate.md)). Neo4j's JVM
  refuses a certificate whose extendedKeyUsage is `serverAuth` only, so a
  workspace's own certificate cannot pass as a client.
- **`neo4j`**: [Neo4j 5.26](https://neo4j.com/release-notes/database/neo4j-5/) Community, [1.5 vCPU](../../scripts/azure/aci/spe-workspace.template.json#L166) and 4 GiB, store in the
  `emptyDir` volume `neo4j-data`, Bolt with TLS required, HTTP off. Neo4j is
  **not a long-lived store**: it holds the data only in memory and on
  ephemeral storage inside the TEE. There is one workspace per data holder,
  and each permit is scoped inside it, not given a workspace of its own
  ([ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md), which supersedes [ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision) decision 3).
- **`spe-ingest`** (sidecar): loads the extract, applies
  [`neo4j/init-schema.cypher`](../../neo4j/init-schema.cypher) and the SPE's HealthDCAT-AP registration,
  deletes the plaintext, records the attestation, and stays up as the
  workspace's **gateway**: `POST /federated/run` on port 8443, with mutual
  TLS on the key Trustee released
  ([`gateway.ts`](../../services/spe-loader/src/gateway.ts),
  [ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md)
  decision 2). It accepts one client, the coordinator, whose certificate the
  SPE CA signed; the CA is an environment value of the container, so it is in
  the ccePolicy and the policy hash. A refused workspace has a throwaway key,
  so no coordinator completes a handshake with it.

**The data.** Each workspace gets about half of the hub's synthetic patients, chosen by a hash of the patient's id ([ADR-125](../ADRs/ADR-125-a-shared-datasets-patients-are-shared-out-by-a-hash-of-their-id.md)): the
FHIR records ([Patient](https://hl7.org/fhir/R4/patient.html), [Condition](https://hl7.org/fhir/R4/condition.html), [Observation](https://hl7.org/fhir/R4/observation.html) and the rest), the matching
[OMOP CDM](https://ohdsi.github.io/CommonDataModel/cdm54.html#person) person with its records, and the concepts they are coded by. Sandbox
patients and the Klarbefund app's patients are left out. A patient's
`OptedOut` label travels with the data ([Art. 71](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_71)).

**Stopping is deleting.** The stores live in memory, so stopping or deleting
a group loses every row. Each start attests again and loads again. One trap:
[`az container restart`](https://learn.microsoft.com/en-us/cli/azure/container#az-container-restart) does not re-run the init container, so a restarted
group never asks Trustee again; stop and start it instead
([`docs/gotchas.md`](../gotchas.md), 2026-11-01).

**The loader's commands** (`spe-loader <command>`): `policy-hash`,
`trustee-configure`, `record-permit`, `export`, `encrypt`, `extract`,
`unlock`, `ingest` and `load`. Exit code 3 means the key was refused; 2 means
a database or Trustee did not answer.

## 8. What a federated query goes through

1. A data user asks on `/query` or through natural language. The UI calls
   [`/api/federated`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/ui/src/app/api/federated/route.ts)
   (or [`/api/nlq`](../../ui/src/app/api/nlq/route.ts) with `federated: true`).
2. **Cold start** ([ADR-072](../ADRs/ADR-072-spe-workspaces-start-on-demand.md)).
   The workspaces are stopped by default to save cost. A federated query by
   `EDC_ADMIN`, `HDAB_AUTHORITY` or `DATA_USER` starts them, and so does a sign-in with one of those roles ([ADR-108](../ADRs/ADR-108-spe-workspaces-start-at-sign-in.md)); until they are up
   the answer is **503** with `state` `starting` or `stopped`,
   `etaSeconds` (240 from stopped) and a [`Retry-After`](https://www.rfc-editor.org/rfc/rfc9110#section-10.2.3) header. Measured: the
   key arrives after about a minute, the data is loaded after about three,
   SPE-2 answers after about four. The job `mvhd-spe-idle-stop` runs every
   15 minutes and stops a workspace idle for 30.
3. **The proxy fans out.** [`services/neo4j-proxy`](../../services/neo4j-proxy) refuses a list of
   records about persons before any workspace is asked, gives the query one
   `federationQueryId`, and sends it to each workspace
   ([`spe-dispatch.ts`](../../services/neo4j-proxy/src/spe-dispatch.ts),
   `POST /federated/query`, `GET /federated/stats`, `/nlq` with
   `federated: true`): through the workspace's gateway when
   `NEO4J_SPE<n>_GATEWAY_URL` is set, with the coordinator's client
   certificate (`NEO4J_SPE_CLIENT_KEY_FILE`, `NEO4J_SPE_CLIENT_CERT_FILE`);
   otherwise over Bolt with TLS, the direct path, while `SPE_DIRECT_BOLT` is
   not `false` (the compose stack has no gateway).
4. **In the workspace, before anything leaves it** (the gateway, in this
   order): the coordinator's certificate; the coordinator's refusals again
   (read-only Cypher, nothing outside the graph, no list about persons, k
   never below the workspace's 5); an `SpeEvent {kind: 'federated-query',
federationQueryId, cypherSha256, permitId, at}`, and no answer if it
   cannot be written; the query in a read session without the patients who
   opted out ([Art. 71](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_71)); every count below k as `<k`; the outcome and the
   row count on the event; then the masked answer. The masking and the
   refusals are [`packages/query-rules`](../../packages/query-rules), the
   code the proxy builds from too, so the two cannot drift apart.
5. **Again in the coordinator, as a second line.** Groups smaller than k are
   dropped and cells below k become `<k`, with k = 5 ([`MIN_COHORT_SIZE`](../../services/neo4j-proxy/src/config.ts#L150),
   [`k-anonymity.ts`](../../packages/query-rules/src/k-anonymity.ts));
   opted-out patients are excluded
   ([`opt-out.ts`](../../packages/query-rules/src/opt-out.ts)); totals across
   workspaces leave out every count a workspace masked (`combineCounts`).
6. **Only aggregates return** to the UI, through the proxy.

**The audit trail.** The proxy reads each workspace's events every minute and
appends them to the hub's audit chain `spe` ([ADR-045](../ADRs/ADR-045-observability-and-regulatory-audit-trail.md)): `spe.attestation`,
`key_release`, `key_refused`, `workspace_loaded`, `workspace_destroyed` and
`optout_synced`. Two more are the proxy's own observation
([ADR-105](../ADRs/ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md)):
a workspace's Bolt key is released by Trustee to that attested workspace only,
so one that was refused starts empty with a throwaway key the proxy does not
trust, and cannot be read. The proxy then records `spe.unattested`, once per
change, with the class of TLS failure (`certificate_not_trusted`,
`connection_refused`, `timeout`), and `spe.attested` when the workspace
presents its certificate again. It records what the hub can see, no attested
certificate, and cannot tell a refusal from a network fault. A query that went
through a gateway is `spe.federated_query`, written by the workspace itself,
with the query's `federationQueryId` beside the hub's own entry for it, so a
regulator can follow one query from the hub to every workspace without taking
the coordinator's word for what a workspace did.

**Where to see it in the UI**, signed in as `edcadmin`:

- `/admin/attestation`: a traffic light per workspace and five plain checks.
  Green means the proof comes from hardware, the report's HOST_DATA equals
  the permit's policy hash and the key was released; amber means it works
  but is not fully proven (sample evidence, not compared yet, no key yet);
  red means blocked (proof failed, key refused, or software the permit does
  not allow). The checks: confidential hardware, the permit's software, the
  key released only after the check, where the key is kept (amber on Azure
  until the access body runs Trustee in a subscription of its own, see
  section 11), and the audit chain. Each has an info tip; the raw evidence,
  the chain and the audit events sit under "Technical evidence, for
  auditors" ([#1232](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1232),
  [#1233](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1233)).

  ![SPE-1 on Azure, 24 November 2026: green, proven by AMD SEV-SNP hardware](../images/screenshots/spe-attestation-azure-sev-snp.png)

- `/admin/components`: the SPE topology, with a power button per workspace.
- `/admin/audit`: the `spe` chain.
- `/admin/policies`: which permit is bound to which policy hash.
- `/query`: the cold-start notice while the workspaces start.

## 9. Running it on a laptop

Without the overlay below, SPE-1 is simply the hub graph and SPE-2 a second
Neo4j: federation works, but nothing is sealed or attested. To get the real
flow with simulated evidence, start the Trustee overlay on top of the JAD
stack ([`docker-compose.trustee.yml`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/docker-compose.trustee.yml)):

```bash
docker compose -f docker-compose.yml -f docker-compose.jad.yml \
  -f docker-compose.trustee.yml --profile federated up -d --build
```

It adds Trustee on <http://localhost:8099>, sets its local policy and
reference values, seals both extracts and records their policy hashes on the
hub, moves both workspaces' stores to `tmpfs`, and runs `spe-loader-spe1` and
`spe-loader-spe2` to attest, unlock and load. Check the result with the
proxy's `GET http://localhost:9090/spe/status` or on `/admin/attestation`.

The tests that guard it, in CI and locally: [Vitest](https://vitest.dev/) in [`services/spe-loader`](../../services/spe-loader), and [`opa test`](https://www.openpolicyagent.org/docs/policy-testing) over [`trustee/policies/`](../../trustee/policies) through [`scripts/test-trustee-policies.sh`](../../scripts/test-trustee-policies.sh):

```bash
cd services/spe-loader && npm test        # Vitest: extract, seal, unlock, ingest
./scripts/test-trustee-policies.sh        # opa test over trustee/policies/
./scripts/check-confcom-measurement.sh    # what HOST_DATA covers (Docker, about a minute)
```

All three run in [`test.yml`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/.github/workflows/test.yml)
(SPE Loader Tests, Trustee Policy Tests, and SPE Policy Measurement when the
template, the check or phase 21 changes). The policy tests pin every case of
the resource policy, including HOST_DATA in the place where [Trustee v0.22.0](https://github.com/confidential-containers/trustee/releases/tag/v0.22.0)
puts it.

## 10. Deploying it on Azure

[`scripts/azure/21-aci-confidential-spe.sh`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/scripts/azure/21-aci-confidential-spe.sh)
does it in phases, in this order: `--trustee`, `--extracts`, `--tls-keys`, `--policy`,
`--workspaces`, `--wire-proxy`, `--check`. The runbook has the
prerequisites (a [PIM](https://learn.microsoft.com/en-us/entra/id-governance/privileged-identity-management/pim-configure) role activated before `az login`, the one-hour session)
and what each phase prints; read it before the first run. Two phases protect
themselves: `--extracts` refuses to re-key while Trustee holds keys unless
`--rekey`, and `--trustee` keeps a resource policy that Trustee already holds.

## 11. Zero trust instead of a copy per permit

[ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md) sets out what the hub builds next, and why it departs from the
draft act's copy per permit.

**What changes.**

| Draft act                                                       | The hub, with ADR-101                                                                                        |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| A new instance and staging area per permit (Art. 2(4), 3, 4)    | One attested workspace per data holder; each permit is a governed view, a key and a log scope inside it      |
| The access body uploads the data into each instance (Art. 4(3)) | The holder's extract is sealed once and decrypted only inside its attested workspace                         |
| Verification by documentation and audit (Art. 5)                | Verification on every request: the person, the organisation (DCP credential) and the workload (attestation)  |
| Data-science and collaboration tools in every instance (Art. 6) | An interactive workspace only where the permit asks for one, reading the view, never a copy                  |
| Delete the instance within six months (Art. 8)                  | At the permit's end, access stops and its key is destroyed; the holder's data stays where it is              |
| Strong authentication of persons only (Art. 10(4))              | Persons through an EUDI Wallet or the identity provider; organisations and workloads with their own identity |

**Zero trust** means that nothing is trusted because of where it runs or who
operates it ([NIST SP 800-207](https://csrc.nist.gov/pubs/sp/800/207/final)). Every request is checked against the permit on
three identities, and the workload's identity is its hardware attestation.
That is also how the hub reads Art. 5(2): verification throughout the
permit, not once at the start.

**The clear points first**, in this order:

1. per-permit keys, revoked and destroyed at the permit's end ([#833](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/833));
2. the permit's ODRL policy enforced as a governed view inside the workspace
   (cohort, variables, purpose, aggregates or record level, k, the
   [Art. 71](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_71) opt-out);
3. small counts masked inside the workspace ([ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md) step 4);
4. organisation and workload identities from a federation CA and DCP
   credentials ([ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md) step 3);
5. EUDI Wallet sign-in bound to SPE access;
6. a write-once store for the security-relevant logs.

**What it costs in trust.** Two permits in one workspace share a TEE, so
the separation between them is logical (views, keys, logs), not hardware. An
access body that requires hardware separation for a permit can still start a
second workspace for it; ADR-101 makes that the exception.

## 12. What is not done yet

- **Bolt asks for a client certificate but does not require one yet.**
  Bolt stays on 7687 ([ADR-106](../ADRs/ADR-106-bolt-requires-the-coordinators-client-certificate.md), which amends ADR-100
  decision 2): the proxy's minute sync of the `SpeEvent`s, the Art. 71
  opt-out writes, the transfer imports, the push inbox
  ([ADR-095](../ADRs/ADR-095-a-push-data-plane-on-the-dataplane-sdk-beside-siglet.md)),
  `/spe/status` and the pinned handshake of ADR-105 all use it, and a
  gateway endpoint for each would grow the trusted computing base. Instead
  Neo4j trusts only the SPE CA and each boot's loader certificate for Bolt
  clients. With `client_auth` `OPTIONAL` (the template's default) a client
  without a certificate still gets in; `REQUIRE` follows once the proxy
  presents the coordinator's.
- **The proxy is not switched to the gateways on Azure yet.** Its client key
  reaches it from Key Vault as a `keyvaultref` in the step after ADR-100
  step 4; until then it asks the workspaces over Bolt as before, without a
  client certificate.
- **The access body does not yet run its own Trustee.** Trustee's shares sit
  in the hub's subscription, so the subscription owner could read them. For
  the sovereignty claim to hold, MedReg DE runs Trustee in a subscription of
  its own ([ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md#decision) decision 3).
- **Trust remains in AMD and in Microsoft's utility VM.** Microsoft's
  endorsement of the utility VM's measurement is compared by the operator,
  but its [COSE](https://datatracker.ietf.org/doc/html/rfc9052) signature is not verified cryptographically yet.
- **[ADR-073](../ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md) is accepted, not yet applied on Azure.** The TCB minimum and its tests are on `main`
  ([#836](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/836)).
- **AKS is not an option today.** The tenant policy refused it
  (`RequestDisallowedByPolicy`); an exemption is requested. AKS confidential
  containers were also being [retired by Microsoft](https://github.com/Azure/AKS/issues/3781) ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision)).
- **Not decided** ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#not-decided-here)): which EU provider hosts the per-workload case
  outside Azure, and Trustee in a subscription of its own.

Issues: [#774](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/774)
(the Azure deployment), [#27](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/27),
[#481](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/481),
[#716](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/716),
[#833](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/833).

## 13. The decisions, in order

| ADR                                                                                               | Decision                                                                                | Status                                     |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------ |
| [ADR-037](../ADRs/ADR-037-secure-processing-environment-confidential-computing.md)                | Confidential containers with remote attestation, not trust in the operator              | Accepted                                   |
| [ADR-052](../ADRs/ADR-052-confidential-spe-on-azure-revisited.md)                                 | AKS with Kata and Azure Attestation                                                     | Superseded by ADR-068                      |
| [ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md) | CNCF Confidential Containers, a Trustee the access body runs, Neo4j loaded per permit   | Accepted; decision 3 superseded by ADR-101 |
| [ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)                   | Two workspaces as ACI confidential containers; the policy hash is HOST_DATA             | Accepted (2026-11-02)                      |
| [ADR-072](../ADRs/ADR-072-spe-workspaces-start-on-demand.md)                                      | Stopped by default, started by a federated query, stopped after 30 idle minutes         | Accepted (2026-11-02)                      |
| [ADR-073](../ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md)                                 | The SEV-SNP TCB is checked against a minimum per component                              | Accepted (2026-11-24)                      |
| [ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md)           | The proxy coordinates a federation of attested workspaces                               | Accepted (2026-11-25)                      |
| [ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md)                    | Zero trust, one workspace per holder, a permit as a governed view and a key, not a copy | Accepted (2026-11-26)                      |
| [ADR-106](../ADRs/ADR-106-bolt-requires-the-coordinators-client-certificate.md)                   | Bolt stays on 7687 and requires the coordinator's client certificate                    | Accepted (2026-11-29)                      |
