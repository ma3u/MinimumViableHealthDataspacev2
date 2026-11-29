# ADR-106: Bolt stays on 7687 and requires the coordinator's client certificate

Date: 2026-11-29

**Status:** Proposed (2026-11-29). Options chosen by the maintainer on 2026-11-29; the text awaits acceptance.
**Amends:** [ADR-100](ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md) decision 2, the sentence "Bolt then listens only inside the group (`localhost`), so the gateway is the one way in", and step 4 of its order of the work. It is not edited.
**Relates to:** [ADR-073](ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md), [ADR-095](ADR-095-a-push-data-plane-on-the-dataplane-sdk-beside-siglet.md), [ADR-105](ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md), [ADR-062](ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md)
**Tracks:** [#1236](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1236) (ADR-100 step 4)

## Context

ADR-100 step 4 put a gateway in each workspace (`POST /federated/run` in `spe-ingest`) and planned to close Bolt to the outside, with Neo4j on `127.0.0.1`. The gateway has one endpoint, for queries only (ADR-100 decision 7).

The proxy reads and writes the workspaces over Bolt for more than queries (`services/neo4j-proxy/src`, 2026-11-29):

| Path                                             | Uses Bolt for                                                                                 |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| The minute sync (`spe-status.ts`)                | copying each workspace's `SpeEvent`s onto the chain `spe`, which ADR-100 decision 4 relies on |
| The opt-out sync (`spe-status.ts`, ADR-062)      | putting the `OptedOut` label on, and taking it off, the workspaces' copies                    |
| Transfer imports (`routes/spe-import.ts`, #876)  | writing a transfer's data into a workspace                                                    |
| The push inbox (`spe-inbox.ts`, ADR-095)         | the same, for pushed data                                                                     |
| `/spe/status`                                    | the workspace's own record of its attestation                                                 |
| The pinned handshake (`spe-channel.ts`, ADR-105) | TLS only, to record `spe.unattested`                                                          |

Closing Bolt means a gateway endpoint for each. The gateway is in the policy hash and the trusted computing base, and every change to it is a new hash and a new key binding (ADR-073).

Today any client that has the password and trusts the workspace's certificate can use Bolt.

Measured against `neo4j:5.26.33-community` with the template's settings (2026-11-29):

- With `dbms.ssl.policy.bolt.client_auth=REQUIRE` and `trusted_dir` holding two certificates, both are trusted.
- The JVM refuses a client certificate whose extendedKeyUsage is `serverAuth` only: "Extended key usage does not permit use for TLS client authentication". It accepts one from a trusted CA without any extendedKeyUsage.
- neo4j-driver 5.28 and 6.3 present a client certificate (since 5.27). For a `bolt://` URI with encryption in the config, which the proxy uses, they need it as a provider object; a plain `{certfile, keyfile}` fails.

## Decision

1. **Bolt stays on 7687 and requires a client certificate.** Neo4j's Bolt SSL policy gets `client_auth` and `trusted_dir=trusted`, both environment values in the template, so confcom measures them (`scripts/check-confcom-measurement.sh` pins the `client_auth` row). The password is still required. The gateway gets no new endpoints.
2. **Neo4j trusts two certificates, both written by `spe-unlock` into the in-memory `bolt-tls/trusted`:**
   - the SPE CA, from the measured `SPE_BOLT_CLIENT_CA`, for the coordinator's certificate (`sign-coordinator-cert.sh`, clientAuth only);
   - a self-signed client certificate made on every boot for the loaders inside the group (`spe-ingest` and its gateway). Its key goes to the in-memory volume `loader-tls`, which only `spe-unlock` and `spe-ingest` mount. The certificate is not a CA, so nothing chains to it, and nothing of it outlives the group. A self-signed certificate replaces the per-boot local CA that was proposed: one key fewer, same effect.
3. **A workspace's own certificate cannot pass as a client.** `spe-tls.sh` signs server certificates with `serverAuth` only, which the JVM refuses for a client. Every certificate the SPE CA signs carries an extendedKeyUsage: one without would be accepted.
4. **Every proxy connection to a workspace presents the coordinator's certificate:** the Bolt drivers, the gateway and the pinned handshake, which still sends no password. The settings are the gateway's: `NEO4J_SPE_CLIENT_KEY[_FILE]`, `NEO4J_SPE_CLIENT_CERT[_FILE]`.
5. **`client_auth` is a template parameter, `OPTIONAL` until switched.**
   - `OPTIONAL` accepts no certificate and refuses an untrusted one.
   - `21-aci-confidential-spe.sh --bolt-client-auth REQUIRE` refuses while the proxy has no client certificate.
   - REQUIRE takes effect with `--policy --workspaces` and is a new policy hash.

## Consequences

**Easier:**

- Only a holder of the coordinator's key, or the group itself, reaches Bolt. A leaked password alone is not enough.
- The sync, the opt-out writes, the imports, the inbox and the status keep working unchanged. The gateway stays small.

**Harder:**

- Bolt is still reachable from the internet; refusing clients is done by TLS, not by the network.
- The order matters. REQUIRE before the proxy has its certificate cuts the federation and the chain's sync off at once. Order:
  1. The gateway rollout, with `OPTIONAL`.
  2. The Key Vault step: the proxy presents its certificate.
  3. `--check`.
  4. `--bolt-client-auth REQUIRE --policy --workspaces`.
- Neo4j does not check the client certificate's name. Any clientAuth certificate from the SPE CA gets in, so the CA must sign one only for the coordinator.
- Neo4j's own `cypher-shell` inside the group needs the loader certificate too.

## Alternatives considered

- **A gateway endpoint for each Bolt use:** six more endpoints in the trusted computing base, and a new policy hash for each change.
- **Leave 7687 open with the password only:** anyone who learns a workspace password can read and write it.
- **A local CA per boot for the loaders:** works as well (measured), with one more key to make and throw away.
