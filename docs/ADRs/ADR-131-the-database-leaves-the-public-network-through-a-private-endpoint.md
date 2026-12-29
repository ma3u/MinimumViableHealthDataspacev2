# ADR-131: The database leaves the public network through a private endpoint, not through an address list

Date: 2026-12-28

**Status:** Accepted (2026-12-29)
**Relates to:** [ADR-041](ADR-041-managed-postgres-on-azure-containerised-locally.md) (the Flexible Server; its firewall fallback is what this replaces), [ADR-046](ADR-046-vault-keeps-its-state-on-the-flexible-server.md), [ADR-053](ADR-053-everything-stops-off-hours.md), [ADR-069](ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)
**Tracks:** [#442](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/442)

## Context

`mvhd-pg-b53a0449` holds Keycloak's accounts, the connector's contracts and Vault's encrypted
storage. Its one firewall rule is `0.0.0.0`, "allow Azure services". Microsoft says what that means:
connections from any Azure address, [including other customers' subscriptions](https://learn.microsoft.com/azure/postgresql/security/security-firewall-rules#connect-from-azure).
A password is then the only barrier, and most services share the administrator's.

ADR-041 took that rule as a fallback and #442 was to replace it with one for `4.231.86.46`. That
cannot work:

- `4.231.86.46` is the environment's `staticIp`, the address for incoming traffic. It is not where the
  apps connect from.
- The apps leave from 321 regional addresses, shared with other customers
  ([ADR-069](ADR-069-two-spe-workspaces-as-aci-confidential-containers.md), measured on `mvhd-neo4j-proxy`).
- [Outbound addresses may change over time](https://learn.microsoft.com/azure/container-apps/networking#ports-and-ip-addresses).
  A fixed one needs a workload profile environment in our own virtual network.
- `mvhd-env` has no virtual network, and an environment's
  [network type cannot be changed after it is created](https://learn.microsoft.com/azure/container-apps/networking#virtual-network-type).

## Decision

1. **Now: every client checks the server's certificate and name** (`scripts/azure/env.sh`,
   `PG_TLS_*`; switched service by service with `26-postgres-tls.sh`). This closes the second half of
   #442 and needs no network change.
2. **The `0.0.0.0` rule stays until the environment has a virtual network.** We do not replace it with
   an address list.
3. **The next time the environment is rebuilt, it is a workload profile environment in our own virtual
   network**, and the server gets a private endpoint. Then its public access is switched off
   (`az postgres flexible-server update --public-access disabled`), which also drops the firewall
   rules. The server and its data stay.
4. **Until then, one role per service** instead of the shared administrator, as `mvhd-dataplane`
   already has (`create-dataplane-database.sh`). A password taken from one service then opens one
   database, not all of them. A task of its own, in #442.

## Consequences

Easier: nobody in the middle can pose as the database any more, and the end state has no public
database at all.

Harder: until step 3 the server still answers any Azure address, so the password's strength and step 4
carry the risk. Step 3 rebuilds the environment: every internal host name and the public names' targets
change ([rebuild guide](../azure-deployment-guide.md)). GitHub's runners and laptops cannot reach the
database today either, so no workflow loses access; jobs inside the environment keep working.

Cost of step 3: a private endpoint is $0.01 an hour, about $7.30 a month, plus the data it carries and
$0.50 a month for the private DNS zone (Azure Retail Prices API, read 2026-12-28).

To check before step 3:

- Private endpoints exist only on [servers created after Private Link support came to the
  service](https://learn.microsoft.com/azure/postgresql/network/concepts-networking-private-link#supported-features-for-private-link);
  ours dates from 2026-10-02.
- The rights to create a virtual network and a private DNS zone in this subscription.

## Alternatives considered

- **A rule for `4.231.86.46`.** It is the incoming address; the rule would lock every service out.
- **Rules for the 321 outbound addresses.** Smaller than all of Azure, but still shared with other
  customers of the region, and one changed address stops a service without warning.
- **A NAT gateway for one fixed address.** Needs the same new environment, costs more, and leaves the
  database public.
- **A relay with a fixed address in front of the server.** One more component every sign-in depends on.
