# Load, stress and spike tests: results and dashboards

What the live hub at <https://ehds.mabu.red> does under load, measured with the
[k6](https://github.com/grafana/k6/releases/tag/v2.3.0) suite in [`load-tests/`](../../load-tests/) and recorded on the platform's
Grafana. This page is the index: every run, what it found, what changed
because of it, and the runs still to do. The detailed reports are linked, and
every live run has its dashboard link.

The dashboards need a sign-in on <https://grafana.ehds.mabu.red> and show
data only while the stack is up (it stops off hours, [ADR-053](../ADRs/ADR-053-everything-stops-off-hours.md)). Prometheus keeps the
k6 series for 90 days, across the stop, so a link works that long; the October
and November runs had already aged out under its earlier 15 days. Each link
opens the **Load and stress test** dashboard on the run's `testid` and time
range; the raw k6 summaries are on the laptop that ran them
(`load-tests/results/<testid>*`) and in the issues.

| Scenario           | What it does                                                | Last run live     | Result                                                                                                                                                                                                                                                    |
| ------------------ | ----------------------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `smoke`            | 1 user, 30 s, every endpoint once                           | 2026-12-21, 15:01 | passes (EDC 1.0.0)                                                                                                                                                                                                                                        |
| `load`             | 50 users, 15 min, the persona mix                           | 2026-12-21, 16:28 | **fails on latency** on EDC 1.0.0, the first run with the EDC pages working: 0.08 % failed, API p95 3.98 s, 11 of 75 negotiations agreed in 60 s; at 1 vCPU for the control plane 0 failed and all 143 agreed ([report](2026-12-edc-1-0-measurements.md)) |
| `audited`          | 1 to 20 parallel NLQ queries through the audit chain        | 2026-10-05        | passes after [#534](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/534) and [#536](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/536) (per-user rate limit)                                                                    |
| `contracts`        | up to 10 users negotiating and transferring through the EDC | 2026-12-21, 15:06 | **fails on latency** (API p95 1.06 s), 0 failed; agreements p50 / p95 3.3 / 11.4 s, half the November time ([report](2026-12-edc-1-0-measurements.md))                                                                                                    |
| `contracts-stress` | 5, 10, 20, 40 users negotiating, 3 min each                 | 2026-12-21, 16:02 | 0 failed; negotiation capped at 0.71 agreements per second, 0.96 at 1 vCPU ([report](2026-12-edc-1-0-measurements.md))                                                                                                                                    |
| `stress`           | 50, 100, 200, 400 users, abort on failed requests           | 2026-12-21, 15:37 | 400 users, 1.00 % failed; peak 52 req/s at 200 users; ceiling the control plane, then Neo4j ([report](2026-12-edc-1-0-measurements.md))                                                                                                                   |
| `spike`            | a sudden jump to many users and back                        | 2026-12-21, 16:23 | aborted after 2 min: 30 of 2,694 failed, `/api/catalog` timing out with Neo4j at 100 % ([report](2026-12-edc-1-0-measurements.md))                                                                                                                        |
| `soak`             | a steady load for two hours                                 | not yet           | after `spike`; measures the Postgres burst credits                                                                                                                                                                                                        |
| `signin`           | 5 to 50 sign-ins a minute against Keycloak                  | not yet live      | compose: 12 of 127 sign-ins over 3 s                                                                                                                                                                                                                      |
| `proxy`            | the proxy alone, 5 to 25 users                              | not yet live      | needs a job inside the environment; compose passes                                                                                                                                                                                                        |

## The live runs, newest first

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
- Both changes were put back the same evening.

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

1. ~~`stress` with whole-core UI replicas~~: done on 2026-12-21; the UI peaked
   at 49 %, the API SLO broke at 50 users on the control plane, not the UI
   ([report](2026-12-edc-1-0-measurements.md)).
2. ~~`spike`~~ (done on 2026-12-21), then `soak` for two hours: the Postgres burst credits (hypothesis
   4 of the runbook) and the cost per 1,000 requests from [Cost Management](https://learn.microsoft.com/en-us/azure/cost-management-billing/costs/overview-cost-management) over
   the soak window.
3. `signin` live: whether sign-in is a singleton (hypothesis 6).
4. ~~`load` once more with the EDC pages doing real work~~: done on
   2026-12-21 ([report](2026-12-edc-1-0-measurements.md)).
5. `contracts-stress` with the IdentityHub at 0.5 vCPU and a trace of the
   negotiation steps under load: the second serial step behind the ceiling of
   0.71 agreements per second.

Each inside office hours, announced, one at a time; a deploy waits while a run
is on. The procedure is the [runbook](../knowledge/runbooks/load-and-stress-test.md);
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
