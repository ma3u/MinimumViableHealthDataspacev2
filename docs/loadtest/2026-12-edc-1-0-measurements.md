# EDC 1.0.0 under load on Azure: every run and measurement

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-31 · [All documents](../README.md) · Previous: [EDC 1.0 under load](../developer/edc-1-0-under-load.md) · Next: [EDC sizing](../developer/edc-sizing-under-load.md)

<details>
<summary>Contents</summary>

- [What ran](#what-ran)
- [The runs](#the-runs)
  - [`stress`, step by step](#stress-step-by-step)
  - [`contracts-stress`, step by step](#contracts-stress-step-by-step)
- [Against October and November](#against-october-and-november)
- [Bottlenecks, in the order they bind](#bottlenecks-in-the-order-they-bind)
  - [1. Contract negotiation: a ceiling of 0.71 agreements per second](#1-contract-negotiation-a-ceiling-of-071-agreements-per-second)
  - [2. Neo4j at 2 vCPU](#2-neo4j-at-2-vcpu)
  - [Not bottlenecks](#not-bottlenecks)
- [Scalability: two changes, each put back](#scalability-two-changes-each-put-back)
- [ADR-120 on the live hub](#adr-120-on-the-live-hub)
  - [The catalogue query, fixed](#the-catalogue-query-fixed)
  - [The UI on whole cores](#the-ui-on-whole-cores)
  - [The task list without its store](#the-task-list-without-its-store)
  - [The spike, again](#the-spike-again)
  - [The spike with sticky sessions off](#the-spike-with-sticky-sessions-off)
  - [The stress run, again](#the-stress-run-again)
  - [The soak run](#the-soak-run)
  - [The task list, timed](#the-task-list-timed)
- [What follows](#what-follows)
- [Grafana](#grafana)
- [Reproduce](#reproduce)

</details>

<!-- docs-index:end -->

The full record behind the one-page summary, [EDC 1.0.0 under load](../developer/edc-1-0-under-load.md).

On 2026-12-21 the hub on Azure moved from EDC 1.0.0-RC9 to the final 1.0.0
release (#930). The same afternoon the whole k6 suite ran against it from
inside the Container Apps environment, followed by two scalability changes,
each measured and put back ([#1451](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1451)).
This page has the numbers, the comparison with the October and November runs,
and the bottlenecks in the order they bind.

**Result:** the hub keeps answering under load. The contract runs had no
failed request at any step, and the mixed `stress` run stayed under 1 % failed
up to 200 users, with 2.8 % at 400. What does not scale is contract negotiation:
the hub agrees at most 0.71 contracts per second at the control plane's
0.5 vCPU, and 0.96 at 1 vCPU, however many users ask. A trace on 2026-12-22
found why: the control plane handles every negotiation step of the hub on one
worker thread, EDC's default (see [the trace](#the-trace-one-worker-for-every-negotiation-step)).
At 0.5 vCPU a second worker does not lift it, because the control plane's CPU
then binds. At 1 vCPU it does: two workers reached 1.17 agreements per second
and agreed 539 contracts in the run in which the setting of the time, 0.5 vCPU
with one worker, agreed 367. Four workers stalled the hub at 10 users with the pool of 8
database connections that Azure's Postgres allows
([more workers on Azure](#more-workers-on-azure)).
In the mixed runs the
control plane is at 100 % from 50 users on. Neo4j's 2 vCPU are the next
ceiling, from about 100 users. The UI, the ceiling in October, and Postgres
both had headroom left.

**Since 2026-12-23** the control plane runs that setting, 1 vCPU with two
workers per subscriber
([ADR-120](../ADRs/ADR-120-the-control-plane-gets-a-whole-core-and-two-workers.md)).
Measured on the live hub that morning, `contracts-stress` agreed 655
contracts against 539 at the same setting the day before, with the management
API's p95 at 468 ms instead of 1.36 s and the control plane at most 61 % busy:
the transfer list and the catalogue request now come from short caches. The
mixed `load` run had no failed request either, but the catalogue page took a
median of 33 s. Its query multiplies each dataset's transfers by its patients,
and every load test adds transfers
([ADR-120 on the live hub](#adr-120-on-the-live-hub)).

**Since 2026-12-24** the catalogue query reads each list on its own
([#1528](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1528)).
The same `load` run then answered the catalogue request in a median of 46 ms
instead of 32.7 s, made 43 % more requests with none failed, and kept Neo4j at
most 22 % busy. The API p95 stayed under its 1 s target. What sets the page
times now is the UI: its sticky sessions kept the whole run on one replica
while the others got no request
([the catalogue query, fixed](#the-catalogue-query-fixed)).

**Since 2026-12-24 at 12:18 UTC** the UI runs at the size
[ADR-061](../ADRs/ADR-061-the-ui-scales-out-on-whole-cores.md) gives it, 1 vCPU
and 2 GiB per replica on a scale rule of its own. The same `load` run then
passed every k6 threshold: pages took 86 ms at the p95 instead of 1.46 s, the
API 717 ms instead of 984 ms, and the one replica that carried the run used at
most 55 % of its core ([the UI on whole cores](#the-ui-on-whole-cores)).

**Since 2026-12-25** the task list no longer waits for its store
([#1538](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1538)).
In the same `load` run `/api/tasks` took a median of 252 ms instead of 934 ms,
the API p95 fell from 717 ms to 280 ms, and 111 API calls took more than 1 s
instead of 283 ([the task list without its store](#the-task-list-without-its-store)).

**On 2026-12-29** `spike` ran again and finished with none of its 8,955
requests failed, where the run of 2026-12-21 was aborted after 2 minutes. It
still misses its latency targets while 200 users are on
([the spike, again](#the-spike-again)).

**Since 2026-12-29 at 15:44 UTC** the UI's sticky sessions are off. The same
`spike` run then reached all six UI replicas, made 40 % more requests with none
failed, and its API p95 fell from 7.13 s to 1.35 s, still over the 1 s target
([the spike with sticky sessions off](#the-spike-with-sticky-sessions-off)).

**The same evening** `stress` ran to 400 users with none of its 95,599 requests
failed, and its throughput rose with every step to 167 requests a second. It
stays inside the API, page and NLQ targets over the run. The first limit is
contract negotiation, from 200 users on; at 400 Neo4j and the control plane
reach their CPU limits ([the stress run, again](#the-stress-run-again)).

**On 2026-12-30** `soak` held 50 users for two hours and met every target,
with no slowdown from start to end. 0.21 % of its 177,815 requests failed, in
two bursts of reset connections whose cause is not known
([the soak run](#the-soak-run)).

## What ran

| Part            | Version or size                                                                                                                                                                                                                                          |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Control plane   | `mvhd-edc-controlplane:1.0.0-55e17c3070b7`, 0.5 vCPU and 1 GiB ([ADR-089](../ADRs/ADR-089-the-java-edc-apps-shrink-to-what-they-use.md)), one replica                                                                                                    |
| IdentityHub     | `1.0.0-55e17c3070b7`, 0.25 vCPU and 0.5 GiB                                                                                                                                                                                                              |
| IssuerService   | `1.0.0-55e17c3070b7`, 0.25 vCPU and 0.5 GiB                                                                                                                                                                                                              |
| Push data plane | `mvhd-edc-dataplane:1.0.0-7edeb8cae0bd` (kafka-clients 4.3.2, [#1454](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1454)); no run here streams                                                                                            |
| UI              | 0.5 vCPU and 1 GiB per replica, 1 to 6 replicas on Container Apps' default HTTP rule; since 2026-12-24 at 12:18 UTC [ADR-061](../ADRs/ADR-061-the-ui-scales-out-on-whole-cores.md)'s size, 1 vCPU and 2 GiB on the `http-concurrency` rule at 15 (below) |
| Neo4j           | 2 vCPU, 4 GiB ([ADR-056](../ADRs/ADR-056-neo4j-grows-to-2-vcpu-and-4-gib.md))                                                                                                                                                                            |
| Postgres        | Flexible Server `mvhd-pg-b53a0449`, Burstable B1ms ([ADR-041](../ADRs/ADR-041-managed-postgres-on-azure-containerised-locally.md))                                                                                                                       |
| Runner          | k6 2.3.0 as the job `mvhd-load-test` inside the environment, image `mvhd-k6:cebe70bd`, `mvhd-k6:20bce334` from 2026-12-22 on; 2 vCPU and 4 GiB, 4 vCPU and 8 GiB for `stress`, `spike` and `contracts-stress`, so k6 is never what limits a run          |

The UI row is what Azure ran, checked on 2026-12-23: ADR-061 and `env.sh`
give the UI 1 vCPU, 2 GiB and a scale rule of its own, but every revision kept
on Azure, back to 2026-12-10, had run 0.5 vCPU and 1 GiB with the default
rule. Every run on this page up to `20261224-1004` had that size.
`size-ui.sh` applied ADR-061 on 2026-12-24 at 12:18 UTC (revision
`mvhd-ui--0001381`), and the size stays: a deploy sets only the UI's image
and environment ([`deploy-azure.yml`](../../.github/workflows/deploy-azure.yml)),
and the off-hours stop and start only its replica range and offline flag
([`offhours.sh`](../../scripts/azure/offhours.sh)).

The dependency bumps merged the same day in
[#1448](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1448)
(OpenTelemetry 1.69.1, Jackson 3.3.1, Nimbus 10.11.1, DataPlane SDK 1.4.0)
were not yet in the three EDC images measured here.

`contracts-stress` is new with this page: the negotiate journey alone, stepped
at 5, 10, 20 and 40 users for three minutes each, so that the EDC and not the
UI pages carries the load. Each user is PharmaCo Research AG negotiating
AlphaKlinik Berlin's offer, waiting for the agreement and transferring on it
(`contractJourney()` in [`load-tests/platform.js`](../../load-tests/platform.js)).

## The runs

Times are UTC. Every run name opens the **Load and stress test** dashboard on
its window (sign-in on Grafana, see [Grafana](#grafana)).

| Run                                                                                                                                                                                           | Users      | Requests        | Failed | API p95 | Agreements, p50 / p95                | k6 thresholds                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------- | ------ | ------- | ------------------------------------ | -------------------------------------- |
| [`20261221-1501-smoke-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261221-1501-smoke-aca&from=1797865260000&to=1797865500000)                       | 1          | 30              | 0.00 % | 23 ms   |                                      | held                                   |
| [`20261221-1506-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261221-1506-contracts-aca&from=1797865560000&to=1797865920000)               | 1 to 10    | 490 (2.3/s)     | 0.00 % | 1.06 s  | 3.3 s / 11.4 s                       | API p95 over 1 s                       |
| [`20261221-1513-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261221-1513-load-aca&from=1797865920000&to=1797867000000)                         | 50, 15 min | 15,582 (17.1/s) | 0.08 % | 3.98 s  | 11 of 75 within 60 s; 6.3 s / 44.9 s | API p95, checks                        |
| [`20261221-1537-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261221-1537-stress-aca&from=1797867420000&to=1797868800000)                     | 50 to 400  | 42,533 (39/s)   | 1.00 % | 13.2 s  | none from 100 users on               | API, NLQ, failures (abort on failures) |
| [`20261221-1602-contracts-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261221-1602-contracts-stress-aca&from=1797868920000&to=1797870060000) | 5 to 40    | 5,845 (5.8/s)   | 0.00 % | 1.28 s  | 645 agreed; 19.2 s / 52.0 s          | API p95                                |
| [`20261221-1623-spike-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261221-1623-spike-aca&from=1797870180000&to=1797870420000)                       | 10 to 200  | 2,694 (41/s)    | 1.11 % | 9.71 s  |                                      | aborted after 2 min on failures        |

`stress` ran with `ABORT_ON=failures`, which stops it only when requests fail,
as the October runs did. Without it the API latency threshold ended the first
attempt (`20261221-1531-stress-aca`) at 25 users with nothing failed.

### `stress`, step by step

From Grafana's Prometheus, the last three minutes of each step:

| Users | req/s | Failed | Page p95 | API p95 | NLQ p95 |
| ----: | ----: | -----: | -------: | ------: | ------: |
|    50 |  19.8 | 0.12 % |    91 ms |  4.38 s |  276 ms |
|   100 |  33.2 | 0.73 % |    32 ms | 10.59 s |  812 ms |
|   200 |  52.2 | 0.36 % |    31 ms | 35.00 s |  4.79 s |
|   400 |  33.6 | 2.78 % |    77 ms | 27.15 s | 40.26 s |

Throughput peaks at 200 users and falls at 400. The pages, served by the UI from
its own state, stay under 100 ms throughout: the UI is no longer the ceiling.
The API and NLQ answers wait on the control plane and Neo4j.

![The Load and stress test dashboard for 20261221-1537-stress-aca: virtual users climbing from 50 to 400, requests a second peaking at 68.5 and falling at 400 users, 1.01 % failed requests, the worst check at 73.6 %; the p95 by kind rising to 40.5 seconds for NLQ and 31.0 seconds for the API while the pages stay under 300 ms](../developer/img/edc-1-0-stress-client.jpg)

![The Azure row of the same run: the control plane at 100 % of its 0.5 vCPU from 15:41 and Neo4j at 103 % of its 2 vCPU from 15:46, the UI no higher than 49 %; the control plane's memory rising to 73 %; the UI scaled to six replicas; no restarts; Postgres CPU at most 25.5 %](../developer/img/edc-1-0-stress-azure.jpg)

### `contracts-stress`, step by step

| Users | req/s | API p95 | Agreement p95 | Agreements in 3 min | per second |
| ----: | ----: | ------: | ------------: | ------------------: | ---------: |
|     5 |   2.9 |  533 ms |         3.4 s |                  86 |       0.48 |
|    10 |   5.1 |  802 ms |        11.1 s |                 127 |       0.71 |
|    20 |   6.6 |  1.18 s |        20.7 s |                 127 |       0.71 |
|    40 |   9.1 |  2.86 s |        53.2 s |                 127 |       0.71 |

From 10 users on the hub agrees exactly 127 contracts every three minutes,
whatever the number of users. More users only make the queue longer, and the
agreement time grows with it. No request failed.

![The Load and stress test dashboard for 20261221-1602-contracts-stress-aca at 0.5 vCPU: virtual users stepping 5, 10, 20, 40, requests a second rising only to 8.7, no failed request, 645 iterations; the API p95 rising to 2.67 seconds and the p99 of all requests to 3.13 seconds at 40 users](../developer/img/edc-1-0-contracts-stress-client.jpg)

![The Azure row of the same run: the control plane's CPU climbing step by step to 88 % of its 0.5 vCPU, the IdentityHub at most 38 %, Neo4j at most 20 %; memory flat; no restarts](../developer/img/edc-1-0-contracts-stress-azure.jpg)

## Against October and November

| Scenario    | Then                                                                                            | EDC 1.0.0, 2026-12-21                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `contracts` | 2026-11-11 (RC5): 559 requests, 0 failed, API p95 775 ms without transfers, 1.37 to 1.58 s with | 490 requests, 0 failed, API p95 1.06 s with transfers                                         |
| agreements  | 2026-11-11 evening: p50 / p95 6.7 / 14.8 s (cold), 6.2 / 19.6 s (warm)                          | 3.3 / 11.4 s                                                                                  |
| `load`      | 2026-10-06: 19,509 requests (21.5/s), 0 failed, API p95 155 ms                                  | 15,582 (17.1/s), 0.08 % failed, API p95 3.98 s                                                |
| `stress`    | 2026-10-06: 81,518 requests (63.6/s), 0 failed at 400 users, API p95 3.53 s; ceiling the UI     | 42,533 (39/s), 1.00 % failed; peak 52 req/s at 200 users; ceiling the control plane and Neo4j |

The `contracts` journey got faster: agreements at half the November time, which
is the NATS fetch of one task at a time
([fewer-hops-rollout](../knowledge/runbooks/fewer-hops-rollout.md#the-waits-between-the-steps-measured-on-compose-2026-12-19))
and 1.0.0's quicker retry of a task not yet stored
([eclipse-edc/Connector#6382](https://github.com/eclipse-edc/Connector/pull/6382)).

`load` and `stress` look worse, and are not the same test as in October. Then,
the EDC pages did no real work: the UI called the management API at a wrong
address and got 404s ([load test index](README.md), 2026-10-06
evening). Today every EDC page reads the connector, and the researcher persona
negotiates and transfers in the mix. These are the first `load` and `stress`
runs in which the data space itself is under load, and the drop is that work.

## Bottlenecks, in the order they bind

### 1. Contract negotiation: a ceiling of 0.71 agreements per second

From 10 users on, `contracts-stress` agrees exactly 127 contracts every three
minutes, and the agreement time grows with the queue: p95 3.4 s at 5 users,
53 s at 40. The control plane sits at about 75 % of its 0.5 vCPU meanwhile.
Doubling its CPU raises the ceiling to 0.96 per second and leaves the control
plane at half its new core (see [Scalability](#scalability-two-changes-each-put-back)).
So CPU is part of it but not all: something else on the path of a negotiation
also takes one step at a time. It is not the NATS fetch of one task at a time
(`edc.nats.cn.subscriber.batch-size=1`): with EDC's default fetch the ceiling
went down, not up. The trace below found the serial step: one worker.

#### The trace: one worker for every negotiation step

On 2026-12-22 `contracts-stress` ran again (`TIME_SCALE=0.6`, testid
`20261222-1132-contracts-stress-aca`) with the OpenTelemetry agent on in the
three EDC apps (`trace-edc.sh on`) and the IdentityHub doubled to 0.5 vCPU and
1 GiB. Both were put back afterwards. Each negotiation is one trace in Tempo.
The time of each trace splits into the work of its steps
(`NegotiationProcessorsImpl.process*` and the management API call) and the
time between them:

| Users | Negotiation, median | Work of its steps | Waiting between steps | Longest single wait |
| ----: | ------------------: | ----------------: | --------------------: | ------------------: |
|     5 |              20.2 s |             5.1 s |                15.1 s |               5.1 s |
|    10 |              14.0 s |             1.9 s |                12.2 s |               3.2 s |
|    20 |              36.4 s |             2.5 s |                33.9 s |               6.5 s |
|    40 |              50.8 s |             3.5 s |                47.3 s |              14.4 s |

(Medians of 12 finished negotiations per step.) The work stays at 2 to 5 s.
The waiting grows with the number of users, so the time goes to a queue, not
to any one hop. Inside the steps nothing is slow: the IdentityHub answers
`/api/sts/token` in 55 ms and each presentation query in 84 to 100 ms, and it
used at most 13 % of a core, a quarter of its 0.5 vCPU. A bigger IdentityHub
changes nothing.

The queue is the control plane's NATS subscriber. In EDC 1.0.0 it handles the
negotiation tasks it fetches with a pool of `edc.nats.cn.subscriber.workers`
threads, and that is **1** by default
([`NatsContractNegotiationSubscriberExtension.java`](https://github.com/eclipse-edc/Connector/blob/v1.0.0/extensions/control-plane/tasks/nats/subscriber/negotiation-tasks-subscriber-nats/src/main/java/org/eclipse/edc/virtual/controlplane/contract/negotiation/subscriber/NatsContractNegotiationSubscriberExtension.java#L152)).
A task holds its worker while it waits for the counter-party's DSP answer,
inside its transaction. EDC's own decision record names this head-of-line
blocking and adds the pool for it
([nats-subscriber-worker-pool](https://github.com/eclipse-edc/Connector/blob/v1.0.0/docs/developer/decision-records/2026-10-20-nats-subscriber-worker-pool/README.md)).
The hub sets `batch-size` and `prefetch` but not `workers`, so every step of
every negotiation on the hub runs one after the other. That fits all the
numbers:

- the ceiling is one over the work per negotiation: 0.71 per second is 1.4 s
  of serial work, and with the agent's overhead on the same 0.5 vCPU the work
  grew to 2 to 3.5 s and the rate fell to 0.36 to 0.39 per second (0.69 to
  0.75 without the agent, run 1602), with no agreement within 60 s at 40 users;
- more CPU makes each step faster, so 1 vCPU gives 0.96 per second, and the
  control plane still uses only half of it: one thread at a time;
- a bigger fetch batch cannot help, because the fetched tasks still wait for
  the one worker.

#### More workers on Azure

On 2026-12-22 the same `contracts-stress` (`TIME_SCALE=0.6`, 11.75 minutes, the
same steps of 5 to 40 users) ran six times on Azure, with the control plane's
pool of 8 database connections
([`04-edc-services.sh`](../../scripts/azure/04-edc-services.sh), which keeps it
at 8 because the B1ms Flexible Server gives users 35 connections, and `load`
peaked at 34). The worker count was set per subscriber, for negotiations and
for transfers alike, and the control plane ran at 0.5 vCPU, then at 1 vCPU
(`EDC_CP_CPU=1.0 EDC_CP_MEMORY=2Gi size-edc.sh mvhd-controlplane`). From 15:23
UTC `ehds.mabu.red`, which k6 calls, went through a new TLS proxy, so the
1-worker run at 0.5 vCPU was repeated behind it:

| Run (`20261222-…-contracts-stress-aca`) | Control plane | Workers | Through the proxy | Agreed | Agreement p50 / p95 | API p95 | Control plane CPU, of its size | Postgres connections, peak |
| --------------------------------------- | ------------- | ------: | :---------------: | -----: | ------------------: | ------: | -----------------------------: | -------------------------: |
| `1336`                                  | 0.5 vCPU      |       1 |        no         |    341 |       15.7 / 54.8 s |  2.54 s |                     up to 91 % |                         26 |
| `1554`                                  | 0.5 vCPU      |       1 |        yes        |    367 |       14.1 / 49.4 s |  1.32 s |                     up to 80 % |                         27 |
| `1515`                                  | 0.5 vCPU      |       2 |        yes        |    380 |       10.8 / 46.3 s |  3.71 s |                     up to 95 % |                         31 |
| `1356`, stopped after 5 min             | 0.5 vCPU      |       4 |        no         |     75 |                   - |       - |                     64 to 74 % |                         27 |
| `1658`                                  | 1 vCPU        |       1 |        yes        |    463 |        9.4 / 31.2 s |  0.67 s |                     up to 50 % |                         25 |
| `1843`                                  | 1 vCPU        |       2 |        yes        |    539 |        6.5 / 21.7 s |  1.36 s |                     up to 86 % |                         30 |

The agreement times are the connector's, from its callback events
([how they were measured](#how-the-agreement-times-were-measured)). k6's own,
rounded up to the points at which it asks, put both one-worker runs at 0.5 vCPU
at 19.3 s.

**At 0.5 vCPU a second worker does not raise the ceiling measurably.** It
agreed 380 against 367 for one worker behind the same proxy, and the two
one-worker runs differ by more than that (341 and 367). It shortens a
negotiation, a median of 10.8 s against 14.1 s, but the control plane's CPU
goes to 95 % of its 0.5 vCPU and the management API slows, p95 3.7 s against
1.3 s.

**At 1 vCPU it does.** Two workers agreed 539 against 463 for one, 16 % more,
at about 1.17 per second from 20 users on against 0.97 to 1.03, with the median
at 6.5 s against 9.4 s and no failed request. With one worker the control plane
used at most half its 1 vCPU, the one thread at a time of
[the trace](#the-trace-one-worker-for-every-negotiation-step); with two it used
up to 86 %. The management API's p95 rose from 0.7 s to 1.4 s, and Postgres
peaked at 30 of its 35 connections. It is one run each, and the two one-worker
runs at 0.5 vCPU differed by 8 %, so the gain is real but not precise.
Against the setting of the time, 0.5 vCPU and one worker, 1 vCPU and two
workers agreed 47 % more in the same run (539 against 367) and cut the median
from 14.1 s to 6.5 s. ADR-120 made it the hub's setting; how it did on the live
hub is in [ADR-120 on the live hub](#adr-120-on-the-live-hub).

**Four workers stalled the hub.** With 4 for negotiations and 4 for transfers
(`-Dedc.nats.cn.subscriber.workers=4`, `…tp…=4`) agreements stopped at 10
users, the management API stopped answering (the UI logged 19 timeouts on the
negotiation, catalogue and transfer calls) and six status polls came back 502,
which ended the run. The control plane's CPU stayed at 64 to 74 %: it was
waiting, not working. After each test the control plane went back to 1 worker and
0.5 vCPU (now revision `0000232`) and a short `contracts` run agreed every
negotiation again.

The likely cause is the one EDC's decision record warns about: each worker
holds a database connection for the whole task, including the DSP call to the
counter-party. On this hub consumer and provider are participant contexts of
the same control plane, so answering that call needs a connection from the same
pool. Eight workers can hold all eight connections, and then neither the
provider side nor the management API gets one. EDC does not report the pool's
own use, so this is the explanation that fits, not a measurement: the server
had connections to spare while the control plane waited. Two workers per
subscriber hold at most four of the eight, which is why they do not stall. More than
that needs a pool larger than the workers of both subscribers together, and on
Azure more Postgres connections than B1ms has.

In the mixed `load` and `stress` runs the control plane is at 100 % of its
0.5 vCPU from 50 users on, and every page that reads the connector slows
together: in `load`, the catalogue request p95 17.6 s, `/api/tasks` 13 s,
`/api/transfers` 8.7 s. `/api/tasks` adds to it by design: each call asks the
management API for the negotiations and transfers of every participant
([`ui/src/app/api/tasks/route.ts`](../../ui/src/app/api/tasks/route.ts)). In
`load` only 11 of 75 negotiations agreed within 60 s.

#### How the agreement times were measured

k6 asks for a negotiation's state 1, 3, 6, 11, 19, 27 s and so on after
starting it (`POLL_WAITS_S` in
[`load-tests/platform.js`](../../load-tests/platform.js)), so its agreement
times are rounded up to those points: both one-worker runs at 0.5 vCPU have a
k6 median of 19.3 s, the two-worker run 11.7 s. The table above uses the
connector's callback events instead, which the audit trail records for every
state of a negotiation (`/audit/chains/dsp/negotiation-timings`, which
Grafana's EDC dashboard reads). Each record keeps the time at which the
connector reported the event (`edcEventAt`, the `at` of EDC's event envelope,
[ADR-111](../ADRs/ADR-111-fewer-hops-per-negotiation-on-azure.md)), and the
timings are taken from it, so they are the connector's own times, to the
millisecond.

Under load the trail records late, which changes which records a reading
finds, not their times. Each callback is a hash-chain append of about 130 ms
([`dsp-audit.ts`](../../services/neo4j-proxy/src/routes/dsp-audit.ts)); in the
1 vCPU, two-worker run the proxy took at most about 650 a minute, with one
replica or two, and it was still receiving that run's callbacks three minutes
after the run ended. A reading selects records by when they were written, so
one made right after a run, or with a `to` at its end, leaves the last
negotiations open or out. Read a few minutes later, with a `to` a few minutes
past the end, the finalized counts were k6's agreed counts (two more in
`1336`).

[#1510](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1510)
took the lookup that made an append slow: the proxy now finds a callback it
has already recorded through an index on the chain and the EDC event id. On
2026-12-23, in `contracts-stress` at the same setting as `1843`, an append took
30 to 70 ms at the median, the proxy took up to 1,208 callbacks a minute,
none refused or failed, and the callbacks ended in the minute in which k6 did
([ADR-120 on the live hub](#adr-120-on-the-live-hub)).

The negotiate page does not wait for the trail. It asks for the negotiation
every 3 s for two minutes, and the live stream, which the proxy publishes after
the append, only makes it ask sooner
([`page.tsx`](../../ui/src/app/negotiate/page.tsx)). Under load the stream comes
late, so the page shows an agreement at its next poll rather than the moment it
happens.

### 2. Neo4j at 2 vCPU

Neo4j reaches 100 % of its 2 vCPU from about 100 users in `stress`, and within
seconds in `spike`, which failed 30 of 2,694 requests: the 24 that reached
Prometheus before the abort were all `GET /api/catalog` timing out. NLQ, fast until 100 users (p95 under 1 s), took 4.8 s at 200
and 40 s at 400. Its memory stayed at 75 % of 4 GiB, so this is CPU, not the
heap that bound it in October.

### Not bottlenecks

The highest one-minute values over all six runs (Azure Monitor):

| App                                                                | CPU peak, share of its size                     | Memory peak  |
| ------------------------------------------------------------------ | ----------------------------------------------- | ------------ |
| `mvhd-ui` (6 replicas of 1 vCPU)                                   | 65 %                                            | 21 %         |
| Postgres B1ms                                                      | 41 %, 34 connections, burst credits at about 80 | 60 %         |
| `mvhd-identityhub` (0.25 vCPU)                                     | 39 %                                            | 42 %         |
| `mvhd-neo4j-proxy`                                                 | 26 %                                            | 13 %         |
| `mvhd-nats`                                                        | 10 %                                            | 6 %          |
| `mvhd-vault`, `mvhd-keycloak`, `mvhd-issuerservice`, `mvhd-siglet` | 10 % or less                                    | 34 % or less |

No app restarted in any run.

## Scalability: two changes, each put back

Both on the control plane, one after the other, each with a run, then put back
with `scripts/azure/size-edc.sh mvhd-controlplane` and the four fetch keys
(revision `mvhd-controlplane--0000222`, 0.5 vCPU and 1 GiB, checked with a
short `contracts` run in which every negotiation agreed). The IdentityHub and
the UI replicas were left alone: neither came near its size in the baseline.

**A. The control plane at 1 vCPU and 2 GiB** (`EDC_CP_CPU=1.0 EDC_CP_MEMORY=2Gi
size-edc.sh mvhd-controlplane`, revision `0000219`).

| Run                                                                                                                                                                                           | Requests        | Failed | API p95 | Agreements                                                                | Control plane CPU peak |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------ | ------- | ------------------------------------------------------------------------- | ---------------------- |
| [`20261221-1628-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261221-1628-load-aca&from=1797870480000&to=1797871560000)                         | 16,495 (18.0/s) | 0.00 % | 4.53 s  | 143, all within 60 s; p50 / p95 6.2 / 19.3 s                              | 94 % of 1 vCPU         |
| [`20261221-1645-contracts-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261221-1645-contracts-stress-aca&from=1797871500000&to=1797872640000) | 6,701 (6.7/s)   | 0.00 % | 448 ms  | 0.52, 0.89, 0.96, 0.96 per s at 5 to 40 users; p95 3.1, 6.1, 20.6, 37.9 s | 49 % of 1 vCPU         |

In `load` the negotiations now finish (143 agreed instead of 11 of 75), and
`contracts-stress` holds every k6 threshold. The API p95 of `load` did not
drop: it is set now by the pages that read Neo4j, `/api/tasks` (9.3 s) and
`/api/catalog` (8.1 s), with Neo4j at 94 %, because more requests got through.

![The Load and stress test dashboard for 20261221-1645-contracts-stress-aca with the control plane at 1 vCPU: the same steps of 5 to 40 users, no failed request, 811 iterations against 645 at 0.5 vCPU, the worst check at 99.7 %; the API p95 at most 589 ms and the p99 of all requests 753 ms](../developer/img/edc-1-0-contracts-stress-1vcpu-client.jpg)

![The Azure row of the same run: the control plane at most 49 % of 1 vCPU, the IdentityHub at 41 %, Neo4j at 30 %; no restarts](../developer/img/edc-1-0-contracts-stress-1vcpu-azure.jpg)

**B. On top of A, EDC's default NATS fetch** (the four
`edc.nats.{cn,tp}.subscriber.{batch-size,prefetch}` keys removed, revision
`0000220`). Shortened to 60 % (`TIME_SCALE=0.6`, 1.8 minutes per step) to end
before the off-hours stop.

| Run                                                                                                                                                                                           | Requests      | Failed | API p95 | Agreements per second, 5 to 40 users | Agreement p95, 5 to 40 users |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------ | ------- | ------------------------------------ | ---------------------------- |
| [`20261221-1733-contracts-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261221-1733-contracts-stress-aca&from=1797874380000&to=1797875160000) | 3,485 (5.6/s) | 0.00 % | 490 ms  | 0.38, 0.57, 0.64, 0.67               | 6.6, 11.3, 29.0, 53.6 s      |

Worse than A at every step, on throughput and on agreement time. The fetch of
one task at a time is right for both, and stays.

**Horizontal:** a second control plane replica was not tried. The control
plane runs one replica by design (`scripts/azure/04-edc-services.sh`), it
reads its task streams with a NATS pull consumer, and
[ADR-084](../ADRs/ADR-084-the-control-plane-restarts-when-its-nats-task-streams-are-gone.md)
records how fragile those streams are on Azure. Whether two replicas share
the work safely needs its own test on compose first.

## ADR-120 on the live hub

[ADR-120](../ADRs/ADR-120-the-control-plane-gets-a-whole-core-and-two-workers.md)
makes the best setting measured above the hub's own: the control plane at
1 vCPU and 2 GiB, with two NATS workers per subscriber. On 2026-12-23 at
07:28 UTC `scripts/azure/size-edc.sh mvhd-controlplane` applied it (revision
`mvhd-controlplane--0000233`, healthy about a minute later), and it stays.
Three runs followed, one at a time, while deploys waited
([ADR-092](../ADRs/ADR-092-the-deploy-hold-reads-signals-the-deploy-job-can-read.md)).
Four changes had reached the hub since the runs above:

- [#1506](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1506):
  short caches for the transfer list and the catalogue request;
- [#1510](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1510):
  an index on the EDC event id, so a callback no longer reads the whole audit
  trail;
- [#1513](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1513):
  the negotiate page uses a valid agreement the researcher already holds
  instead of negotiating again; k6 negotiates through the API directly, so no
  run here uses it;
- [#1515](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1515):
  the task list keeps each context's negotiations and transfers for 5 s.

| Run                                                                                                                                                                                           | Requests        | Failed | API p95 | Agreed     | Agreement p50 / p95 | Control plane CPU, of 1 vCPU | Postgres connections, peak | Before                                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------ | ------- | ---------- | ------------------- | ---------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------- |
| [`20261223-0744-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0744-contracts-aca&from=1798011840000&to=1798012200000)               | 560 (2.6/s)     | 0.00 % | 475 ms  | 87 of 87   | 2.1 / 3.2 s         | up to 48 %                   | 25                         | `20261221-1506` at 0.5 vCPU: API p95 1.06 s, agreements 3.3 / 11.4 s by k6's clock                          |
| [`20261223-0750-contracts-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0750-contracts-stress-aca&from=1798012200000&to=1798013040000) | 5,017 (8.2/s)   | 0.00 % | 468 ms  | 655 of 655 | 5.4 / 16.9 s        | up to 61 %                   | 29                         | `20261222-1843`, the same setting: 539 agreed, 6.5 / 21.7 s, API p95 1.36 s, CPU up to 86 %, 30 connections |
| [`20261223-0804-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0804-load-aca&from=1798013040000&to=1798014120000)                         | 12,502 (13.7/s) | 0.00 % | 21.2 s  | 84 of 84   | 1.5 / 2.3 s         | up to 25 %                   | 28                         | `20261221-1628` at 1 vCPU and one worker: 16,495 requests, API p95 4.53 s, 143 agreed                       |

The agreement times are the connector's
([how they were measured](#how-the-agreement-times-were-measured)), read for
each run's own window a few minutes after it ended. `contracts-stress` ran with
`TIME_SCALE=0.6`, as on 2026-12-22.

**`contracts-stress`: 22 % more agreements than the day before at the same
setting, on less CPU.** `20261222-1843` ran the control plane exactly as
ADR-120 does and agreed 539; this run agreed 655, with the connector's median
at 5.4 s instead of 6.5 s and its p95 at 16.9 s instead of 21.7 s. The
management API's p95 fell from 1.36 s to 468 ms, and the control plane used at
most 61 % of its core instead of 86 %. The setting did not change; the work
around negotiation did. In `1843` the transfer list and the catalogue request
took 451 s and 264 s of request time against 192 s for starting negotiations;
here they took 89 s and 24 s against 148 s, with the catalogue request
answered from #1506's cache at a median of 12 ms. One run each, as before.

**At 40 users the connector's callbacks come late.** Up to 20 users the trail
recorded a callback a median of 0.3 s or less after the connector's event. In
the last two minutes, at 40 users, that median rose to 8 s and then 21 s, while
the proxy still answered each callback in 33 to 69 ms at the median, so the
callbacks left the connector late. Two workers busy with negotiation steps
would explain it; the control plane's CPU, at 61 %, does not. The callbacks
still ended in the minute in which k6 did.

**`load`: no request failed and the negotiations are fast, but the catalogue
page is twelve times slower.** All 84 negotiations agreed, at a median of 1.5 s, and
`/api/tasks` (p95 2.2 s against 9.2 s), the transfer list (0.7 s against
3.3 s) and the catalogue request (0.3 s against 2.5 s) were faster than in
`1628`. The control plane used at most a quarter of its core. The API p95 of
21.2 s comes from one request: `GET /api/catalog`,
with a median of 32.7 s and a p95 of 41.1 s against 2.6 s and 8.1 s, 12,411 of
the run's request seconds. The run crossed two of k6's thresholds, both on
time: the API p95, and the checks, of which 95.69 % passed where 99 % must,
every failure being `api under 1000 ms` (1,073 of 7,139 API calls). Neo4j was at 100 % of its 2 vCPU from the third
minute to the end, and `/api/overview` and `/api/analytics`, which read it too,
slowed with it. Users waiting on the catalogue made fewer requests, 12,502
against 16,495, and reached 84 negotiations against 143. The audit trail kept
up: an append took about 115 ms at the median with Neo4j that busy, and no
callback was more than 2 s behind.

**Why the catalogue slows: the transfers of every load test.** The same `load`
run measured the catalogue at a median of 0.54 s on 2026-12-21 at 15:13 UTC,
2.6 s at 16:28 and 32.7 s on 2026-12-23. All three ran the same query on the
same Neo4j: the catalogue's GET query
([`route.ts`](../../ui/src/app/api/catalog/route.ts)) last changed on
2026-12-19, and Neo4j has kept its revision since before the first of them.
What was merged since
([#1482](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1482),
[#1488](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1488),
[#1492](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1492),
[#1520](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1520))
changed the catalogue page, the proxy's serialiser and a separate route for
the quality score, not this query. What changed is the data it reads. The query matches
each dataset's providers, consumers, FHIR patients, transfers and access body
in one row set and collects them at the end, so a dataset has one row for each
combination of them. Every permitted transfer adds a `DataTransfer` node with a
`TRANSFERS` link to its dataset
([`permit-gate.ts`](../../ui/src/lib/permit-gate.ts)), one per k6 contract
journey, so a dataset's rows grow with its transfers times its patients, and
the Synthea dataset links every patient
([`register-fhir-dataset-hdcatap.cypher`](../../neo4j/register-fhir-dataset-hdcatap.cypher)).
The list of variables in the same `RETURN` is built for each of those rows.
Reading each list on its
own (`COLLECT { … }`) keeps a dataset at one row;
[#1528](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1528)
made that change ([below](#the-catalogue-query-fixed)).

### The catalogue query, fixed

[#1528](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1528)
reads a dataset's providers, consumers and transfers each on its own
(`COLLECT { … }`) and counts the patients linked to it (`COUNT { … }`), so a
dataset is one row however many transfers it has; the page shows that count as
"FHIR Patients: n linked". It reached the hub on 2026-12-23 at 16:14 UTC, and
`load` ran again the next morning at the same setting, while deploys waited:

| Run                                                                                                                                                                   | Requests        | Failed | API p95 | Page p95 | `GET /api/catalog`, p50 / p95  | Agreed     | Neo4j CPU, of 2 vCPU | k6 thresholds   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------ | ------- | -------- | ------------------------------ | ---------- | -------------------- | --------------- |
| [`20261223-0804-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0804-load-aca&from=1798013040000&to=1798014120000) | 12,502 (13.7/s) | 0.00 % | 21.2 s  | 379 ms   | 32.7 s / 41.1 s, 412 requests  | 84 of 84   | 100 % from minute 3  | API p95, checks |
| [`20261224-1004-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261224-1004-load-aca&from=1798106640000&to=1798107720000) | 17,819 (19.6/s) | 0.00 % | 984 ms  | 1.46 s   | 46 ms / 705 ms, 1,211 requests | 198 of 198 | at most 22 %         | checks          |

**The catalogue request is 700 times faster at the median.** It took 193 s of
the run's request time instead of 12,411 s. Neo4j, which the old query held at
100 % of its 2 vCPU from the third minute, used at most 438 mC. With nobody
waiting on the catalogue, the same 50 users made 43 % more requests and agreed
198 contracts instead of 84, at a connector median of 1.95 s (p95 4.74 s,
against 1.55 s and 2.34 s). `/api/overview` (0.24 s and 1.08 s against 2.1 s and
3.1 s) and `/api/analytics` (0.12 s and 0.67 s against 1.16 s and 1.84 s),
which read Neo4j too, recovered with it. k6 crossed one threshold, the checks,
at 98.31 % where 99 % must pass: 464 of 9,548 API calls took more than 1 s,
about 350 of them `/api/tasks` (median 1.1 s), and 132 of 7,288 pages more
than 2 s.

**One UI replica carries the run.** Pages, at a p95 of 379 ms the day before,
took 1.46 s. The UI scaled out to four replicas, and six in the last minute,
but each minute one replica served the requests: the first replica the 2,633
up to 10:09 UTC and from 10:20 on, a second one the 15,204 in between, at up to
428 mC of its 500 mC, and the other replicas none (Azure Monitor's `Requests`
by `podName`). `size-ui.sh` turns sticky sessions on, because an EUDI Wallet
sign-in lives in one replica's memory
([gotchas, 2026-10-28](../gotchas.md#2026-10-28-the-wallet-sign-in-expired-at-once-on-six-ui-replicas)),
and the ingress keeps an address, not a session, on one replica: on
2026-12-24, with five replicas running, eight new connections from one address
got the same `acaAffinity` cookie, also with eight different user agents. k6
runs in one container, so to the ingress its 50 users are one client, and they
moved together, at 10:09 and at 10:20, as replicas were added. `20261223-0804`
was no different: one replica served 12,304 of its requests, a second 229. A
run from one runner measures one UI replica, however far the UI scales, and
users behind one network address, a hospital's for example, would share one
replica the same way.

### The UI on whole cores

`size-ui.sh` gave `mvhd-ui` the size
[ADR-061](../ADRs/ADR-061-the-ui-scales-out-on-whole-cores.md) gives it on
2026-12-24 at 12:18 UTC: 1 vCPU and 2 GiB per replica, 1 to 6 replicas, added
on the `http-concurrency` rule at 15 requests in flight. Sticky sessions stay
on. `load` ran again at 12:26 UTC with the same k6 image, everything else as in
the morning run, while deploys waited:

| Run                                                                                                                                                                   | Requests        | Failed | API p95 | Page p95 | NLQ p95 | UI replica CPU, at most | Agreed, connector p50 / p95 | k6 thresholds |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------ | ------- | -------- | ------- | ----------------------- | --------------------------- | ------------- |
| [`20261224-1004-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261224-1004-load-aca&from=1798106640000&to=1798107720000) | 17,819 (19.6/s) | 0.00 % | 984 ms  | 1.46 s   | 818 ms  | 86 % of 0.5 vCPU        | 198 of 198, 1.95 / 4.74 s   | checks        |
| [`20261224-1225-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261224-1225-load-aca&from=1798115100000&to=1798116180000) | 19,220 (21.2/s) | 0.00 % | 717 ms  | 86 ms    | 224 ms  | 55 % of 1 vCPU          | 214 of 214, 1.58 / 2.43 s   | none crossed  |

**Pages are 17 times faster at the p95.** At 0.5 vCPU the replica that carried
the run gave its one Node process half a core, and 132 pages took more than
2 s. On a whole core none did: the page p95 fell from 1.46 s to 86 ms and the
p99 from 2.25 s to 423 ms. The API p95 fell from 984 ms to 717 ms and the NLQ
p95 from 818 ms to 224 ms; `/api/overview`, `/api/analytics` and
`/api/catalog` answered at a p95 of 290 ms, 226 ms and 73 ms. The same 50
users made 8 % more requests and agreed 214 contracts instead of 198. The
connector's own times fell too, at the same control plane setting; this run
does not show why. Neo4j used at most 17 % of its 2 vCPU.

**`/api/tasks` is the one slow route left.** The checks passed at 99.25 %: 283
of 10,300 API calls took more than 1 s, nearly all of them `/api/tasks` (about
278 by Prometheus' histogram), at a median of 934 ms and a p95 of 2.07 s.

**One replica still carries the run.** The new rule took the UI to five
replicas and back to three by the end, but each minute one replica served k6's
requests: one the 8,099 up to 12:30 UTC and from 12:38 on, another the 11,148
in between, the others none. The busy replica used about 300 to 385 mC, about
a third of its core, and up to 553 mC in a minute the load moved. The ingress keeps one
address on one replica ([above](#the-catalogue-query-fixed)), so these numbers
are what one replica of 1 vCPU does for 50 users. How far the UI scales out is
still unmeasured.

### The task list without its store

`/api/tasks` handed the tasks it read from the connector to the task store and
waited for it on every call, and the proxy wrote them one awaited statement and
commit per task.
[#1538](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1538) hands
the list over without waiting, and only when it changed, and the proxy writes
it in one statement. It reached Azure on 2026-12-25 at 14:00 UTC. `load` ran at
14:49 UTC with the same k6 image and the same sizes as the run before, while
deploys waited:

| Run                                                                                                                                                                   | Requests        | Failed | API p95 | Page p95 | NLQ p95 | UI replica CPU, at most | Agreed, connector p50 / p95 | k6 thresholds |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------ | ------- | -------- | ------- | ----------------------- | --------------------------- | ------------- |
| [`20261224-1225-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261224-1225-load-aca&from=1798115100000&to=1798116180000) | 19,220 (21.2/s) | 0.00 % | 717 ms  | 86 ms    | 224 ms  | 55 % of 1 vCPU          | 214 of 214, 1.58 / 2.43 s   | none crossed  |
| [`20261225-1448-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261225-1448-load-aca&from=1798210080000&to=1798211220000) | 19,375 (21.1/s) | 0.00 % | 280 ms  | 105 ms   | 177 ms  | 47 % of 1 vCPU          | 223 of 223, 1.75 / 2.94 s   | none crossed  |

**`/api/tasks` no longer waits.** On 2026-12-24 no call took less than half a
second; now about half of them take less than a quarter of one:

| Run                      | Calls | Median | p95    | p99    | Over 1 s | Request time |
| ------------------------ | ----- | ------ | ------ | ------ | -------- | ------------ |
| `20261224-1225-load-aca` | 630   | 934 ms | 2.07 s | 2.44 s | 278      | 690 s        |
| `20261225-1448-load-aca` | 651   | 252 ms | 1.55 s | 1.96 s | 102      | 292 s        |

| Run                      | Under 0.1 s | 0.1 to 0.25 s | 0.25 to 0.5 s | 0.5 to 1 s | 1 to 2 s | Over 2 s |
| ------------------------ | ----------- | ------------- | ------------- | ---------- | -------- | -------- |
| `20261224-1225-load-aca` | 0           | 0             | 0             | 352        | 239      | 39       |
| `20261225-1448-load-aca` | 201         | 123           | 118           | 107        | 97       | 5        |

The API p95 fell from 717 ms to 280 ms, 111 API calls took more than 1 s
instead of 283, and the checks passed at 99.71 % instead of 99.25 %. The rest
of the run stayed where it was: the same 50 users made 19,375 requests and
agreed 223 contracts, pages took 105 ms at the p95, and the one replica that
carried the run used at most 47 % of its core. `load` does not query the SPEs,
which were rebuilt with more data the same afternoon.

**The writes were the wait.** The proxy's request log shows what each call
waited for on 2026-12-24: 630 writes for 630 calls, all answered 200, one
statement and commit per task, at a median of 679 ms and up to 1.57 s. They
took 455 s of the 690 s the route took. In this run the proxy wrote 341 times,
each one statement, at a median of 12 ms and at most 117 ms, 5.6 s in all,
none refused, and no call waited for them. A list the store holds already is
not sent again, so 651 calls made 341 writes.

**The size limit refused nothing.** Until #1538 the proxy took at most 100 kB
of JSON, about 260 tasks, and would have answered a longer list with a 500 the
route did not read. None of the 630 lists on 2026-12-24 was refused. #1538
lets the sync send up to 1 MB.

**What is left** are the 102 calls over 1 s. Every call still reads the
participant contexts from the connector, so that a connector it cannot reach
still sends the page to the store
([#1515](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1515)),
and a call whose 5 s keep has run out reads each context's two lists again.
Which of the two the slow calls wait for needs timings on the route.

### The spike, again

`spike` jumps from 10 to 200 users in 10 seconds, holds them for 2 minutes and
goes back to 10. It ran on 2026-12-29 at 13:10 UTC on `main` at aca90f94, with
the same `ABORT_ON=failures` and runner size as on 2026-12-21, while deploys
waited:

|                              | [`20261221-1623-spike-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261221-1623-spike-aca&from=1797870180000&to=1797870420000) | [`20261229-1307-spike-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1307-spike-aca&from=1798549680000&to=1798550220000) |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Requests                     | 2,694, aborted after 2 min                                                                                                                                              | 8,955 (37.1/s), ran to the end                                                                                                                                          |
| Failed                       | 30, all `GET /api/catalog`                                                                                                                                              | 0                                                                                                                                                                       |
| `/api/catalog`, median / p95 | 60.5 / 63.6 s                                                                                                                                                           | 0.77 / 20.1 s                                                                                                                                                           |
| API p95                      | 9.71 s                                                                                                                                                                  | 7.13 s                                                                                                                                                                  |
| Page p95                     | 0.57 s                                                                                                                                                                  | 3.36 s                                                                                                                                                                  |
| NLQ p95                      | not reached                                                                                                                                                             | 5.51 s                                                                                                                                                                  |
| UI CPU, at most              | 65 % of 0.5 vCPU                                                                                                                                                        | 98 % of 1 vCPU                                                                                                                                                          |
| Neo4j CPU, at most           | 100 % of 2 vCPU                                                                                                                                                         | 78 % of 2 vCPU                                                                                                                                                          |
| Control plane CPU, at most   | 6 % of 0.5 vCPU                                                                                                                                                         | 78 % of 1 vCPU                                                                                                                                                          |

k6 still reports the run as failed: the API, page and NLQ latency targets were
missed, and 88.77 % of the checks passed. The page times do not compare one to
one, since the first run stopped before it had served as many pages.

**One UI replica carried the run.** The UI scaled from one replica to six, but
one of them took 7,249 of 8,973 requests, 81 %, and reached 98 % of its core.
Sticky sessions were still on for this run. Since
[#1552](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1552) the
replicas can share wallet sign-ins, so `size-ui.sh` could turn them off, which
it did for [the next run](#the-spike-with-sticky-sessions-off).

**Negotiations queue.** 65 were started and all 65 were finalized. The 60
started within 35 seconds took a median of 87 s and at most 91 s, about 0.7
agreements per second, and k6 counts them as missed because it waits 60 s. The
5 started after the peak took a median of 2.0 s. The control plane was not at
its CPU limit, which fits the queue in front of its two workers
([ADR-120 on the live hub](#adr-120-on-the-live-hub)); this run was not traced.

**The audit receiver kept up.** All 480 callbacks to `/audit/dsp` were
accepted, at a median of 76 ms and a p95 of 1.1 s.

### The spike with sticky sessions off

`size-ui.sh` turned sticky sessions off at 15:44 UTC the same day (revision
`mvhd-ui--0001416`), and the same `spike` ran again at 15:46 UTC while deploys
waited:

|                                    | [`20261229-1307-spike-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1307-spike-aca&from=1798549680000&to=1798550220000) | [`20261229-1535-spike-aca-nosticky`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1535-spike-aca-nosticky&from=1798559100000&to=1798559640000) |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sticky sessions                    | on                                                                                                                                                                      | off                                                                                                                                                                                       |
| Requests                           | 8,955 (37.1/s)                                                                                                                                                          | 12,511 (54.4/s)                                                                                                                                                                           |
| Failed                             | 0                                                                                                                                                                       | 0                                                                                                                                                                                         |
| Checks passed                      | 88.77 %                                                                                                                                                                 | 96.25 %                                                                                                                                                                                   |
| `/api/catalog`, median / p95       | 0.77 / 20.1 s                                                                                                                                                           | 0.04 / 1.27 s                                                                                                                                                                             |
| API p95 (target 1 s)               | 7.13 s                                                                                                                                                                  | 1.35 s                                                                                                                                                                                    |
| Page p95 (target 2 s)              | 3.36 s                                                                                                                                                                  | 2.68 s                                                                                                                                                                                    |
| NLQ p95 (target 3 s)               | 5.51 s                                                                                                                                                                  | 2.04 s                                                                                                                                                                                    |
| Requests on the busiest UI replica | 81 %                                                                                                                                                                    | 29 %                                                                                                                                                                                      |
| UI CPU, at most                    | 98 % of 1 vCPU                                                                                                                                                          | 63 % of 1 vCPU                                                                                                                                                                            |
| Neo4j CPU, at most                 | 78 % of 2 vCPU                                                                                                                                                          | 77 % of 2 vCPU                                                                                                                                                                            |
| Control plane CPU, at most         | 78 % of 1 vCPU                                                                                                                                                          | 76 % of 1 vCPU                                                                                                                                                                            |

The two runs differ in more than sticky sessions.
[#1559](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1559),
[#1573](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1573) and
[#1582](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1582)
were deployed in between, the SPEs held newly loaded data, and since #1559 k6
negotiates the first dataset PharmaCo can be granted instead of the first one
offered (image `mvhd-k6:fd225e33`). None of the three changed the catalogue
route.

**The load reaches every replica.** The UI again scaled to six. The busiest
replica took 3,683 of 12,523 requests, the least busy of the six 1,293.

**Pages are slow only at the start.** Their p95 was 3 to 5 s in the first
minute, while the UI scaled out, and under 0.3 s after it. The API p95 stayed
between 0.2 and 2.6 s over the run, where it had reached 21 s before.

**Negotiations still queue.** All 117 were finalized, at a median of 50 s and
at most 67 s. The 60 started before 15:48 UTC took a median of 62 s, against
87 s for the first 60 of the earlier run. k6 timed 73, and 36 of them took
longer than its 60 s.

**The audit receiver kept up.** All 1,028 callbacks to `/audit/dsp` were
accepted, at a median of 45 ms and a p95 of 0.2 s.

### The stress run, again

`stress` climbs to 50, 100, 200 and 400 users and holds each step for three
minutes. [`20261229-1726-stress-aca-nosticky`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1726-stress-aca-nosticky&from=1798565220000&to=1798566780000)
started at 17:29 UTC on 2026-12-29 with the live code at 95eed4ed, sticky
sessions off, the image `mvhd-k6:fd225e33` and the same `ABORT_ON=failures` and
runner size as on 2026-12-21, while deploys waited. The last three minutes of
each step, against [the run of 2026-12-21](#stress-step-by-step):

| Users | req/s, 21 Dec | req/s, 29 Dec | Failed, 21 Dec | Failed, 29 Dec | API p95, 21 Dec | API p95, 29 Dec | Page p95, 29 Dec | NLQ p95, 21 Dec | NLQ p95, 29 Dec |
| ----: | ------------: | ------------: | -------------: | -------------: | --------------: | --------------: | ---------------: | --------------: | --------------: |
|    50 |          19.8 |          24.8 |         0.12 % |              0 |          4.38 s |          0.27 s |           0.04 s |          0.28 s |          0.21 s |
|   100 |          33.2 |          49.2 |         0.73 % |              0 |         10.59 s |          0.34 s |           0.04 s |          0.81 s |          0.34 s |
|   200 |          52.2 |          90.2 |         0.36 % |              0 |         35.00 s |          0.53 s |           0.04 s |          4.79 s |          0.24 s |
|   400 |          33.6 |         166.9 |         2.78 % |              0 |         27.15 s |          1.95 s |           0.04 s |         40.26 s |          0.63 s |

Over the whole run the p95 was 724 ms for the API, 40 ms for the pages and
435 ms for NLQ, all inside their targets. k6 still reports the run as failed:
98.82 % of the checks passed, and the target is 99 %. The misses are 1,909 API
calls over 1 s and 290 negotiations over 60 s. The slowest routes were
`/api/tasks` and `/api/overview`, both with a p95 of about 4 s.

The difference is the sum of the changes since 2026-12-21, among them ADR-120,
ADR-061, the catalogue query, the task list and sticky sessions. No run
measured one of them alone at 400 users.

**Negotiations are the first limit.** All 769 were finalized. The later they
started, the longer they waited:

| Users | Started in the last three minutes | Agreed after, median |   p95 |
| ----: | --------------------------------: | -------------------: | ----: |
|    50 |                                52 |                1.9 s | 3.6 s |
|   100 |                                94 |                3.4 s | 5.5 s |
|   200 |                               119 |                 33 s |  46 s |
|   400 |                               187 |                261 s | 285 s |

**At 400 users two CPUs are full.** The highest one-minute values:

| App                             |    CPU, at most |
| ------------------------------- | --------------: |
| Neo4j                           |  98 % of 2 vCPU |
| Control plane                   | 100 % of 1 vCPU |
| UI, the busiest of six replicas |  49 % of 1 vCPU |
| Postgres                        |            45 % |

**The UI is not a limit.** It scaled from two replicas to six, and the busiest
took 22 % of the requests. Neither the UI nor the control plane restarted.

**The audit receiver kept up.** All 7,687 callbacks to `/audit/dsp` were
accepted, at a median of 44 ms and a p95 of 0.2 s.

### The soak run

`soak` holds 50 users for two hours. [`20261230-0922-soak-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261230-0922-soak-aca&from=1798622580000&to=1798629900000)
ran from 09:23 to 11:23 UTC on 2026-12-30 with the live code at 501e854f and
sticky sessions off, while deploys waited:

|                              |                               Result |    Target |
| ---------------------------- | -----------------------------------: | --------: |
| Requests                     |          177,815 (about 25 a second) |           |
| Failed                       |                               0.21 % | under 1 % |
| API p95                      |                               234 ms |       1 s |
| Page p95                     |                                43 ms |       2 s |
| NLQ p95                      |                               166 ms |       3 s |
| Checks passed                |                              99.83 % |      99 % |
| Contracts agreed within 60 s | 1,981 of 1,981, at a median of 3.0 s |           |

**Nothing slows down.** The p95 of each quarter of an hour:

| Minutes    | Requests/s | Failed |  Page |    API |    NLQ |
| ---------- | ---------: | -----: | ----: | -----: | -----: |
| 0 to 15    |       23.6 |      0 | 49 ms | 265 ms | 245 ms |
| 15 to 30   |       24.8 |      0 | 38 ms | 230 ms | 163 ms |
| 30 to 45   |       24.8 |      0 | 46 ms | 253 ms | 158 ms |
| 45 to 60   |       24.8 |      0 | 42 ms | 227 ms | 146 ms |
| 60 to 75   |       24.8 |      0 | 39 ms | 219 ms | 150 ms |
| 75 to 90   |       24.5 |    192 | 42 ms | 220 ms | 163 ms |
| 90 to 105  |       24.7 |      0 | 52 ms | 234 ms | 205 ms |
| 105 to 120 |       24.6 |    172 | 44 ms | 225 ms | 156 ms |

This table comes from Prometheus, which counts 11 failures fewer than the k6
summary. The UI, the proxy, Neo4j and the control plane did not restart. Neo4j's
memory grew by about 95 MB to 2.8 of 4 GiB, more slowly towards the end.

**Postgres keeps its burst credits at 50 users.** It started with 45 and ended
with 46, at 20 to 24 % CPU. In the hour before the run, at about 9 % CPU, the
credits rose by 5. So 50 users are about the load at which a B1ms breaks even;
a longer load above that would use its credits up.

**The failed requests** came in two bursts, at 10:42:46 UTC for 15 seconds and
at 11:17:32 for 10. All of them are `connection reset by peer` at the hub's
public address. The UI returned no 5xx in either burst, no app restarted, and no
UI replica was started or stopped in those seconds. The cause is not known; this
points to the network in front of the app rather than to the app.

### The task list, timed

[The task list without its store](#the-task-list-without-its-store) left open
which reads the slow calls of `/api/tasks` wait for. Since
[#1638](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1638) the
route sends a `Server-Timing` header with the time it took for the participant
contexts (`participants`), for each context's negotiations and transfers
(`lists`) and, when the connector cannot be reached, for the task store
(`store`). k6 records the parts, adds `handler` for the rest of the route's own
time and `outside` for the time a call spent outside the route, and counts each
call over its SLO under the part that took longest
([the queries](../knowledge/runbooks/load-and-stress-test.md#reading-the-result)).
It reached Azure on 2026-12-30 at 15:45 UTC. `load` ran at 15:54 UTC with the
image `mvhd-k6:db194b0f`, the live code at db194b0f and sticky sessions off,
while deploys waited:

| Run                                                                                                                                                                   | Requests        | Failed | API p95 | Page p95 | NLQ p95 | UI replica CPU, at most | Agreed, connector p50 / p95 | k6 thresholds |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------ | ------- | -------- | ------- | ----------------------- | --------------------------- | ------------- |
| [`20261225-1448-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261225-1448-load-aca&from=1798210080000&to=1798211220000) | 19,375 (21.1/s) | 0.00 % | 280 ms  | 105 ms   | 177 ms  | 47 % of 1 vCPU          | 223 of 223, 1.75 / 2.94 s   | none crossed  |
| [`20261230-1551-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261230-1551-load-aca&from=1798645980000&to=1798647060000) | 19,417 (21.2/s) | 0.00 % | 255 ms  | 122 ms   | 224 ms  | 60 % of 1 vCPU          | 225 of 225, 1.48 / 1.92 s   | none crossed  |

**The slow calls are gone.** One of 658 calls took more than 1 s, against 102
of 651:

| Run                      | Calls | Median | p95    | p99    | Over 1 s | Request time |
| ------------------------ | ----- | ------ | ------ | ------ | -------- | ------------ |
| `20261225-1448-load-aca` | 651   | 252 ms | 1.55 s | 1.96 s | 102      | 292 s        |
| `20261230-1551-load-aca` | 658   | 180 ms | 558 ms | 846 ms | 1        | 148 s        |

| Run                      | Under 0.1 s | 0.1 to 0.25 s | 0.25 to 0.5 s | 0.5 to 1 s | 1 to 2 s | Over 2 s |
| ------------------------ | ----------- | ------------- | ------------- | ---------- | -------- | -------- |
| `20261225-1448-load-aca` | 201         | 123           | 118           | 107        | 97       | 5        |
| `20261230-1551-load-aca` | 253         | 136           | 217           | 51         | 1        | 0        |

That call was the only API call over 1 s in the run, against 111 on
2026-12-25, and the checks passed at 99.99 % instead of 99.71 %. Between the
two runs sticky sessions went
off ([#1552](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1552),
[above](#the-spike-with-sticky-sessions-off)) and dozens of other changes
reached the hub. #1638 only measures, so this run does not say which of them
took the slow calls away.

**What is left are the connector's lists.** The parts of the route's 148 s:

| Part           | What the call waited for                                                                         | Seconds | Share | Median | p95    |
| -------------- | ------------------------------------------------------------------------------------------------ | ------- | ----- | ------ | ------ |
| `lists`        | each context's negotiations and transfers, read from the connector when the 5 s keep has run out | 115.1   | 78 %  | 125 ms | 503 ms |
| `participants` | the participant contexts, read on every call                                                     | 18.3    | 12 %  | 21 ms  | 69 ms  |
| `outside`      | the network, the ingress and the UI replica before the route started                             | 10.3    | 7 %   | 13 ms  | 28 ms  |
| `handler`      | the rest of the route's own time                                                                 | 4.2     | 3 %   | 4 ms   | 15 ms  |

No call needed `store`: the connector answered every one. The one call over
1 s spent most of its time in `lists` too. Neither the network nor a busy UI replica holds
the route up: `outside` took 13 ms at the median. A longer keep, or reading the
lists in the background, would take most of `lists` off the calls. At 50 users
the route meets its 1 s target with room, so neither is planned; a heavier run
shows whether one is needed.

**The rest of the run.** Pages and NLQ answers took a little longer at the
p95, 122 ms against 105 ms and 224 ms against 177 ms, well inside their
targets of 2 s and 3 s. The UI ran one replica at the start, two from 15:57
and three from 16:05 UTC; the busiest used at most 60 % of its core, at 15:58
UTC, and at most 37 % from 15:59 on. The control plane used at most 29 % of its
core instead of 49 %.

## What follows

- **The catalogue query.** Done in
  [#1528](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1528),
  which reads each list on its own and counts a dataset's linked patients:
  under `load` the catalogue request took a median of 46 ms against 32.7 s,
  and Neo4j stayed at most 22 % busy ([above](#the-catalogue-query-fixed)).
- **Negotiation throughput.** 1 vCPU with two workers per subscriber is the
  hub's setting since 2026-12-23
  ([ADR-120](../ADRs/ADR-120-the-control-plane-gets-a-whole-core-and-two-workers.md)):
  on the live hub `contracts-stress` agreed 655, against 367 at 0.5 vCPU with
  one worker ([above](#adr-120-on-the-live-hub)). At 40 users the connector
  sends its callbacks up to 21 s late, a sign that the two workers are the
  limit now. In `stress` negotiation is the first limit: a median of 33 s at 200
  users and 261 s at 400 ([above](#the-stress-run-again)). More than two workers needs a pool above the workers together,
  and on Azure a larger Postgres tier.
  On compose, `OFFER_ASSET=fhir-patient-search` makes a contracts run
  negotiate an offer the researcher can get (the first offer there needs a
  purpose credential only the wellbeing persona holds).
- **Work on the control plane that is not negotiation.** Done in
  [#1506](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1506),
  which caches the transfer list and the catalogue request: in
  `contracts-stress` they took 89 s and 24 s of request time against 148 s for
  starting negotiations, where they took 451 s and 264 s against 192 s before.
- **Agreements reused.** Done in
  [#1513](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1513):
  the negotiate page uses a valid agreement the researcher already holds for
  the same offer. k6 negotiates through the API, so the load tests do not show
  it.
- **The callback path.**
  [#1510](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1510)
  indexed the lookup that made each append slow. The trail keeps up with the
  connector, a run's callbacks end with it, and the live stream the negotiate
  page listens to comes within a second of the connector's event, except at
  40 users, where the connector itself sends the callbacks late
  ([how the times were measured](#how-the-agreement-times-were-measured)).
- **`/api/tasks`.** Done in
  [#1515](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1515),
  which keeps each context's negotiations and transfers for 5 s (a p95 of
  2.2 s in `load` against 9.2 s), and in
  [#1538](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1538),
  which stops it waiting for the task store: a median of 252 ms in `load`
  against 934 ms ([above](#the-task-list-without-its-store)). On 2026-12-30
  one of its 658 calls took more than 1 s, the only API call over 1 s in
  `load`, and 78 % of its time went to the connector's lists
  ([above](#the-task-list-timed)). A longer keep, or reading the lists in the
  background, would shorten them if a heavier run needs it.
- **Neo4j.** 2 vCPU were the ceiling of the catalogue and NLQ from about 100
  users in `stress` on 2026-12-21, and on 2026-12-23 the catalogue query alone
  held them at 100 % with 50. With the query fixed, 50 users kept Neo4j at most
  22 % busy. In `stress` on 2026-12-29 its ceiling came at 400 users, at 98 %
  ([above](#the-stress-run-again)).
  `size-neo4j.sh` can give Neo4j more, with the restart it needs.
- **The UI.** It runs at ADR-061's size since 2026-12-24, 1 vCPU and 2 GiB
  per replica: in `load` pages took 86 ms at the p95 instead of 1.46 s
  ([above](#the-ui-on-whole-cores)). Sticky sessions are off since 2026-12-29,
  so the replicas it scales out to get requests
  ([above](#the-spike-with-sticky-sessions-off)). A sudden jump still waits for
  them to start. At 400 users in `stress` no replica was more than half busy
  ([above](#the-stress-run-again)).
- **The proxy's replicas.** `scripts/azure/offhours.sh` scales
  `mvhd-neo4j-proxy` to 1 to 2 replicas at every morning start, against
  [ADR-099](../ADRs/ADR-099-the-proxy-runs-one-replica-while-spe-inboxes-are-in-memory.md),
  which allows one while SPE inboxes are held in memory. It ran two replicas in
  `stress` and `spike`.
- **The bumps of #1448** are not in the three EDC images yet; they reach Azure
  with the next `push-edc1-images.sh` and `migrate-edc-to-v1.sh app`.

## Grafana

The dashboards need a sign-in on <https://grafana.ehds.mabu.red> as `admin`,
whose password is the Key Vault secret `grafana-admin-password` in
`kv-mvhd-b53a0449` ([EDC sizing under load](../developer/edc-sizing-under-load.md#grafana)
shows how to query its Prometheus over the HTTP API). Prometheus keeps its
data on an Azure Files share, so the off-hours stop
([ADR-053](../ADRs/ADR-053-everything-stops-off-hours.md)) does not empty it;
what removed the October and November runs was its default retention of 15
days. From this change on it keeps 90 days
([`observability/azure/Dockerfile`](../../observability/azure/Dockerfile)),
so the run links above open their data until about 21 March 2027. The platform's side of each
run (one CSV per app, one row per minute, from
`scripts/azure/export-load-metrics.sh`), the k6 summary and the step tables
are in `load-tests/results/<testid>/` on the laptop that ran them; the folder
is not committed (`load-tests/.gitignore`). Azure Monitor keeps the platform's
side for 93 days, so the export can be repeated until then.

The screenshots on this page were taken on 2026-12-22 from the live Grafana in
kiosk mode (`&kiosk` on the run link), at 1600 pixels wide, as on
[the dashboards page](../operations/dashboards.md#keeping-the-screenshots-current);
each shows the client rows and the Azure row of one run. The files are in
[`docs/developer/img/`](../developer/img/).

## Reproduce

```bash
scripts/azure/run-load-test.sh smoke
scripts/azure/run-load-test.sh contracts
scripts/azure/run-load-test.sh load
ABORT_ON=failures K6_CPU=4.0 K6_MEMORY=8Gi YES=1 scripts/azure/run-load-test.sh stress
ABORT_ON=failures K6_CPU=4.0 K6_MEMORY=8Gi YES=1 scripts/azure/run-load-test.sh contracts-stress
ABORT_ON=failures K6_CPU=4.0 K6_MEMORY=8Gi YES=1 scripts/azure/run-load-test.sh spike
scripts/azure/export-load-metrics.sh <testid> <start> <end>
```

They need the PIM role `rol-ssg-prd-project_owner` (jobs) and an `az login`
younger than four hours: Log Analytics, where the k6 summary of a finished job
is, refuses an older one (`AADSTS70043`).

The connector's agreement times of a run are on Grafana's EDC dashboard, from
the proxy's `/audit/chains/dsp/negotiation-timings?from=<epoch ms>&to=<epoch ms>`.
After a run under load, read them a few minutes later, with a `to` a few
minutes past the run's end: the trail selects records by when it wrote them,
and it writes a busy run's last callbacks minutes late.
