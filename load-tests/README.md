# Load tests

k6 scenarios against the hub as its users see it (#519): forged sessions, ten users per
persona, the pages and APIs each persona opens, and a real Keycloak sign-in.
Every metric carries the run's `testid`, every request `X-Load-Test`, which the
proxy logs as `load_test`.

```bash
load-tests/run.sh smoke local      # or load | stress | spike | soak | audited | contracts | contracts-stress | proxy | signin, local | azure
```

How to run, watch and read a test: the runbook
[`docs/knowledge/runbooks/load-and-stress-test.md`](../docs/knowledge/runbooks/load-and-stress-test.md).
The Grafana dashboard is `observability/grafana/dashboards/load-stress-test.json`.

| File                 | Purpose                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------ |
| `azure/`             | The k6 image for runs inside Azure (`scripts/azure/run-load-test.sh`), metrics to the Azure Grafana    |
| `run.sh`             | Forges the sessions, picks the `testid`, runs k6 with metrics to Prometheus                            |
| `config.js`          | Scenarios, persona mix, SLOs, thresholds; everything else from the environment                         |
| `platform.js`        | The persona journeys (`browse`), the contract journey (`contracts`), `nlq`, `proxyDirect`; the summary |
| `signin.js`          | NextAuth → Keycloak login form → callback, cookies cleared after each iteration                        |
| `server-timing.js`   | Reads a route's `Server-Timing` header into `server_timing` and `slow_part` (#1451, see the runbook)   |
| `forge-sessions.sh`  | `ui/scripts/forge-bruno-session.mjs`, ten users per persona, into `.sessions.json`                     |
| `neo4j-endurance.js` | Older: ten minutes against the proxy's FHIR and OMOP routes, no session needed                         |
| `results/`           | k6 summaries and the Azure metric exports, per `testid` (git-ignored)                                  |

## Per endpoint

`K6_JSON=1 load-tests/run.sh contracts local` also writes every sample to
`results/<testid>.ndjson`. The p95 per endpoint, without Prometheus:

```bash
load-tests/p95-by-name.py load-tests/results/<testid>.ndjson
```

`STACKIT-COST-MODEL.md` is the cost model of March 2026. The readiness
assessment of that month is archived as
[`docs/loadtest/2026-03-production-readiness.md`](../docs/loadtest/2026-03-production-readiness.md);
what the platform does under load today is in the reports next to it and in
ADR-056 and ADR-061.
