# EDC 1.0.0 under load: bottlenecks and fixes

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-30 · [All documents](../README.md) · Previous: [Running a load test](../knowledge/runbooks/load-and-stress-test.md) · Next: [EDC 1.0 measurements](../loadtest/2026-12-edc-1-0-measurements.md)

<details open>
<summary>Contents</summary>

- [How to find a bottleneck](#how-to-find-a-bottleneck)
- [What we found and fixed](#what-we-found-and-fixed)
- [Does it stay fast?](#does-it-stay-fast)
- [What is still open](#what-is-still-open)

</details>

<!-- docs-index:end -->

Between 21 and 25 December 2026 we load-tested the hub on Azure, fixed the
slowest part, and tested again, four times over. The same test, 50 users for
15 minutes, before and after the last three fixes:

| 50 users, 15 minutes           | 23 December | 25 December |
| ------------------------------ | ----------: | ----------: |
| Slowest 5 % of API calls (p95) | over 21.2 s | over 280 ms |
| Contracts agreed               |          84 |         223 |
| Requests answered              |      12,502 |      19,375 |
| Failed requests                |           0 |           0 |

## How to find a bottleneck

1. **Put load on it.** Run `load` for the everyday mix, or `contracts-stress`
   for negotiations alone:
   `scripts/azure/run-load-test.sh load`.
2. **See what is slow.** The Grafana dashboard **Load and stress test** lists
   the response time of each endpoint.
3. **See what is busy.** The Azure row of the same dashboard shows the CPU of
   each app. An app at 100 % is the bottleneck. If nothing is busy and it is
   still slow, something is waiting.
4. **Find the wait.** Open a slow request as a trace in Tempo
   (`scripts/azure/trace-edc.sh on` for the connector). Long gaps between the
   steps mean a queue; one long step is the slow code.
5. **Change one thing and run the same test again.** Keep the change only if
   the numbers improve. The next bottleneck shows up in the same run.

## What we found and fixed

| What was slow                                                        | Why                                                                                    | Fix                                                                                                                | Result                                                                             |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| **Negotiating contracts:** at most 0.71 a second, however many users | The connector handled every negotiation step on one worker thread, on half a CPU core  | Two workers and a whole core ([ADR-120](../ADRs/ADR-120-the-control-plane-gets-a-whole-core-and-two-workers.md))   | 539 contracts instead of 367 in the same test; median time 6.5 s instead of 14.1 s |
| **The catalogue page**                                               | The query multiplied each dataset's transfers by its patients, and kept Neo4j at 100 % | Read each list on its own ([#1528](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1528))              | Median 46 ms instead of 32.7 s; Neo4j at most 22 % busy                            |
| **All pages**                                                        | The web app ran on half a CPU core                                                     | A whole core per replica ([ADR-061](../ADRs/ADR-061-the-ui-scales-out-on-whole-cores.md))                          | p95 86 ms instead of 1.46 s                                                        |
| **The task list**                                                    | Each call waited while its tasks were saved one by one                                 | Save in one statement, without waiting ([#1538](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1538)) | Median 252 ms instead of 934 ms                                                    |

Two smaller fixes helped negotiations as well: short caches for the transfer
list and the catalogue request
([#1506](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1506)),
and an index for the audit trail
([#1510](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1510)).
With them, the negotiation test reached 655 contracts.

**What did not help:** four workers. The hub stalled at 10 users, most likely
because the workers held all eight database connections.

## Does it stay fast?

Yes, at 50 users. On 30 December `soak` held them for two hours and met every
target: 177,815 requests, 95 % of the API calls answered within 234 ms, and the
last quarter of an hour as fast as the first. All 1,981 contracts were agreed,
at a median of 3.0 s. The connector's database (Postgres) ended with the CPU
credits it started with, so 50 users are about what its size carries for long
([the soak run](../loadtest/2026-12-edc-1-0-measurements.md#the-soak-run)).

## What is still open

- **A sudden jump in users.** Sticky sessions are off on Azure since 29
  December, because
  [ADR-126](../ADRs/ADR-126-the-uis-replicas-share-sign-in-state-through-the-proxys-postgres.md)
  gives the web replicas a shared store for wallet sign-ins. All six now share
  the load, but pages take 3 to 5 s in the first minute, while they start.
- **Negotiating with many users.** This is now the first limit. In `stress` on
  29 December all 769 contracts were agreed, but after a median of 33 s with
  200 users and more than 4 minutes with 400. The connector's two workers look
  like the cause; more of them need a larger database.
- **Two short bursts of dropped connections.** In `soak` on 30 December 375 of
  177,815 requests failed (0.21 %), within 15 and 10 seconds. No app restarted
  and the web app returned no error; the cause is not known.
- **More than 400 mixed users.** `stress` ran to 400 users with no failed
  request, at 167 requests a second. On 21 December it peaked at 52. At 400
  users the database behind the graph (Neo4j) and the control plane are at
  their CPU limits, and the API p95 is 1.95 s; the target is 1 s.

Every run, with its numbers and dashboard link, is in
[the full measurements](../loadtest/2026-12-edc-1-0-measurements.md).
