# ADR-126: The UI's replicas share sign-in state through the proxy's Postgres

Date: 2026-12-26

**Status:** Proposed
**Relates to:** [ADR-028](ADR-028-patient-qr-login-eudi-wallet.md) (the wallet sign-in, which flagged a durable store as open), [ADR-041](ADR-041-managed-postgres-on-azure-containerised-locally.md) (Postgres and its connection budget), [ADR-043](ADR-043-graph-access-direct-or-through-the-proxy.md) (what the UI asks the proxy for), [ADR-061](ADR-061-the-ui-scales-out-on-whole-cores.md) (the UI scales out), [ADR-067](ADR-067-a-pid-links-to-an-account-by-a-keyed-fingerprint.md) (the PID's secure hash)
**Tracks:** [#1451](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1451), [#708](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/708)

## Context

ADR-061 lets `mvhd-ui` run one to six replicas. A wallet sign-in lived in the
memory of the replica that started it, and the page polls every few seconds,
so without help most polls reached a replica that had never heard of it
(#708). The help was sticky sessions on the ingress.

They cost the scale-out. In the load runs of December 2026 the ingress kept
the test's one address on one replica: the UI grew to five replicas, and all
but one or two got no request
([measurements](../loadtest/2026-12-edc-1-0-measurements.md)). A whole core per
replica made that one replica fast. It did not make the others useful.

What the UI keeps in memory, checked for this decision:

| State                                                                             | Where                                          | Across replicas                                                                                                                                              |
| --------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Wallet sign-ins in flight                                                         | `lib/eudi-store.ts`                            | **Must be shared**                                                                                                                                           |
| Records the demonstrator makes up when the connector cannot hold them             | `lib/demo-records.ts`                          | **Must be shared**: the next page reads what the last one wrote                                                                                              |
| The transfer, task and catalogue lists, kept 5 to 30 s                            | `lib/edc/kept-reads.ts`                        | May differ, with one exception: the list read right after starting a transfer must show it, or the page does not follow it. The page now asks with `fresh=1` |
| The limit on new sandbox accounts (5 per address, 100 in all, per hour)           | `lib/account-rate-limit.ts`                    | Counts per replica, so up to six times the number. Already so for anyone who sends no cookie                                                                 |
| PIDs an account is being made for                                                 | `api/auth/eudi/register`                       | Per replica. Keycloak is asked again after the account is made, and a second one for the same PID is taken back                                              |
| CPU and memory peaks of the admin page                                            | `api/admin/components/topology`                | Each replica shows the samples it took. Cosmetic                                                                                                             |
| Tokens, the graph and page caches, the last synced task list, the database driver | `edc/client`, `azure-arm`, `server-cache`, ... | One each is right                                                                                                                                            |

Three things limit where the shared state can go:

- **Connections.** The Postgres server gives users 35 connections, and the
  `load` run peaked at 30. Six UI replicas with a pool each would use up the
  rest, and a dry pool is what stalled the hub in ADR-120's four-worker run.
- **What a sign-in holds:** for a few minutes, the verifier's transaction id, the
  account it opens, and for a new person the secure hash of their PID (ADR-067).
  Never a name or a birth date. Whoever can write "completed" into it can sign
  in as anyone.
- **Single use.** A `sid` signs in once. With several replicas that is a
  check and a write in one step, in one place.

## Decision

1. **The shared state is one small table, `ui_state`, in the task database on
   the existing Postgres.** A row is a key, a value, a version and an expiry:
   five minutes for a sign-in, a day after the last write for demo records.
   Expired rows are never returned, and are deleted every minute.
2. **The UI reaches it through the neo4j-proxy**, `GET` and `PUT
/ui-state/:key`. The proxy already has the credentials and a pool of five,
   which is ADR-043's rule 4. No new connection, no database password in the
   app that faces the internet, nothing new to wire on Azure.
3. **The proxy cannot read or forge what it keeps.** It has no caller check, so
   the UI seals every value with AES-256-GCM, under a key derived from
   `NEXTAUTH_SECRET` and bound to the row's key. The row's key is a SHA-256 of
   the `sid`. A value the UI did not seal counts as no value.
4. **A write names the version it read** and is refused if the row has moved on;
   the UI then reads again and decides again. So one request consumes a `sid`,
   one claims the right to register, and a slow poll cannot undo a sign-in.
5. **The table is `UNLOGGED`.** Its rows never enter the write-ahead log, so no
   backup and no point-in-time restore holds a sign-in. A crash of the server
   empties it, and people under way scan again.
6. **`UI_STATE_STORE=proxy` turns it on**, set by `deploy-azure.yml` and
   `05-ui.sh`. Without it the state stays in the process, which is what
   `npm run dev`, compose and CI run, with one UI each.
7. **Sticky sessions go off** in `size-ui.sh` and `05-ui.sh`. Both refuse while
   the app has no `UI_STATE_STORE=proxy`.

## Consequences

- Any replica answers any request, so replicas add capacity and a sign-in
  survives a new revision. Checked on a laptop on 2026-12-26: two production
  instances of the UI behind a round-robin without affinity, the proxy and
  Postgres 17, and a stand-in for the verifier. With the shared store 20 of 20
  wallet sign-ins worked, and of three sign-ins sent at once with one `sid`
  exactly one got a session, every time. Without it, 0 of 20: the first poll
  answered 404. The proof on Azure is a `load` run with at least two replicas
  that each take requests; it is not run yet.
- The wallet's sign-in provider is in `lib/eudi-sign-in.ts` and joins in the
  NextAuth route, because the browser bundle takes `lib/auth.ts` and cannot
  hold the store.
- A wallet sign-in now needs the proxy and Postgres. They stop off hours with
  everything else (ADR-053), when Keycloak and the verifier are down as well;
  the simulated wallet, which needed neither, stops working then too.
- When the store does not answer, a poll keeps waiting, a start answers 502, a
  sign-in is refused, and a list comes without its demo records.
- Each poll and each first page of negotiations or transfers makes one more
  small call to the proxy. The route has its own rate limit, 6,000 a minute per
  replica. The proxy runs one replica (ADR-099), so this is load to watch in
  the next run.
- Someone inside the environment who can call the proxy could overwrite a row
  whose hash they know, which ends that sign-in, or put an older sealed value
  of the same row back within its five minutes. That still opens only the
  account the `sid` was verified for.
- Rotating `NEXTAUTH_SECRET` drops sign-ins under way, as it drops sessions.
- The account limit stays per replica. If the hub ever sees abuse there, the
  same table can count.

## Alternatives considered

- **Postgres directly from the UI.** The same table without the hop, but up to
  six more pools on a server with five connections to spare, and a database
  password in the public app.
- **Neo4j**, which the UI already talks to. It holds the health graph, it was the
  ceiling in several load runs, it has no expiry of its own, and its backups
  (`24-neo4j-backup.sh`) would keep sign-in data.
- **A signed or encrypted cookie.** No store at all, but a cookie can be sent
  twice: single use is lost, and a PID's hash would sit in the browser. It would
  not carry the demo records to another person's page either.
- **Redis.** Made for this, and one more service to run, pay, patch and stop off
  hours for a few rows.
- **Keep sticky sessions.** Costs nothing, and leaves the UI at one replica for
  everyone behind one address, a hospital's network for example.
