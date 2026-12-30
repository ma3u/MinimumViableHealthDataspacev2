# Load, stress and spike tests: results and dashboards

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-30 · [All documents](../README.md) · Previous: [OIDC for GitHub and Azure](../knowledge/runbooks/claude-oidc-setup.md) · Next: [Running a load test](../knowledge/runbooks/load-and-stress-test.md)

<details>
<summary>Contents</summary>

- [The live runs, newest first](#the-live-runs-newest-first)
  - [2026-12-30: `signin`, 130 real sign-ins and none fails](#2026-12-30-signin-130-real-sign-ins-and-none-fails)
  - [2026-12-30: `soak`, two hours without slowing down](#2026-12-30-soak-two-hours-without-slowing-down)
  - [2026-12-29: `stress` to 400 users, and nothing fails](#2026-12-29-stress-to-400-users-and-nothing-fails)
  - [2026-12-29: `spike` with sticky sessions off](#2026-12-29-spike-with-sticky-sessions-off)
  - [2026-12-29: `spike` again, and nothing fails](#2026-12-29-spike-again-and-nothing-fails)
  - [2026-12-23 to 2026-12-25: four fixes, and a run after each](#2026-12-23-to-2026-12-25-four-fixes-and-a-run-after-each)
  - [2026-12-22: why negotiation stopped at 0.71 a second](#2026-12-22-why-negotiation-stopped-at-071-a-second)
  - [2026-12-21: EDC 1.0.0, the whole suite and two scalability changes](#2026-12-21-edc-100-the-whole-suite-and-two-scalability-changes)
  - [2026-11-11 evening: contracts with transfers](#2026-11-11-evening-contracts-with-transfers)
  - [2026-11-11: contracts at the ADR-089 sizes](#2026-11-11-contracts-at-the-adr-089-sizes)
  - [2026-10-06 evening: load and stress after the fixes of the day](#2026-10-06-evening-load-and-stress-after-the-fixes-of-the-day)
  - [2026-10-06 afternoon: the first stress run to 400 users](#2026-10-06-afternoon-the-first-stress-run-to-400-users)
  - [2026-10-05: the baseline](#2026-10-05-the-baseline)
- [Where the platform stands](#where-the-platform-stands)
- [What the dashboard shows](#what-the-dashboard-shows)
- [The runs still to do](#the-runs-still-to-do)
- [Reproduce](#reproduce)

</details>

<!-- docs-index:end -->

What the live hub at <https://ehds.mabu.red> does under load, measured with the
[k6](https://github.com/grafana/k6/releases/tag/v2.3.0) suite in [`load-tests/`](../../load-tests/) and recorded on the platform's
Grafana. This page is the index: every run, what it found, what changed
because of it, and the runs still to do. The detailed reports are linked; the
dashboard link of a run is in the tables here or in its report. Times are UTC.

The dashboards need a sign-in on <https://grafana.ehds.mabu.red> and show
data only while the stack is up (it stops off hours, [ADR-053](../ADRs/ADR-053-everything-stops-off-hours.md)). Prometheus keeps the
k6 series for 90 days, across the stop, so a link works that long; the October
and November runs had already aged out under its earlier 15 days. Each link
opens the **Load and stress test** dashboard on the run's `testid` and time
range; the raw k6 summaries are on the laptop that ran them
(`load-tests/results/<testid>*`) and in the issues.

| Scenario           | What it does                                                | Last run live     | Result                                                                                                                                                                                                                                                         |
| ------------------ | ----------------------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `smoke`            | 1 user, 30 s, every endpoint once                           | 2026-12-21, 15:01 | passes (EDC 1.0.0)                                                                                                                                                                                                                                             |
| `load`             | 50 users, 15 min, the persona mix                           | 2026-12-25, 14:49 | **passes every threshold**: 19,375 requests, 0 failed, API p95 280 ms, pages 105 ms, NLQ 177 ms, all 223 negotiations agreed ([report](2026-12-edc-1-0-measurements.md#the-task-list-without-its-store))                                                       |
| `audited`          | 1 to 20 parallel NLQ queries through the audit chain        | 2026-10-05        | passes after [#534](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/534) and [#536](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/536) (per-user rate limit)                                                                         |
| `contracts`        | up to 10 users negotiating and transferring through the EDC | 2026-12-23, 07:44 | passes: 560 requests, 0 failed, API p95 475 ms, all 87 negotiations agreed, p50 / p95 2.1 / 3.2 s ([report](2026-12-edc-1-0-measurements.md#adr-120-on-the-live-hub))                                                                                          |
| `contracts-stress` | 5, 10, 20, 40 users negotiating, 3 min each                 | 2026-12-23, 07:51 | 0 failed, API p95 468 ms; all 655 negotiations agreed, p50 / p95 5.4 / 16.9 s, against 367 with the control plane at 0.5 vCPU and one worker ([report](2026-12-edc-1-0-measurements.md#adr-120-on-the-live-hub))                                               |
| `stress`           | 50, 100, 200, 400 users, abort on failed requests           | 2026-12-29, 17:29 | **400 users, 0 of 95,599 failed**; 167 req/s at 400 users and still rising; API p95 724 ms, pages 40 ms, NLQ 435 ms; negotiations queue from 200 users ([report](2026-12-edc-1-0-measurements.md#the-stress-run-again))                                        |
| `spike`            | a sudden jump to many users and back                        | 2026-12-29, 15:46 | 0 of 12,511 failed; API p95 1.35 s and pages 2.68 s, both over their targets; sticky sessions off, so the load reaches all six UI replicas ([report](2026-12-edc-1-0-measurements.md#the-spike-with-sticky-sessions-off))                                      |
| `soak`             | a steady load for two hours                                 | 2026-12-30, 09:23 | **passes every threshold**: 50 users, 177,815 requests, 0.21 % failed in two short bursts of dropped connections; API p95 234 ms, pages 43 ms, NLQ 166 ms, no drift; Postgres keeps its burst credits ([report](2026-12-edc-1-0-measurements.md#the-soak-run)) |
| `signin`           | 5 to 50 sign-ins a minute against Keycloak                  | 2026-12-30, 22:41 | **passes every threshold**: all 130 sign-ins worked, median 212 ms, p95 448 ms, the slowest 1.3 s ([below](#2026-12-30-signin-130-real-sign-ins-and-none-fails))                                                                                               |
| `proxy`            | the proxy alone, 5 to 25 users                              | not yet live      | needs a job inside the environment; compose passes                                                                                                                                                                                                             |

## The live runs, newest first

### 2026-12-30: `signin`, 130 real sign-ins and none fails

[`20261230-2240-signin-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261230-2240-signin-aca&from=1798670160000&to=1798671300000)
signed a demo user in through Keycloak 130 times in seven minutes, rising
from 5 to 50 times a minute. All of them worked. A whole sign-in is seven
requests, from the hub's sign-in token to the finished session:

|                    |     Result | Target |
| ------------------ | ---------: | -----: |
| Sign-ins that work | 130 of 130 |   99 % |
| Median             |     212 ms |        |
| p95                |     448 ms |        |
| p99                |     664 ms |        |
| Slowest            |      1.3 s |    3 s |

77 % of the request time is the login itself, the password and the two redirects
after it. Keycloak used at most 4 % of its one core and the web app 11 %; both
stayed at one replica. Postgres ran at 13 % CPU and gained burst credits, from
110 to 112.

So Keycloak is a single point of failure, with its one replica, but not a
bottleneck at 50 sign-ins a minute. The run does not show its limit: at less
than one sign-in a second they hardly ever overlapped. k6 ran inside the Azure
environment and loads no scripts or images, so a person's browser takes longer.

### 2026-12-30: `soak`, two hours without slowing down

[`20261230-0922-soak-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261230-0922-soak-aca&from=1798622580000&to=1798629900000)
held 50 users for two hours: 177,815 requests, every target met, and the last
quarter of an hour as fast as the first. Postgres ended with the burst credits
it started with. 375 requests (0.21 %) failed in two bursts of 15 and 10
seconds, when connections were reset at the hub's public address; the cause is
not known ([the measurements](2026-12-edc-1-0-measurements.md#the-soak-run)).

### 2026-12-29: `stress` to 400 users, and nothing fails

[`20261229-1726-stress-aca-nosticky`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1726-stress-aca-nosticky&from=1798565220000&to=1798566780000)
took the steps of 2026-12-21 again, after every fix since then and with sticky
sessions off: 95,599 requests, none failed. Throughput rises with each step, to
167 requests a second at 400 users, where it fell to 34 before. The API, page
and NLQ targets hold over the whole run. Contract negotiations are the first
limit: all 769 were agreed, but at a median of 33 s with 200 users and 261 s
with 400. Neo4j and the control plane reach their CPU limits at 400
([the measurements](2026-12-edc-1-0-measurements.md#the-stress-run-again)).

### 2026-12-29: `spike` with sticky sessions off

`size-ui.sh` turned the UI's sticky sessions off at 15:44, and
[`20261229-1535-spike-aca-nosticky`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1535-spike-aca-nosticky&from=1798559100000&to=1798559640000)
repeated the run of 13:10: 12,511 requests instead of 8,955, none failed, and
the API p95 fell from 7.13 s to 1.35 s. The busiest UI replica took 29 % of the
requests instead of 81 %. Pages are slow only in the first minute, while more
replicas start. Negotiations still queue: all 117 were agreed, at a median of
50 s ([the measurements](2026-12-edc-1-0-measurements.md#the-spike-with-sticky-sessions-off)).

### 2026-12-29: `spike` again, and nothing fails

[`20261229-1307-spike-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1307-spike-aca&from=1798549680000&to=1798550220000)
ran the jump from 10 to 200 users to its end: 8,955 requests, none failed. On
2026-12-21 it was aborted after 2 minutes on `/api/catalog` timeouts. It still
misses its latency targets, for two reasons: one UI replica took 81 % of the
requests and reached 98 % of its CPU, and 60 negotiations started within 35
seconds were all agreed, but after a median of 87 s
([the measurements](2026-12-edc-1-0-measurements.md#the-spike-again)).

### 2026-12-23 to 2026-12-25: four fixes, and a run after each

The control plane moved to 1 vCPU and two workers for good
([ADR-120](../ADRs/ADR-120-the-control-plane-gets-a-whole-core-and-two-workers.md)).
The `load` run after it showed the catalogue query holding Neo4j at 100 %;
each fix after that was followed by the same `load`, 50 users for 15 minutes:

| Run                                                                                                                                                                   | What was new                                                                                                                                                                       | Requests        | Failed     | API p95 | Page p95 | Agreed     | Thresholds                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ---------- | ------- | -------- | ---------- | ------------------------- |
| [`20261225-1448-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261225-1448-load-aca&from=1798210080000&to=1798211220000) | the task list no longer waits for its store ([#1538](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1538))                                                            | 19,375 (21.1/s) | **0.00 %** | 280 ms  | 105 ms   | 223 of 223 | all held                  |
| [`20261224-1225-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261224-1225-load-aca&from=1798115100000&to=1798116180000) | the UI on a whole core per replica ([ADR-061](../ADRs/ADR-061-the-ui-scales-out-on-whole-cores.md))                                                                                | 19,220 (21.2/s) | **0.00 %** | 717 ms  | 86 ms    | 214 of 214 | all held                  |
| [`20261224-1004-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261224-1004-load-aca&from=1798106640000&to=1798107720000) | the catalogue query reads each list on its own ([#1528](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1528))                                                         | 17,819 (19.6/s) | **0.00 %** | 984 ms  | 1.46 s   | 198 of 198 | checks missed             |
| [`20261223-0804-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0804-load-aca&from=1798013040000&to=1798014120000) | ADR-120, and the caches of [#1506](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1506) and [#1515](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1515) | 12,502 (13.7/s) | **0.00 %** | 21.2 s  | 379 ms   | 84 of 84   | API p95 and checks missed |

Before that `load`, on the same morning,
[`20261223-0744-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0744-contracts-aca&from=1798011840000&to=1798012200000)
and
[`20261223-0750-contracts-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0750-contracts-stress-aca&from=1798012200000&to=1798013040000)
agreed every negotiation, 87 and 655. The slowest API route left is
`/api/tasks`. k6 is one address and the ingress keeps an address on one UI
replica, so these runs measure one replica. In one page:
[EDC 1.0.0 under load](../developer/edc-1-0-under-load.md); in full:
[the measurements](2026-12-edc-1-0-measurements.md#adr-120-on-the-live-hub).

### 2026-12-22: why negotiation stopped at 0.71 a second

`contracts-stress` ran with tracing on and the IdentityHub at 0.5 vCPU, then
six times with 1, 2 and 4 workers on the control plane.

- The time goes to waiting between the steps of a negotiation, not to the
  steps: EDC handles them on one worker by default. The IdentityHub is not a
  limit ([the trace](2026-12-edc-1-0-measurements.md#the-trace-one-worker-for-every-negotiation-step)).
- 1 vCPU with two workers agreed 539 negotiations, against 367 at 0.5 vCPU
  with one. Four workers stalled the hub at 10 users
  ([the six runs](2026-12-edc-1-0-measurements.md#more-workers-on-azure)).

### 2026-12-21: EDC 1.0.0, the whole suite and two scalability changes

The first runs after the move to the final EDC release, and the first `load`
and `stress` runs in which the EDC pages do real work, so they are not
comparable one to one with October's. Every run, the
comparison and the bottlenecks: [the measurements](2026-12-edc-1-0-measurements.md); in one page: [EDC 1.0.0 under load](../developer/edc-1-0-under-load.md) ([#1451](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1451)).

- Contract negotiation does not scale with users: 0.71 agreements per second
  at the control plane's 0.5 vCPU, 0.96 at 1 vCPU. EDC's default NATS fetch
  made it worse, so the fetch of one task stays.
- In the mixed runs the control plane is at 100 % from 50 users, Neo4j at
  100 % of 2 vCPU from about 100. The UI (49 % of six replicas in `stress`)
  and Postgres (41 % at most) are no longer limits.
- Both changes were put back the same evening. 1 vCPU came back on 2026-12-23,
  with ADR-120.

### 2026-11-11 evening: contracts with transfers

The scenario now waits for each agreement and transfers on it. Two runs on
Azure,
[`20261111-1847-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261111-1847-contracts-aca&from=1794422760000&to=1794423300000)
on a cold stack and
[`20261111-1856-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261111-1856-contracts-aca&from=1794423300000&to=1794423840000)
on a warm one: 0 failed requests, every negotiation agreed and every transfer
`STARTED` in the connector (115 in all, 37 more refused for want of a permit,
all on the DSP audit chain), and both over the API SLO (p95
1.37 s, 1.58 s). The transfer POST stays under 1 s; the slow calls are
`GET /api/transfers`, which reads the newest 200 transfer processes, and the
catalogue request. Details in
[EDC sizing under load](../developer/edc-sizing-under-load.md#transfers-under-load-the-evening-runs).

### 2026-11-11: contracts at the ADR-089 sizes

The first `contracts` runs that negotiated for real, against the Java EDC
apps halved by [ADR-089](../ADRs/ADR-089-the-java-edc-apps-shrink-to-what-they-use.md).
[`20261111-1232-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261111-1232-contracts-aca&from=1794400260000&to=1794400800000)
held every threshold: 559 requests, 0 failed, checks 99.28 %, p95 775 ms.
The two runs before it found two bugs in the scenario (the compose DSP address,
then an offer sent without its policy), and the first of them shows that no
October `contracts` run on Azure negotiated at all. The report, with each EDC
app's CPU and memory against its new size, is
[EDC sizing under load](../developer/edc-sizing-under-load.md).

### 2026-10-06 evening: load and stress after the fixes of the day

Stack: Neo4j at 2 vCPU and 4 GiB ([ADR-056](../ADRs/ADR-056-neo4j-grows-to-2-vcpu-and-4-gib.md)), the graph views capped at the
newest 30 access events ([#580](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/580)), the onboarding agent's retry loop fixed ([#581](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/581)),
the task store on the Flexible Server ([#589](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/589)).

| Run                                                                                                                                                                       | Users             | Requests        | Failed     | p95 all / API / pages / NLQ       | Verdict                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | --------------- | ---------- | --------------------------------- | ------------------------------------------------------------ |
| [`20261006-2115-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-2115-load-aca&from=1791321300000&to=1791322320000)     | 50 for 15 min     | 19,509 (21.5/s) | **0.00 %** | 146 ms / 155 ms / 43 ms / 217 ms  | every SLO held, checks 99.97 %                               |
| [`20261006-2140-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-2140-stress-aca&from=1791322800000&to=1791324300000) | 50 to 400, 20 min | 81,518 (63.6/s) | **0.00 %** | 3.35 s / 3.53 s / 3.23 s / 4.93 s | latency SLOs crossed from 200 users on; every answer correct |

The ceiling was the UI: three replicas of half a core at 99 % CPU from the
400-user stage on, Neo4j at 0.82 of its 2 cores and 2.66 GB of 4 GiB, the
proxy at 0.06 cores. The errors in the logs were the UI calling the EDC
management API at the wrong address (about 8,900 404 lines in the stress run),
which [#648](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/648) pins on every deploy; the EDC pages did no real work in these runs,
so the next `load` after it moves the numbers.

What changed because of it: [ADR-061](../ADRs/ADR-061-the-ui-scales-out-on-whole-cores.md),
a whole core per UI replica, up to six replicas on an HTTP concurrency rule of
15, applied by [`scripts/azure/size-ui.sh`](../../scripts/azure/size-ui.sh); a deploy now waits while a run is on
(`LOAD_TEST_RUNNING`), because a merge on 2026-10-06 redeployed the UI and the
proxy in the middle of a run.

### 2026-10-06 afternoon: the first stress run to 400 users

| Run                                                                                                                                                                       | Users         | Requests      | Failed           | p95 API / pages / NLQ        | Verdict                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------- | ---------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`20261006-1728-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-1728-stress-aca&from=1791307740000&to=1791309060000) | 50 to 400     | 84,624 (66/s) | **0.00 %**       | 3.19 s / 2.8 s / 4.35 s      | all stages reached; Neo4j did not restart after [ADR-056](../ADRs/ADR-056-neo4j-grows-to-2-vcpu-and-4-gib.md)                                                                                             |
| [`20261006-1455-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-1455-load-aca&from=1791298500000&to=1791299520000)     | 50 for 15 min | 10,000+       | 0.03 %           | pages and API under the SLOs | with [#580](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/580) and [#579](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/579) deployed; both audit chains intact after the run |
| [`20261006-1152-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-1152-load-aca&from=1791287580000&to=1791288600000)     | 50 for 15 min |               | 0                | 151 ms overall               | with [#576](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/576); ran beside the onboarding agent's retry loop ([#577](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/577))    |
| [`20261006-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-stress-aca&from=1791274440000&to=1791275580000)           | 50 to 400     |               | 2.1 % at the end | `/api/graph` 64 s at the end | aborted at about 300 users: Neo4j killed for memory (exit 137)                                                                                                                                            |
| [`20261006-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-load-aca&from=1791273300000&to=1791274320000)               | 50 for 15 min |               | 0                |                              | the morning baseline inside the environment                                                                                                                                                               |

The morning stress run found Neo4j's ceiling by memory; the afternoon run,
after [`size-neo4j.sh`](../../scripts/azure/size-neo4j.sh) (2 vCPU, 4 GiB, heap 1.5 GiB, page cache 1 GiB), reached
400 users with no failed request and moved the ceiling to the UI. A load run in
between (`20261006-1359-load-aca`) failed on latency because the onboarding
agent was retrying a stuck credential request thirty times a second in the
background ([#577](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/577)); the fix ([#581](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/581)) went out before the evening runs.

### 2026-10-05: the baseline

The first runs against the live hub, from a laptop in Berlin, with the
platform's side from Azure Monitor: [the Azure baseline](2026-10-baseline.md).
50 users for 15 minutes passed with no failed request but an API p95 of
1.8 s, with `/api/graph` at 10 s; the audited queries hit the proxy's rate
limit (83.6 % 429 before [#534](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/534), 23.2 % after). Neo4j at 97 % of its 2 GiB was
the first ceiling. The same suite against [the compose stack](2026-10-05-local.md)
on a laptop, for comparison: load passes every SLO at 50 users, stress breaks
between 100 and 200 users on the UI's CPU.

![Load and stress test dashboard, 50 users against ehds.mabu.red on 2026-10-05](img/2026-10-05-load-azure.png)

## Where the platform stands

The [production readiness assessment of October 2026](2026-10-production-readiness.md)
reads these runs together with the security work and the ADRs against the
[Well-Architected](https://learn.microsoft.com/en-us/azure/well-architected/pillars) and [Cloud Adoption](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/) frameworks, pillar by pillar: what is in
place, what is open, and what stands between the demonstrator and an
operable platform.

## What the dashboard shows

The **Load and stress test** dashboard ([`observability/grafana/dashboards-azure/load-stress-test.json`](../../observability/grafana/dashboards-azure/load-stress-test.json))
has three rows, each filtered by the run's `testid`:

- **Load (k6): what the test is doing**: virtual users, requests per second,
  failed requests, p95 per group (pages, API, NLQ), the slowest endpoints.
- **Server side: the proxy**: requests and p95 by route, rate-limit refusals,
  the audit chain's records per transaction, the log lines of this run.
- **Containers**: CPU and memory of the UI, the proxy, Neo4j, Keycloak and the
  connectors, replicas, and the Flexible Server's burst credits.

The **EDC contracts and transfers** dashboard ([`mvhd-edc-dsp`](../operations/dashboards.md#edc-contracts-and-transfers)) follows the
negotiations and transfers a `contracts` run drives through the connectors.
How to read a result, hypothesis by hypothesis, is in the
[runbook](../knowledge/runbooks/load-and-stress-test.md).

## The runs still to do

1. The cost per 1,000 requests, from [Cost Management](https://learn.microsoft.com/en-us/azure/cost-management-billing/costs/overview-cost-management) over the window of
   the `soak` run of 2026-12-30.
2. Optional: many sign-ins at the same moment, to find Keycloak's limit. `signin`
   stops at 50 a minute.

Each run inside office hours, announced, one at a time; a deploy waits while a
run is on. The procedure is the [runbook](../knowledge/runbooks/load-and-stress-test.md);
the open items are tracked in [#571](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/571).

## Reproduce

```bash
scripts/azure/run-load-test.sh load            # inside Azure, as a Container Apps job
ABORT_ON=failures scripts/azure/run-load-test.sh stress
load-tests/run.sh load azure                   # from a laptop, metrics to a local Grafana
```

The sessions are forged for ten users per persona and handed to the job as a
secret; nothing real signs in. The suite, its scenarios and its thresholds are
documented in [`load-tests/README.md`](../../load-tests/README.md).
