# Post-quantum cryptography: what we use, and what new code may use

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-29 · [All documents](../README.md) · Previous: [openEHR to FHIR and OMOP](openehr-results.md) · Next: [Diagram sources](../diagrams/README.md)

<details open>
<summary>Contents</summary>

- [The warning in short](#the-warning-in-short)
- [Which algorithm for what](#which-algorithm-for-what)
  - [Which versions have ML-KEM](#which-versions-have-ml-kem)
- [The TLS proxy](#the-tls-proxy)
  - [Test it on your machine](#test-it-on-your-machine)
- [Check a connection yourself](#check-a-connection-yourself)
- [What comes next](#what-comes-next)

</details>

<!-- docs-index:end -->

On 2 December 2026 the American security agencies warned that AI companies
have found weaknesses in some cryptography in use today. Google, Microsoft,
Apple and others back the warning. On 15 and 18 December the BSI added what to
do in Germany. This page says what that means for the hub, which algorithms
new code may use, and how the TLS proxy in front of the hub works
([ADR-115](../ADRs/ADR-115-the-public-names-end-at-our-own-tls-proxy.md)).
The findings and the plan are in issue
[#1465](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1465).

## The warning in short

- **This is about today's cryptography, not about a future quantum computer.**
  The agencies [say](https://www.cisa.gov/news-events/news/joint-statement-recent-advances-cryptographic-and-cybersecurity-capabilities)
  that the findings are no immediate and widespread threat, and ask everyone to
  move to the NIST post-quantum standards quickly.
- **The BSI names elliptic curves** as the
  [focus of the new attacks](https://www.bsi.bund.de/DE/Service-Navi/Presse/Alle-Meldungen-News/Meldungen/2026/KI-Modelle_Kryptografie_261215.html).
  Curves of 256 bits should be replaced promptly by at least 384 bits where the
  move to post-quantum cryptography is not possible soon. It sees no acute
  danger.
- **Longer keys are an interim.** They do not replace the move, and must not
  delay it.
- **Not known:** how much weaker each algorithm is. The BSI calls its analysis
  ongoing, and what is written about RSA comes from press reports. We
  therefore plan for the worse case.

Recorded traffic is the reason to start with the key exchange. Whoever stores a
connection today can read it once the key exchange is broken. A forged
signature needs an attack at the time of use.

## Which algorithm for what

| Purpose                         | Use                                | Interim, where the first is not possible | No longer on its own              |
| ------------------------------- | ---------------------------------- | ---------------------------------------- | --------------------------------- |
| Key exchange (TLS)              | X25519MLKEM768, SecP384r1MLKEM1024 | P-384, P-521                             | X25519, P-256, RSA                |
| Signature, certificate          | ML-DSA, once both sides support it | P-384 (ES384), RSA from 3072 bits        | Ed25519, P-256 (ES256), RSA-2048  |
| Wrapping a key for someone else | ML-KEM                             | RSA-4096 with OAEP and SHA-256           | RSA-2048, ECDH on a 256-bit curve |
| Encryption of data              | AES-256-GCM                        |                                          | not affected                      |
| Hash, HMAC, audit chain         | SHA-256 or longer                  |                                          | not affected                      |
| Random tokens, API keys         | 256 random bits                    |                                          | not affected                      |

X25519MLKEM768 contains X25519 and is still fine: an attacker has to break both
halves. That is why the hybrid is the first choice and ML-KEM alone is not
needed.

Rules for a pull request:

1. No new key on a 256-bit curve and no new RSA-2048 key. If a standard or a
   partner prescribes one, say so in the pull request and add a row to #1465.
2. Do not fix one algorithm in code where the other side publishes its keys.
   Read `alg` from the key, against a list of what we accept.
3. Change the verifier first and the signer second. The other order locks out
   everyone who has not updated.
4. Do not write cryptography. Use the platform's library in a version that has
   ML-KEM.

### Which versions have ML-KEM

| Part                         | ML-KEM in TLS from                                                      | In the hub                                                   |
| ---------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------ |
| OpenSSL                      | 3.5                                                                     | command line, Node, nginx, Python images                     |
| Node.js                      | the current 22 and 24 (both carry OpenSSL 3.5); 22.14 still carries 3.0 | UI, neo4j-proxy, spe-loader; `claude-federation` is on 22.14 |
| Java                         | 27 ([JEP 527](https://openjdk.org/jeps/527)), on by default             | the EDC images and Neo4j run older versions                  |
| Go                           | 1.24                                                                    | Caddy in the TLS proxy                                       |
| Azure Container Apps ingress | not offered (measured 2026-12-22)                                       | behind the TLS proxy                                         |

## The TLS proxy

The Container Apps ingress offers X25519 and P-256 only, with an RSA-2048
certificate, and has no setting for either. So the four public names get a
proxy of our own in front of it.

```mermaid
flowchart LR
  B[Browser, app, wallet] -- "X25519MLKEM768 or P-384" --> P["mvhd-tls-proxy<br/>Caddy, container group"]
  P -- "X25519, inside the region" --> I[Container Apps ingress]
  I --> U[UI]
  I --> K[Keycloak]
  I --> V[EUDI verifier]
  I --> G[Grafana]
```

- **What it accepts:** X25519MLKEM768 and P-384. A client with only X25519 or
  P-256 gets no connection.
- **Certificates:** ECDSA P-384 from Let's Encrypt, ordered at the first
  handshake for a name, for our four names only.
- **What the apps see:** the public name in `Host`, as before, but not the
  visitor's address: Container Instances gives the proxy an internal one. Code
  that needs the address calls `clientAddress()` in
  `ui/src/lib/account-rate-limit.ts`, which returns `null` for such a call.
- **What it logs:** method, path, status and time. No query string, no header,
  no full address.
- **What it does not do:** the second leg keeps the ingress's X25519. That leg
  runs inside the Azure region.

Since 2026-12-22 the proxy runs on Azure and all four public names point at it.
The steps are in the
[runbook](../knowledge/runbooks/tls-proxy.md).

| File                                                                         | What it is                                                    |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------- |
| [`services/tls-proxy/Caddyfile`](../../services/tls-proxy/Caddyfile)         | the whole configuration                                       |
| [`services/tls-proxy/test.sh`](../../services/tls-proxy/test.sh)             | one handshake per group, accepted or refused                  |
| [`services/tls-proxy/check-live.sh`](../../services/tls-proxy/check-live.sh) | what the live names give a client today                       |
| [`scripts/azure/25-tls-proxy.sh`](../../scripts/azure/25-tls-proxy.sh)       | create, check, print the DNS records                          |
| [`.github/workflows/tls-proxy.yml`](../../.github/workflows/tls-proxy.yml)   | the test on a pull request, the live check on Mondays, deploy |

### Test it on your machine

You need OpenSSL 3.5 or later (`brew install openssl`; the one macOS ships has
no ML-KEM) and either Docker or a [Caddy](https://caddyserver.com/download)
binary from 2.10 on.

```bash
export OPENSSL=/opt/homebrew/bin/openssl
CADDY=$(which caddy) services/tls-proxy/test.sh          # handshakes only
CADDY=$(which caddy) services/tls-proxy/test.sh --live   # also compares the live hub through the proxy with the hub itself
```

The test uses a certificate authority of its own and orders nothing.

## Check a connection yourself

Which group a server picks:

```bash
openssl s_client -connect ehds.mabu.red:443 -groups X25519MLKEM768:X25519 </dev/null 2>/dev/null | grep -i 'group\|temp key'
```

Whether it still accepts a 256-bit curve on its own (a refusal is the wanted
answer):

```bash
openssl s_client -connect ehds.mabu.red:443 -groups X25519 </dev/null 2>&1 | grep -E '^New|alert'
```

In Chrome the group is in the developer tools under Privacy and security, for
the origin of the page.

## What comes next

The proxy covers the key exchange and the certificates of the public names.
What the hub signs and wraps itself follows, in this order:

1. **Keycloak's realm key** from RSA-2048 to 4096 bits. The algorithm stays
   RS256, so nothing that checks a token changes.
2. **The confidential workspaces:** their CA and keys from P-256 to P-384, and
   the key that wraps the data key in the Trustee's answer to RSA-4096.
3. **The push data plane's** callback key to 3072 bits.
4. **The participants' credentials** from Ed25519 to P-384. This needs a fix
   first: the control plane's image cannot check an ECDSA signature today
   ([gotchas](../gotchas.md), 2026-11-19).

What we cannot change alone is the wallet's P-256 (set by the EUDI wallet
profile) and Apple's App Attest. #1465 lists every place with its priority.
