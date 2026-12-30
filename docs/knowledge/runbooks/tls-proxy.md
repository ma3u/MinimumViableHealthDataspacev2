---
type: runbook
title: The TLS proxy, from the first deploy to moving the public names and back
description: Deploy mvhd-tls-proxy, move ehds, auth, verifier and grafana to it in DNS one by one, check ML-KEM from outside, and go back.
resource: services/tls-proxy/, scripts/azure/25-tls-proxy.sh, .github/workflows/tls-proxy.yml
tags: [runbook, azure, tls, post-quantum, ml-kem, dns, issue-1465, adr-115]
timestamp: 2026-12-22T00:00:00Z
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-30 · [All documents](../../README.md) · Previous: [Database certificate check](postgres-certificate-check.md) · Next: [Query audit chain](query-audit-chain.md)

<details open>
<summary>Contents</summary>

- [First deploy](#first-deploy)
- [Going back](#going-back)
- [When something is wrong](#when-something-is-wrong)
- [The proxy restarts](#the-proxy-restarts)
- [Changing it](#changing-it)

</details>

<!-- docs-index:end -->

Why it exists: [ADR-115](../../ADRs/ADR-115-the-public-names-end-at-our-own-tls-proxy.md).
How it works: [handbook](../../developer/post-quantum-cryptography.md#the-tls-proxy).

**State on 2026-12-22:** deployed, and all four names point at it:
`grafana.ehds` since 10:18, `verifier.ehds` since 13:58, `auth.ehds` since
14:02 and `ehds` since 15:23, each with TTL 300 (#1465). The check below runs
every Monday at 07:23 UTC in `.github/workflows/tls-proxy.yml`, and by hand
with `gh workflow run tls-proxy.yml -f mode=live`.

## First deploy

1. Create the container group. Nobody notices: no name points at it.

   ```bash
   gh workflow run tls-proxy.yml -f mode=apply
   ```

   The run ends with the DNS records for step 4 and the ones that undo it.

2. Look at it before any name moves:

   ```bash
   gh workflow run tls-proxy.yml -f mode=check
   ```

   It must say `mvhd-tls-proxy: Running`, and "not at the proxy yet" for each
   name. Plain HTTP answers already, with a redirect to HTTPS (put in the
   address the check printed):

   ```bash
   curl -sI --connect-to ehds.mabu.red:80:<address of the proxy>:80 http://ehds.mabu.red/
   ```

   Do not try HTTPS yet. The proxy would order a certificate, Let's Encrypt
   would not find it in DNS, and five failed orders an hour block the name.

3. Compare what each app answers through the proxy with what it answers at the
   ingress. This runs the same configuration on your machine:

   ```bash
   OPENSSL=/opt/homebrew/bin/openssl CADDY=$(which caddy) services/tls-proxy/test.sh --live
   ```

4. Move the names at the DNS provider of `mabu.red`. The day before, set the
   TTL of the four CNAME records to 300 seconds. Move `ehds` only once
   the UI on Azure counts calls through the proxy without an address (ADR-115,
   `clientAddress()`); before that, all visitors share 5 new accounts an hour.
   Start with `grafana.ehds`,
   then `verifier.ehds`, `auth.ehds`, and `ehds` last. Leave the `asuid.*` TXT
   records.

5. After each name, wait for the TTL, open the name once in a browser, and
   check from outside:

   ```bash
   OPENSSL=/opt/homebrew/bin/openssl services/tls-proxy/check-live.sh
   ```

   `ok` means ML-KEM, a P-384 key, and X25519 on its own refused. The first
   request to a name takes some seconds longer: the certificate is ordered then.

6. Check by hand, once per name:

   | Name            | Check                                                                                                                                                        |
   | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | `grafana.ehds`  | sign in, open a dashboard                                                                                                                                    |
   | `verifier.ehds` | sign in to the hub with the EUDI wallet                                                                                                                      |
   | `auth.ehds`     | sign in as a demo user, sign out                                                                                                                             |
   | `ehds`          | the start page, a page behind the sign-in, the negotiate page (its events must stream)                                                                       |
   | `ehds`          | a request for a challenge (`POST /api/app-accounts/challenge`) more than 10 times a minute still answers 200: through the proxy only the limit in all counts |

7. In relate-hackathon-team, set the hosts to required in
   `scripts/pq_tls_check.sh`, and tick phase 1 in
   [#1465](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1465).

## Going back

Set the CNAME of the name to its Container App again
(`scripts/azure/25-tls-proxy.sh --dns` prints both sets). With a TTL of 300
seconds it takes about five minutes. The apps still have their bindings and
certificates.

Those certificates are no longer renewed while DNS points at the proxy. Once
one has expired, move the name back first and then bind it again:

```bash
az containerapp hostname bind -g rg-mvhd-dev -n mvhd-ui --hostname ehds.mabu.red --environment mvhd-env --validation-method CNAME
```

Delete the container group last, when no name points at it.

## When something is wrong

| What you see                              | Likely cause                                                                                                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| All four names are away                   | The container group restarts or is stopped. See [the restarts](#the-proxy-restarts)                                                        |
| One name, "certificate" error             | DNS does not point at the proxy everywhere yet, or a CAA record forbids Let's Encrypt                                                      |
| A name redirects to itself without end    | The app gets the wrong name in `Host`. `header_up Host {host}` must be in the Caddyfile (Grafana, 2026-12-22)                              |
| `502`                                     | The app behind the name does not answer. The same address under `*.azurecontainerapps.io` tells which                                      |
| `handshake failure` for one client        | It offers neither ML-KEM nor P-384. Update the client; do not add X25519 back                                                              |
| Certificates are ordered at every restart | The share `tls-proxy-data` is not mounted. Let's Encrypt gives out [5 a week](https://letsencrypt.org/docs/rate-limits/) for the same name |

## The proxy restarts

Everything public goes through this one container, so a restart takes the hub,
sign-in, the verifier and Grafana away together. A client sees `connection
reset by peer`, and the apps behind the proxy show nothing at all.
`25-tls-proxy.sh --check` prints how often it has restarted and since when it
runs. What happened, and when, is in the workspace `mvhd-logs`:

```bash
W=$(az monitor log-analytics workspace show -g rg-mvhd-dev -n mvhd-logs --query customerId -o tsv)
az monitor log-analytics query -w "$W" --analytics-query "ContainerEvent_CL | where ContainerGroup_s == 'mvhd-tls-proxy' and TimeGenerated > ago(1d) | project TimeGenerated, Count_d, Message | order by TimeGenerated asc" -o table
```

`Liveness probe failed` before `Killing` means that Azure stopped the proxy
because its health check did not answer. The check asks Caddy inside the
container every 30 seconds, has 10 seconds to answer, and may miss five times in
a row. On 2026-12-30, with the defaults of one second and three misses, the
proxy restarted 13 times, mostly while idle
([gotchas](../../gotchas.md), 2026-12-30).

## Changing it

Edit `services/tls-proxy/Caddyfile`, run `test.sh`, merge, then run the
workflow with `apply`. The image tag is the last commit that touched the folder.
Updating the group restarts it: some seconds without the hub.
