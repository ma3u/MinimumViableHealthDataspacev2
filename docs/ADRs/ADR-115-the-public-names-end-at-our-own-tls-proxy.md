# ADR-115: The public names end at our own TLS proxy, with ML-KEM or P-384

Date: 2026-12-22

**Status:** Accepted (2026-12-22). The proxy runs on Azure since 2026-12-22 as `mvhd-tls-proxy`. No public name points at it yet: the rollout is in the [runbook](../knowledge/runbooks/tls-proxy.md).
**Relates to:** [ADR-041](ADR-041-managed-postgres-on-azure-containerised-locally.md) and [ADR-096](ADR-096-the-kafka-broker-on-azure-is-event-hubs.md) (the environment without a VNet), [ADR-053](ADR-053-everything-stops-off-hours.md) (off hours), [ADR-066](ADR-066-the-hub-runs-its-own-eudi-verifier-behind-a-wallet-only-gate.md), [ADR-106](ADR-106-bolt-requires-the-coordinators-client-certificate.md); issue [#1465](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1465)

## Context

On 2 December 2026 ONCD, NSA and CISA [said](https://www.cisa.gov/news-events/news/joint-statement-recent-advances-cryptographic-and-cybersecurity-capabilities) that AI companies have found weaknesses in some cryptography in use today, and asked for a fast move to the NIST post-quantum standards. The BSI [followed](https://www.bsi.bund.de/DE/Service-Navi/Presse/Alle-Meldungen-News/Meldungen/2026/KI-Modelle_Kryptografie_261215.html) on 15 and 18 December: 256-bit elliptic curves should be replaced promptly by curves of at least 384 bits where a direct move to post-quantum cryptography is not possible soon. It sees no acute danger, and calls longer keys an interim measure that must not delay the move.

The hub's four public names (`ehds`, `auth.ehds`, `verifier.ehds`, `grafana.ehds` under `mabu.red`) end their TLS at the Azure Container Apps ingress. Measured on 2026-12-22 with OpenSSL clients that offer one group each:

| Offered                            | The ingress                      |
| ---------------------------------- | -------------------------------- |
| X25519                             | accepts, and prefers it          |
| P-256                              | accepts                          |
| P-384, P-521                       | refuses                          |
| X25519MLKEM768, SecP384r1MLKEM1024 | refuses                          |
| Certificate                        | RSA-2048, issued by the platform |

So neither the target (ML-KEM) nor the BSI's interim (384 bits) can be had there. The ingress has no setting for its groups, and Microsoft's [list of products with hybrid TLS 1.3](https://learn.microsoft.com/security/saf/foundations/tls-1-3#products-that-support-hybrid-post-quantum-tls-13-today) does not name Container Apps.

## Decision

1. **Our own proxy in front of the ingress.** `services/tls-proxy` is Caddy with one configuration file. It accepts `X25519MLKEM768` and P-384, and nothing else: a client that offers only X25519 or P-256 gets no connection. TLS 1.2 stays possible with P-384.
2. **P-384 certificates.** The proxy orders an ECDSA P-384 certificate per name from Let's Encrypt. Browsers accept no post-quantum certificates from a public authority yet, so this is the interim for the signature.
3. **It runs as a container group**, `mvhd-tls-proxy`, not as a Container App. A Container App cannot end TLS itself without a public TCP ingress, and that needs an environment with a VNet, which ours does not have.
4. **DNS decides, one name at a time.** The proxy reaches each app under its default Container Apps name and passes the public name in the `Host` header. Nothing in the apps changes, a name can move alone, and moving it back is one DNS record.
5. **It orders certificates for our four names only**, at the first handshake for a name. A question for any other name is refused.
6. **It keeps nothing about people.** The log has method, path, status and time. Query strings, headers and the host part of addresses are left out, since a sign-in carries its one-time code in the query.
7. **Tested by handshake.** `services/tls-proxy/test.sh` offers one group at a time and expects acceptance or refusal. It runs on every pull request that touches the proxy. `check-live.sh` does the same against the live names every Monday.

## Consequences

- A current browser reaches the hub with ML-KEM once DNS has moved. An intermediary that records the traffic between client and proxy cannot read it later by breaking X25519 or P-256.
- **The leg from the proxy to the ingress stays X25519 with an RSA-2048 certificate.** It runs on Microsoft's network inside the region. Closing it needs an environment with its own VNet, that is, a new environment for every app (#1465, phase 4).
- The apps' default names (`*.azurecontainerapps.io`) stay reachable and bypass the proxy. Nothing links to them, and they offer what they offer today.
- One more part that can fail: a single container without a second instance. While it restarts, all four names are away. The way back is the DNS record; with a TTL of 300 seconds that takes about five minutes.
- **The apps no longer learn the visitor's address.** Container Instances hands the proxy an internal address (`10.92.0.x`, measured), and the proxy can only pass that on. The two limits per address in the UI (sandbox accounts and their challenges, [ADR-054](ADR-054-klarbefund-creates-a-sandbox-account-with-app-attest.md)) therefore count a call through the proxy toward their limit in all only: one person could use up the 100 accounts of an hour, each with an attestation or a wallet PID. The logs of Keycloak, Grafana and the verifier's gate show the internal address too. A host that sees the address, such as a small VM, would bring this back and need patching by us.
- About €34 a month at list price (1 vCPU and 1 GiB in West Europe, running all day). It also runs in the off hours, because the offline notice comes through it.
- Container Apps can no longer renew its own certificates for names whose DNS points elsewhere. The proxy does not use them. After they expire (as of today the first, for `auth.ehds`, on 3 March 2027) moving a name back also needs a new certificate binding.
- The certificates' private keys are on an Azure Files share. Whoever holds the storage account's key can read them.
- No HTTP/3: a container group opens TCP or UDP on an address, not both.

## Alternatives considered

- **Azure Front Door.** It has X25519MLKEM768 switched on and would add a WAF. But it also accepts X25519 alone, it ends TLS on a shared global edge, and its leg to the ingress has the same limit. It is the better choice if the hub needs a WAF or more than one region.
- **A new environment with a VNet**, with Caddy inside it as a Container App on a TCP ingress. This closes the inner leg too. Every app, the database firewall and all names would have to move. Kept as phase 4 of #1465.
- **Cloudflare in front.** ML-KEM is there at once, but a third party would read all traffic of a health data platform in clear.
- **Wait for the platform.** No date is published for the Container Apps ingress.
