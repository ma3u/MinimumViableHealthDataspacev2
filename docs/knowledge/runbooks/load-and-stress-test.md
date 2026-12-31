# Runbook: load, stress and scalability test (#519)

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-31 · [All documents](../../README.md) · Previous: [Load tests](../../loadtest/README.md) · Next: [EDC 1.0 under load](../../developer/edc-1-0-under-load.md)

<details open>
<summary>Contents</summary>

- [Before a run](#before-a-run)
- [Run](#run)
  - [Contracts and transfers (#571)](#contracts-and-transfers-571)
- [Run inside Azure (metrics on grafana.ehds.mabu.red)](#run-inside-azure-metrics-on-grafanaehdsmabured)
  - [Scale the UI (ADR-061)](#scale-the-ui-adr-061)
  - [The sign-in run](#the-sign-in-run)
- [Watch](#watch)
- [Follow the logs for errors](#follow-the-logs-for-errors)
- [After a live run](#after-a-live-run)
- [Reading the result](#reading-the-result)
- [Hypotheses and findings](#hypotheses-and-findings)

</details>

<!-- docs-index:end -->

How to run k6 against the compose stack or the live hub, watch it on the
Grafana dashboard, find the bottleneck, and keep what is needed for the report.
The tools are the common ones: [k6](https://k6.io) for the load, Prometheus and
Loki in the `grafana/otel-lgtm` container for the numbers and the logs, and the
OpenTelemetry Collector between them (ADR-045).

## Before a run

```bash
brew install k6                                            # once
docker compose -f docker-compose.observability.yml up -d   # Grafana on :3300, Prometheus on :9091
```

For the compose stack nothing else: `run.sh` reads the UI's `NEXTAUTH_SECRET`
from the container to forge one session per persona. For the live hub, export
the deployment's `NEXTAUTH_SECRET` first (`az containerapp secret show`, never
printed). A `stress`, `spike` or `soak` run against the live hub scales the apps
out and costs money: inside office hours (ADR-053), announced, and `run.sh` asks
once before it starts.

## Run

```bash
load-tests/run.sh smoke local            # one user, one minute: does the run work at all
load-tests/run.sh load local             # 50 users, 15 minutes: the expected peak
load-tests/run.sh stress azure           # 50 → 400 users, aborts when errors pass 1 % or API p95 passes 1 s
load-tests/run.sh spike azure            # 10 → 200 users in 10 seconds
load-tests/run.sh soak azure             # 50 users, 2 hours
load-tests/run.sh audited local          # NLQ only, 1 → 20 parallel: the audit chain (hypothesis 2)
load-tests/run.sh contracts local        # contracts and transfers only, 2 → 10 users: the dsp chain (#571)
load-tests/run.sh contracts-stress azure # negotiation only, 5, 10, 20, 40 users, 3 min each: the EDC's ceiling (#1451)
load-tests/run.sh proxy local            # the proxy without the UI in front (hypothesis 1)
load-tests/run.sh signin local           # real Keycloak sign-ins, 5 → 50 a minute (hypotheses 4 and 6)
```

`TIME_SCALE=0.1` shortens every stage to a tenth for a dry run. Each run has a
`testid` (`<date>-<scenario>-<target>`, or `TESTID=...`): k6 tags every metric
with it, every request carries it as `X-Load-Test`, and the proxy logs it as
`load_test`. The summary goes to `load-tests/results/<testid>.json`.

### Contracts and transfers (#571)

Browsing alone writes nothing to the contract and transfer chain, so the
dashboards **EHDS audit trail** and **EDC contracts and transfers** stayed empty under
load. Every third visit of a researcher in `browse` (and every iteration of
`contracts`) now runs the data user's DSP flow, as the negotiate and transfer
pages do: PharmaCo reads AlphaKlinik's catalogue (`GET /api/negotiations
(catalogue)`), negotiates the first offer (`POST /api/negotiations`, 201), transfers
under its data permit (`POST /api/transfers`, 201), and one time in four asks for a
dataset no permit covers (`POST /api/transfers (no permit)`, **403 expected**,
Regulation (EU) 2025/327 Art. 61(1)).

Each step is on the `dsp` chain, and **every record a run writes carries the run's id**
(`loadTest`, from `X-Load-Test`), on the query chain too. The chains cannot be
pruned, so this is how an auditor tells a load test from real use: the column
_Load test run_ in the record tables. Where the connector cannot serve the catalogue,
the hub falls back to its demo offers and the records say _Demo_; the flow and its
audit writes are the same. On Azure the connector serves it: the runs of 2026-12-21
negotiated real agreements ([report](../../developer/edc-1-0-under-load.md)).

## Run inside Azure (metrics on grafana.ehds.mabu.red)

```bash
scripts/azure/run-load-test.sh smoke                 # or load | stress | spike | soak | audited | contracts | contracts-stress | proxy | signin
ABORT_ON=failures K6_CPU=4.0 K6_MEMORY=8Gi scripts/azure/run-load-test.sh stress
```

`K6_CPU` and `K6_MEMORY` size the job (2 vCPU and 4 GiB by default); give
`stress`, `spike` and `contracts-stress` 4 vCPU and 8 GiB so k6 is never what
limits the run. The k6 text summary of a finished execution is in Log
Analytics (`ContainerAppConsoleLogs_CL`, `ContainerGroupName_s` starting with
the execution's name); `az containerapp job logs show` reads it only while the
replica still exists.

The run is the Container Apps job `mvhd-load-test` (`load-tests/azure`): k6 inside
`mvhd-env`, writing to `mvhd-observability`'s Prometheus (`:9090`, internal), so the k6
rows and the server-side rows of the dashboard both show on
<https://grafana.ehds.mabu.red>. The script forges the sessions (8 h), hands them to the
job as a secret, starts it and waits. Jobs need the PIM role `rol-ssg-prd-project_owner`
active: Container Apps Contributor has no `Microsoft.App/jobs` action.

**No merge while a run is on.** A merge to `main` redeploys the UI and the proxy
(#559 landed in the middle of the stress run of 2026-10-06). `deploy-azure.yml`
waits while a run is on, up to three hours
([ADR-092](../../ADRs/ADR-092-the-deploy-hold-reads-signals-the-deploy-job-can-read.md)):

- a run in Azure is seen as the running execution of `mvhd-load-test`; nothing
  to set or clear, `WAIT=0` included;
- `load-tests/run.sh azure` opens a deployment to the GitHub environment
  `load-test` and closes it when k6 exits. It needs `gh` signed in on the
  laptop; without it the script warns and runs anyway. After a hard kill,
  release it with `scripts/azure/hold-deploys.sh end <id>`; at four hours old
  it is ignored.

`scripts/azure/hold-deploys.sh check` shows what a deploy would see. A deploy
that cannot read either signal three times in a row fails rather than deploy;
`gh workflow run deploy-azure.yml --ref main -f ignore_load_test_hold=true`
deploys anyway, and `-f hold_check_only=true` reads the hold without deploying.

The other way round, both run scripts refuse to start while a deploy is past
its hold step, replacing the UI and the proxy or verifying the new revisions
(`scripts/azure/hold-deploys.sh deploying`; the contracts run of 2026-11-12
started three seconds before #1091's proxy deploy ended). A deploy still
building does not stop them: it sees the run and waits. `run-load-test.sh`
checks at the start and again right before the execution starts;
`load-tests/run.sh azure` checks after it has opened its hold, so no deploy
slips in between. Wait for the deploy run to finish (the message links it), or
start anyway with `DEPLOY_CHECK=skip` when the GitHub API cannot be read.

### Scale the UI (ADR-061)

The UI is one Node process per replica, and three replicas of 0.5 vCPU were
the ceiling at 200 users (2026-10-06). At 1 vCPU, 1 to 6 replicas, it is no
longer one: at most 49 % in `stress` and 65 % in `spike` on 2026-12-21. `scripts/azure/env.sh` names its size
(`UI_CPU`, `UI_MEMORY`, `UI_MIN_REPLICAS`, `UI_MAX_REPLICAS`,
`UI_SCALE_CONCURRENCY`):

```bash
scripts/azure/size-ui.sh --check     # what the app runs with now
scripts/azure/size-ui.sh             # apply; a rolling revision, no outage, not during a run
ABORT_ON=failures scripts/azure/run-load-test.sh stress   # then measure again
```

`size-ui.sh` also turns sticky sessions off, so that every replica gets
requests
([ADR-126](../../ADRs/ADR-126-the-uis-replicas-share-sign-in-state-through-the-proxys-postgres.md)).
It refuses while the app has no `UI_STATE_STORE=proxy`. After a run, check that
the replicas shared the load: Azure Monitor's `Requests` split by `podName`.

`offhours.sh` restores the replica range on the morning start, so a change
to the range is a change to env.sh and the same number in offhours.sh.

### The sign-in run

`signin` signs a demo user in through Keycloak, 5 to 50 times a minute for seven
minutes. It ran on Azure on 2026-12-30
([the result](../../loadtest/README.md#2026-12-30-signin-130-real-sign-ins-and-none-fails)):

```bash
KC_USER=researcher KC_PASSWORD=... scripts/azure/run-load-test.sh signin   # real Keycloak sign-ins
```

The Flexible Server's burst credits are the "Postgres (Flexible Server B1ms)"
panel of the Azure row; under about 10 it throttles everything that shares it,
and the answer is a General Purpose SKU. A failed sign-in during `signin` is
an event on the live realm since #571 (`scripts/azure/wire-keycloak-events.sh
--check` lists the newest), not only a WARN line in Log Analytics.

## Watch

The dashboard **Load and stress test**, filtered by the run:
<http://localhost:3300/d/mvhd-load-test/load-and-stress-test?var-testid=TESTID>
(`run.sh` prints the link).

| Row                    | What it answers                                                                                                         |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Load                   | Users, requests a second, failed share, 429s, checks passed. 429 is the rate limit, 5xx the hub, 0 no answer.           |
| Response time (client) | p95 by kind: website pages, API, NLQ, sign-in, against the SLOs (2 s, 1 s, 3 s); p95 per endpoint, sorted table.        |
| Server side (proxy)    | The same run from the proxy's log lines: requests and p95 by route, 429 and 5xx, audit records per transaction, errors. |
| Containers             | CPU, memory and network per container of the compose stack: which one saturates first.                                  |
| Azure                  | The commands below, for the live hub.                                                                                   |

The difference between the client-side and the proxy-side p95 of the same route
is the UI and the network.

## Follow the logs for errors

- Grafana, Explore, Loki:
  `{service_name=~".*(neo4j-proxy|ui).*"} |~ "(?i)\\berror\\b|exception|ECONN"` and,
  for one run, `{service_name=~".*neo4j-proxy.*"} | json | load_test="TESTID" | status >= 500`.
- Compose: `docker compose -f docker-compose.yml -f docker-compose.jad.yml logs -f --tail 20 ui neo4j-proxy | grep -iE "error|exception"`.
- Live hub, one app: `az containerapp logs show -n mvhd-ui -g rg-mvhd-dev --follow --tail 20 | grep -iE "error|exception|ECONN"`.
- Live hub, after the run, Log Analytics (the same `load_test` field):

  ```kusto
  ContainerAppConsoleLogs_CL
  | where ContainerAppName_s == "mvhd-neo4j-proxy" and TimeGenerated between (datetime(START) .. datetime(END))
  | extend j = parse_json(Log_s)
  | where tostring(j.load_test) == "TESTID"
  | summarize requests = count(), p95_ms = percentile(toreal(j.duration_ms), 95),
              errors = countif(toint(j.status) >= 500), limited = countif(toint(j.status) == 429)
      by route = tostring(j.route), bin(TimeGenerated, 1m)
  ```

## After a live run

```bash
scripts/azure/export-load-metrics.sh TESTID 2026-10-06T08:00:00Z 2026-10-06T08:20:00Z
```

writes replicas, CPU, memory, requests and restarts per app and the Flexible
Server's CPU, burst credits and connections, one row a minute, to
`load-tests/results/TESTID/`. With the k6 summary and the Grafana screenshots that
is the report: `docs/loadtest/<date>-<scenario>.md`, or a page under
`docs/developer/` for a release ([EDC 1.0.0 under load](../../developer/edc-1-0-under-load.md)). Prometheus
keeps the k6 series for 90 days (`observability/azure/Dockerfile`), so the
dashboard links in a report stay usable that long; Azure Monitor keeps the
platform's side for 93.

## Reading the result

- **429s, and the failures are all 429:** a rate limit, not capacity. The proxy
  counts per user (`X-Caller`, a hash of the session's user id: 100 requests and
  20 analytical queries a minute), per participant for callers that name no user
  (ten times that), each per proxy replica. `RATE_LIMIT_MAX`,
  `RATE_LIMIT_HEAVY_MAX`, `RATE_LIMIT_PARTICIPANT_MAX` and
  `RATE_LIMIT_PARTICIPANT_HEAVY_MAX` on `mvhd-neo4j-proxy` change the numbers.
  The forged sessions are ten users per persona for the same reason.
- **NLQ p95 climbs with parallel users while the proxy's p95 by route does not:**
  the audit chain. "Audit records per transaction" above 1 means the batch
  writer is taking the load; at 1 every query waits for its own transaction.
- **A container at 100 % CPU:** that is the ceiling. Neo4j Community has no
  cluster mode; it only gets a bigger machine. Keycloak can run
  more than one replica (it needs its cache cluster). The EDC control plane
  runs one by design (`scripts/azure/04-edc-services.sh`); whether two can
  share its NATS task streams is untested.
- **Postgres CPU credits falling:** the B1ms burst budget. Everything that shares
  the server slows down together; the next size up, or a General Purpose SKU.
- **Replicas climbing on `mvhd-ui`:** its HTTP rule (15 concurrent requests) is
  scaling it. The proxy stays at one replica (ADR-099). Whether it helps shows in the
  p95 after the new replica is up.
- **A route over its SLO, and what it waited for:** a route that sends a
  `Server-Timing` header (`/api/tasks` since #1451) has its parts in
  `k6_server_timing_seconds`, by `name` and `part`: the parts the route names,
  `handler` for the rest of its own time, and `outside` for the time the call
  spent outside the route (the network, the ingress, a UI replica too busy to
  start it). Each call over its SLO counts once in `k6_slow_part_total`, under
  the part that took longest. The parts of `/api/tasks` are `participants`
  (the participant contexts), `lists` (their negotiations and transfers; the
  header's `desc` says how many the call asked the connector for, not those
  it found in the 5 s keep or already being read for another call) and
  `store`, when the connector cannot be reached. The slow calls by
  what they waited for, then the seconds each part took over the run, as
  instant queries at the run's end:

  ```promql
  sum by (part) (last_over_time(k6_slow_part_total{testid="<id>", name="GET /api/tasks"}[<len>m]))
  histogram_sum(sum by (part) (last_over_time(k6_server_timing_seconds{testid="<id>", name="GET /api/tasks"}[<len>m])))
  ```

  k6 counts every series from zero at the start of the run, so its last value
  is the run's total. Not `increase()`: it counts from a series' first sample,
  so a part that was the slowest only once shows nothing (the one slow call of
  `20261230-1551-load-aca`).

## Hypotheses and findings

| #   | Hypothesis (from the code)                       | Finding                                                                                                                                                                                                                                                                                                                                                  |
| --- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The proxy's rate limits are shared by everyone   | Per IP: one bucket for the platform (86 of 202 queries 429 on compose). Per participant (#534): one organisation's 20 users, 4,071 of 4,871 429 live. Per user (#536): 50 users, 16,950 requests, no 429                                                                                                                                                 |
| 2   | Audited queries run one transaction at a time    | Not a ceiling: 434 ms p95 at about 16 audited queries a second live, batch writer deployed (#534)                                                                                                                                                                                                                                                        |
| 3   | The UI's in-memory limiter scales with replicas  | Known; left as is (3× at 3 replicas)                                                                                                                                                                                                                                                                                                                     |
| 4   | Postgres runs out of burst credit                | A first sign: 36 of the B1ms burst credits left at 08:45 Berlin, before any test load. Under `stress` to 400 users on 2026-12-21 the credits stayed at about 80 and CPU at 41 % at most. In `soak` on 2026-12-30, 50 users for two hours, they went from 45 to 46 at 20 to 24 % CPU: about break-even, so a longer load above 50 users would use them up |
| 5   | Neo4j is the ceiling for graph and patient pages | Yes, by memory: 97 % of 2 GiB and 45 % CPU at 50 users; `/api/graph` p95 10 s, `/api/compliance` 1.8 s, `/api/overview` 1.2 s, everything else under 0.7 s (2026-10-05 baseline, #540). At 2 vCPU and 4 GiB by CPU: 100 % from about 100 users in `stress`, memory 75 % (2026-12-21)                                                                     |
| 6   | Sign-in is a singleton                           | Yes, one Keycloak replica, but not a ceiling at 50 sign-ins a minute: 130 of 130 worked, p95 448 ms, Keycloak at most 4 % of 1 vCPU (`signin`, 2026-12-30, #1451). They hardly overlapped, so its limit is open                                                                                                                                          |
| 7   | Contract negotiation scales with users           | No: at most 0.71 agreements a second at the control plane's 0.5 vCPU, 0.96 at 1 vCPU, flat from 10 to 40 users (2026-12-21, #1451)                                                                                                                                                                                                                       |

Related: [ADR-045](../../ADRs/ADR-045-observability-and-regulatory-audit-trail.md),
[query audit chain](query-audit-chain.md), [`observability/README.md`](../../../observability/README.md).
