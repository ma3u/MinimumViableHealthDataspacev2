# ADR-105: The workspace TLS key is made beside Trustee and released only to the attested workspace; a refusal is the proxy's record

Date: 2026-11-29

**Status:** Proposed (2026-11-29). Options chosen by the maintainer on 2026-11-29; the text awaits acceptance.
**Amends:** [ADR-069](ADR-069-two-spe-workspaces-as-aci-confidential-containers.md) decisions 1 and 6, and [ADR-100](ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md) decision 3 (how the key reaches Trustee). Neither is edited.
**Relates to:** [ADR-068](ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md), [ADR-045](ADR-045-observability-and-regulatory-audit-trail.md)
**Tracks:** [#1236](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1236) (ADR-100 step 3), [discussion #1319](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1319)

## Context

Trustee releases an SPE's extract key to SEV-SNP evidence whose HOST_DATA is the permit's policy hash (ADR-069 decision 2). HOST_DATA is the SHA-256 of the ACI ccePolicy.

We measured with `az confcom acipolicygen` 2.4.1, the version `21-aci-confidential-spe.sh` pins. It ran on one minimal template, changing one thing at a time (28 November 2026):

| Change to the template              | HOST_DATA |
| ----------------------------------- | --------- |
| Another image digest                | changes   |
| Another environment value           | changes   |
| Other contents of the secret volume | the same  |
| Another exposed port                | the same  |

The Bolt TLS private key and the Neo4j password reach each group through its secret volume (ADR-069 decision 6), and `mvhd-trustee` has external ingress. So a copy of our template, run elsewhere with its own key and password, passes attestation, receives the extract key, and can be read with its own password. Today only our private registry stands in the way, because the copy needs our loader image.

ADR-100 decision 3 already decided the fix: the workspace's private key becomes a Trustee resource, `default/spe-<n>/tls-key`, released under the extract key's policy. It left two questions open:

1. **How a refusal stays visible.** Without its key a workspace cannot start Neo4j with the CA-signed certificate. The proxy reads every workspace, refusals included, only over TLS that trusts the SPE CA (`services/neo4j-proxy/src/db.ts`, `workspaceDriverOptions`). ADR-069 decision 1 says "A refusal starts Neo4j empty, so the refusal can be recorded and read"; that no longer holds for a refused attestation.
2. **How the key gets into Trustee.** `scripts/azure/spe-tls.sh` makes it on the maintainer's laptop. The extract key, by contrast, is generated inside the Trustee admin job and never leaves it.

The research that prompted the check, _EarlyAttestationBleed_ and _EarlyAttestationTschüss_ (M. U. Sardar, S. Bu, 2026), asks for evidence bound to the channel and verifiers that fail closed. It also shows that attestation inside the TLS handshake ("early attestation") is open to relay attacks. ADR-100 keeps attestation out of the handshake: Trustee releases the key, and the TLS is plain mutual TLS.

## Decision

1. **The workspace TLS key is generated beside Trustee and never leaves it except to the attested workspace.**

   - The Trustee admin job (`mvhd-trustee-admin`, as MedReg DE) generates an EC P-256 key per SPE. It stores the key as `default/spe-<n>/tls-key` with `set-resource` and writes only a certificate signing request out.
   - The SPE CA signs the request. It stays on the maintainer's machine until ADR-100 moves it to the access body.
   - The signed certificate goes into the group's secret volume. It is public.
   - `spe-tls.sh` no longer makes server keys. It signs requests.
   - Trustee releases `default/spe-<n>/tls-key` under exactly the conditions of `default/spe-<n>/extract-key` (`trustee/policies/resource-azure.rego.tmpl`, pinned by `resource_azure_test.rego`).

2. **`spe-unlock` fetches the TLS key in the same attestation session as the extract key** and writes it as Neo4j's Bolt key into an in-memory volume. That volume is Neo4j's SSL base directory, and Neo4j's user (uid 7474) can read the key. It is never logged. The private key leaves the secret volume.

3. **A refused workspace starts with a throwaway key, and the refusal is the proxy's record.**

   - When Trustee refuses, or attestation fails, `spe-unlock` writes a fresh self-signed key and certificate, so Neo4j starts empty. `spe-ingest` records the refusal locally, as today.
   - The proxy trusts only the SPE CA, so it cannot read that workspace and does not try any other way.
   - When a configured workspace does not complete the pinned handshake, the proxy records `spe.unattested` on the `spe` audit chain (ADR-045), once per change of state, with the class of TLS failure.
   - The event records what the hub can observe: no attested certificate. It cannot tell a refusal from a network fault or an impostor, and it does not claim to.
   - This replaces the sentence in ADR-069 decision 1.

4. **Out of scope here, unchanged:** the Neo4j password stays in the secret volume, for the loader. Neo4j listening on `127.0.0.1` through a measured environment value, the gateway, mutual TLS client authentication and the CA at the access body are ADR-100 steps 3 (rest) and 4.

## Consequences

**Easier:**

- A copy of our template can no longer present the certificate the proxy trusts. Data flows only to the attested workspace.
- The private key exists in two places only, Trustee and the workspace's memory; never on a laptop or in a deployment parameter.
- The audit chain shows when a workspace stopped being attested.

**Harder:**

- The details of a refusal (Trustee's reason) are in the ACI and Trustee logs, not on the chain. The chain says only that the hub saw no attested workspace.
- Renewing a certificate needs the admin job, not only the laptop.
- The rollout changes the images and the mounts, so every permit's policy hash changes once. Order:
  1. A new loader image.
  2. `--extracts --rekey`.
  3. TLS keys and CSRs through the admin job.
  4. `--policy`.
  5. `--workspaces`.
  6. `--check`, with one forced refusal.

## Alternatives considered

- **Throwaway key without the proxy's record:** the audit chain would lose every refused attestation.
- **The proxy retries an unverified connection to read the refusal:** it would send the workspace password to whoever answers, which is exactly what a copy is, and let any copy write into the chain.
- **A second, "refusal" certificate in the secret volume:** anyone holding the template could present it, so what it shows would be unauthenticated, and there would be more parts to run.
- **`spe-unlock` exits non-zero on refusal:** ACI restarts it and it attests again and again, visible only in the container state, with repeated load on Trustee.
- **The key made on the laptop and uploaded for a moment to Trustee's share:** the key would exist on the laptop, against the move of the CA to the access body.
- **Attestation evidence in the TLS handshake (attested TLS):** this is the early attestation the research shows to be open to relay attacks (CVE-2026-100835 and others, CVSS 9.1).
