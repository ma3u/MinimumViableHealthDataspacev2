# EDC 1.0.0 under load on Azure: where the hub stops scaling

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
and agreed 539 contracts in the run in which today's 0.5 vCPU with one worker
agrees 367. Four workers stalled the hub at 10 users with the pool of 8
database connections that Azure's Postgres allows
([more workers on Azure](#more-workers-on-azure)).
In the mixed runs the
control plane is at 100 % from 50 users on. Neo4j's 2 vCPU are the next
ceiling, from about 100 users. The UI, the ceiling in October, and Postgres
both had headroom left.

## What ran

| Part            | Version or size                                                                                                                                                                                          |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Control plane   | `mvhd-edc-controlplane:1.0.0-55e17c3070b7`, 0.5 vCPU and 1 GiB ([ADR-089](../ADRs/ADR-089-the-java-edc-apps-shrink-to-what-they-use.md)), one replica                                                    |
| IdentityHub     | `1.0.0-55e17c3070b7`, 0.25 vCPU and 0.5 GiB                                                                                                                                                              |
| IssuerService   | `1.0.0-55e17c3070b7`, 0.25 vCPU and 0.5 GiB                                                                                                                                                              |
| Push data plane | `mvhd-edc-dataplane:1.0.0-7edeb8cae0bd` (kafka-clients 4.3.2, [#1454](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1454)); no run here streams                                            |
| UI              | 1 vCPU per replica, 1 to 6 replicas on 15 concurrent requests ([ADR-061](../ADRs/ADR-061-the-ui-scales-out-on-whole-cores.md))                                                                           |
| Neo4j           | 2 vCPU, 4 GiB ([ADR-056](../ADRs/ADR-056-neo4j-grows-to-2-vcpu-and-4-gib.md))                                                                                                                            |
| Postgres        | Flexible Server `mvhd-pg-b53a0449`, Burstable B1ms ([ADR-041](../ADRs/ADR-041-managed-postgres-on-azure-containerised-locally.md))                                                                       |
| Runner          | k6 2.3.0 as the job `mvhd-load-test` inside the environment, image `mvhd-k6:cebe70bd`; 2 vCPU and 4 GiB, 4 vCPU and 8 GiB for `stress`, `spike` and `contracts-stress`, so k6 is never what limits a run |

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

![The Load and stress test dashboard for 20261221-1537-stress-aca: virtual users climbing from 50 to 400, requests a second peaking at 68.5 and falling at 400 users, 1.01 % failed requests, the worst check at 73.6 %; the p95 by kind rising to 40.5 seconds for NLQ and 31.0 seconds for the API while the pages stay under 300 ms](img/edc-1-0-stress-client.jpg)

![The Azure row of the same run: the control plane at 100 % of its 0.5 vCPU from 15:41 and Neo4j at 103 % of its 2 vCPU from 15:46, the UI no higher than 49 %; the control plane's memory rising to 73 %; the UI scaled to six replicas; no restarts; Postgres CPU at most 25.5 %](img/edc-1-0-stress-azure.jpg)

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

![The Load and stress test dashboard for 20261221-1602-contracts-stress-aca at 0.5 vCPU: virtual users stepping 5, 10, 20, 40, requests a second rising only to 8.7, no failed request, 645 iterations; the API p95 rising to 2.67 seconds and the p99 of all requests to 3.13 seconds at 40 users](img/edc-1-0-contracts-stress-client.jpg)

![The Azure row of the same run: the control plane's CPU climbing step by step to 88 % of its 0.5 vCPU, the IdentityHub at most 38 %, Neo4j at most 20 %; memory flat; no restarts](img/edc-1-0-contracts-stress-azure.jpg)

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
address and got 404s ([load test index](../loadtest/README.md), 2026-10-06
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
Against today's setting, 0.5 vCPU and one worker, 1 vCPU and two workers agreed
47 % more in the same run (539 against 367) and cut the median from 14.1 s to
6.5 s.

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

![The Load and stress test dashboard for 20261221-1645-contracts-stress-aca with the control plane at 1 vCPU: the same steps of 5 to 40 users, no failed request, 811 iterations against 645 at 0.5 vCPU, the worst check at 99.7 %; the API p95 at most 589 ms and the p99 of all requests 753 ms](img/edc-1-0-contracts-stress-1vcpu-client.jpg)

![The Azure row of the same run: the control plane at most 49 % of 1 vCPU, the IdentityHub at 41 %, Neo4j at 30 %; no restarts](img/edc-1-0-contracts-stress-1vcpu-azure.jpg)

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

## What follows

- **Negotiation throughput.** 1 vCPU with two workers per subscriber is the
  best setting measured: 47 % more agreements than 0.5 vCPU with one worker and
  the median time to agreement under half, within the pool of 8
  ([above](#more-workers-on-azure)). Making it the default is the sizing
  decision of the next point. More than two workers needs a pool above the
  workers together, and on Azure a larger Postgres tier.
  On compose, `OFFER_ASSET=fhir-patient-search` makes a contracts run
  negotiate an offer the researcher can get (the first offer there needs a
  purpose credential only the wellbeing persona holds).
- **The control plane's size.** 0.5 vCPU fits a demo with a few users at a
  time ([ADR-089](../ADRs/ADR-089-the-java-edc-apps-shrink-to-what-they-use.md));
  a workshop or a pilot with tens of concurrent researchers needs 1 vCPU.
  Changing the size for good is a decision for a new ADR, not for this page.
- **Work on the control plane that is not negotiation.** Under load the
  transfer list (`GET /api/transfers`, a page of 50 per call) and the
  catalogue request before each negotiation take more request time than
  starting the negotiations: 451 s and 264 s against 192 s at 1 vCPU with two
  workers, 655 s and 414 s against 194 s at 0.5 vCPU. A smaller first page or a
  short cache for the list, and a short cache per consumer for the catalogue,
  leave the CPU to negotiations.
- **Agreements reused.** The negotiate page starts a new negotiation every
  time. Using a valid agreement the researcher already holds for the same
  offer would make a repeated request immediate.
- **The callback path.** Appending callbacks in batches, or publishing the
  live state before the append, lets the proxy keep up with the connector
  under load: the trail is complete right after a run, and the negotiate page
  shows an agreement when it happens rather than at its next 3 s poll
  ([how the times were measured](#how-the-agreement-times-were-measured)).
- **`/api/tasks`.** It asks the management API twice per participant on every
  call; one query over all participants, or a short cache, takes that load off
  the control plane.
- **Neo4j.** 2 vCPU are the ceiling of the catalogue and NLQ from about 100
  users; `size-neo4j.sh` can give it more, with the restart it needs.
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
`kv-mvhd-b53a0449` ([EDC sizing under load](edc-sizing-under-load.md#grafana)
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
[`docs/developer/img/`](img/).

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
