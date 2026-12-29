# Fewer hops per negotiation: rollout and measurement

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-21 · [All documents](../../README.md) · Previous: [Data plane on Azure](dataplane-on-azure.md) · Next: [The CFM fork](cfm-fork.md)

<details open>
<summary>Contents</summary>

- [0. Before](#0-before)
- [1. Merge the PR](#1-merge-the-pr)
- [2. EDC images with the agent, and the DID cache](#2-edc-images-with-the-agent-and-the-did-cache)
- [3. Collector and dashboard](#3-collector-and-dashboard)
- [4. Measure at 0.25 vCPU (IdentityHub as today)](#4-measure-at-025-vcpu-identityhub-as-today)
- [5. Measure at 0.5 vCPU](#5-measure-at-05-vcpu)
- [6. Decide and clean up](#6-decide-and-clean-up)
- [Afterwards](#afterwards)
- [The waits between the steps (measured on compose, 2026-12-19)](#the-waits-between-the-steps-measured-on-compose-2026-12-19)

</details>

<!-- docs-index:end -->

Issue [#1430](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1430), decision [ADR-111](../../ADRs/ADR-111-fewer-hops-per-negotiation-on-azure.md), from discussion [#1429](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1429). Planned for Monday 2026-12-21, office hours, the stack started.

What reaches Azure how:

| Change                                         | Reaches Azure by                                        |
| ---------------------------------------------- | ------------------------------------------------------- |
| Warm-up at UI start, SSE on the negotiate page | merging the PR (`deploy-azure.yml`: UI and proxy)       |
| Proxy: state stream, negotiation timings       | merging the PR                                          |
| OTel agent in the EDC images                   | `push-edc1-images.sh` + `migrate-edc-to-v1.sh app …`    |
| DID cache one hour (CP, IdentityHub)           | `migrate-edc-to-v1.sh app controlplane` / `identityhub` |
| NATS: one task per fetch (control plane)       | `migrate-edc-to-v1.sh app controlplane`                 |
| Collector keeps EDC traces, timings panel      | `16-observability-app.sh`                               |
| Tracing on and off                             | `trace-edc.sh on` / `off`                               |
| IdentityHub at 0.5 vCPU                        | `EDC_IH_CPU=0.5 EDC_IH_MEMORY=1Gi size-edc.sh …`        |

Each step changes the live hub: run it on Matthias's go, not during anyone else's k6 run (ADR-092), and one at a time.

## 0. Before

```bash
az login                                        # one hour of session (conditional access)
~/.claude/scripts/az-pim-activate.sh --check
scripts/azure/migrate-edc-to-v1.sh check        # images and databases now
scripts/azure/migrate-edc-to-v1.sh backup       # every app's YAML, for rollback
scripts/azure/trace-edc.sh check
scripts/azure/size-edc.sh --check
```

Write down the three EDC image tags `check` prints: they are the rollback.

## 1. Merge the PR

Checks green, then merge. The deploy workflow ships the UI and the proxy (about 15 minutes). Then:

- The UI log shows the warm-up about 30 s after each replica starts:
  `[warmup] DSP: 5 of 5 catalogue requests answered across 5 contexts in … ms`
  ```bash
  az containerapp logs show -n mvhd-ui -g rg-mvhd-dev --tail 200 --follow false | grep warmup
  ```
- On https://ehds.mabu.red/negotiate, start a negotiation as the researcher: the progress box shows `FINALIZED` without a pause of up to 3 s. In the browser's network tab, `events?participantId=…` is an `eventsource` request that ends after `finalized`.

## 2. EDC images with the agent, and the DID cache

```bash
DOCKER_CONTEXT=orbstack scripts/azure/push-edc1-images.sh build
scripts/azure/push-edc1-images.sh push
export EDC1_TAG="$(scripts/azure/push-edc1-images.sh tag)"
scripts/azure/migrate-edc-to-v1.sh app issuerservice
scripts/azure/migrate-edc-to-v1.sh app identityhub
scripts/azure/migrate-edc-to-v1.sh app controlplane
scripts/azure/migrate-edc-to-v1.sh diff         # the DID cache is a meant difference
scripts/azure/trace-edc.sh check                # "agent in image", tracing=off
```

Each `app` waits until its revision is healthy. The settings blocks replay what the apps run with, plus `EDC_DID_RESOLVER_CACHE_EXPIRY=3600000` on the control plane and the IdentityHub, and on the control plane the four NATS settings of "The waits between the steps" below, as `-D` in `JAVA_TOOL_OPTIONS`. A negotiation on the negotiate page must still reach `FINALIZED`. Rollback of one app: `scripts/azure/migrate-edc-to-v1.sh rollback <name>`.

## 3. Collector and dashboard

```bash
scripts/azure/16-observability-app.sh
scripts/azure/16-observability-app.sh --check
```

A full run rebuilds the image and rotates Grafana's Keycloak client secret and admin password (both stay in Key Vault and ACA, never printed). On https://grafana.ehds.mabu.red, **EDC contracts and transfers** shows the tiles **Time to agreement, p50** and **p95** next to the negotiation counts.

## 4. Measure at 0.25 vCPU (IdentityHub as today)

```bash
scripts/azure/trace-edc.sh on                   # restarts the three apps: caches are cold now
az containerapp logs show -n mvhd-controlplane -g rg-mvhd-dev --tail 20 --follow false   # still logging?
scripts/azure/run-load-test.sh contracts fewer-hops-cold-025
scripts/azure/run-load-test.sh contracts fewer-hops-warm-025
```

Before the load test, count the task retries of 2 s (see "The waits between the steps" below): on EDC 1.0.0 there should be none, since a task not found is retried after 100 ms.

```bash
az containerapp logs show -n mvhd-controlplane -g rg-mvhd-dev --tail 2000 --follow false | grep -c "retrying in PT2S"
```

Note the start and end of each run. For each, set Grafana's time range to it and read the p50 and p95 tiles. In **Explore > Tempo**, search `service.name=edc-controlplane`, open the trace of one `POST …/negotiations/request`, and write down every outgoing call with its duration: that is the hop map of #1429, corrected.

The first run after the restart is the cold one only for its first negotiations; the warm-up of step 1 does not run here, because the UI does not restart.

## 5. Measure at 0.5 vCPU

```bash
EDC_IH_CPU=0.5 EDC_IH_MEMORY=1Gi scripts/azure/size-edc.sh mvhd-identityhub
scripts/azure/run-load-test.sh contracts fewer-hops-cold-05
scripts/azure/run-load-test.sh contracts fewer-hops-warm-05
```

## 6. Decide and clean up

```bash
scripts/azure/trace-edc.sh off
# only if the IdentityHub's hops did not get clearly shorter at 0.5 vCPU:
scripts/azure/size-edc.sh mvhd-identityhub
```

Post on #1430: the hop map with times, and p50 and p95 for the four runs. Keeping 0.5 vCPU needs an ADR amending ADR-089 and `EDC_IH_CPU` in `env.sh`. The next step (signature STS, co-location, Vault cache) is chosen by what dominates the trace.

## Afterwards

- A re-seed of the identity layer (`edc-reseed-identity-layer.yml`, mode `apply`) restarts the control plane and the IdentityHub itself, so no stale DID document is kept for the hour. A key rotated any other way needs the same restart.
- The negotiation timings are on the proxy at `/audit/chains/dsp/negotiation-timings?from=<ms>&to=<ms>[&loadTest=<id>]` (internal ingress; Grafana's Infinity datasource reads it).

## The waits between the steps (measured on compose, 2026-12-19)

A negotiation is eight steps on the consumer's control plane (`NegotiationProcessorsImpl.process…`). Each step ends by storing a task and publishing it on the NATS stream `cn-stream`; the next step starts when the control plane's pull consumer fetches it. With EDC's defaults that fetch asks for 100 messages and waits up to 100 ms for them (`edc.nats.cn.subscriber.batch-size` 100, `max-wait` 100). One task never fills a batch of 100, so every step waits the full 100 ms first. With the OTel agent on, the steps start about 92 ms apart:

![Eight negotiation steps in Tempo with the default fetch, about 92 ms apart; the trace takes 949 ms](img/2026-12-19-negotiation-steps-fetch-batch-100.png)

With a batch of one, a fetch returns as soon as the task is there, and the next step starts 3 to 15 ms after the last one. The same negotiation, traced the same way, takes 416 ms:

![The same eight steps with a fetch batch of one, 3 to 15 ms apart; the trace takes 416 ms](img/2026-12-19-negotiation-steps-fetch-batch-1.png)

To find these in Grafana: **Explore > Tempo**, query the trace id, then filter `span.name =~ Processors`, turn off **Show all spans** and press **Expand all**.

A fetch that returns at once exposes a race that the 100 ms wait used to hide: the first task is published before the management API's transaction commits, so the subscriber looks for it, does not find it (`Task not found`) and gives it back. On RC9 the delay was `edc.negotiation.send.retry.base-delay.ms` × 2, which is **2 s** by default: with batch 1 alone, one negotiation in four took 2.3 s, and the measurements below lowered the base delay to 50 ms to make it 100 ms. EDC 1.0.0 retries a task not found after its own delay, `edc.nats.cn.subscriber.notfound.retry.delay.ms` (100 ms, doubled per delivery, [eclipse-edc/Connector#6382](https://github.com/eclipse-edc/Connector/pull/6382)), so the hub sets only the four fetch keys.

Measured with the agent off, eight negotiations each, warm runs 3 to 7 (J1091, time from the 201 to `finalized` on the state stream, and to the transfer link on the page):

| EDC       | Settings                                   | FINALIZED at the connector | Page shows it |
| --------- | ------------------------------------------ | -------------------------- | ------------- |
| 1.0.0-RC9 | defaults                                   | 715–793 ms                 | 769–854 ms    |
| 1.0.0-RC9 | batch-size 1, prefetch 1, base-delay 50 ms | 271–308 ms                 | 316–381 ms    |
| 1.0.0     | defaults                                   | 695–786 ms                 | 753–822 ms    |
| 1.0.0     | `cn` batch-size 1, prefetch 1              | 254–307 ms                 | 294–372 ms    |

On 1.0.0 (2026-12-19) neither setting logged a `Task not found` or a retry (`retrying in`). The final release keeps the wait: traced with the agent on, a warm negotiation with the defaults starts its eight steps 90 to 93 ms apart (trace `541d144775b8a3e9986077b85ad2bd09`, 807 ms). With a batch of one, a step that follows the consumer's own step starts 7 to 11 ms later, and the 62 to 81 ms gaps left are the provider's answers (trace `60c507ab1eeb4f4fa1e2a3877b1ff31a`, 494 ms).

The settings, as environment of the control plane (the `tp` keys do the same for transfers):

```yaml
edc.nats.cn.subscriber.batch-size: "1"
edc.nats.cn.subscriber.prefetch: "1"
edc.nats.tp.subscriber.batch-size: "1"
edc.nats.tp.subscriber.prefetch: "1"
```

They are in `docker-compose.jad.yml` and in the control plane's settings in `migrate-edc-to-v1.sh` (as `-D`, because `batch-size` cannot be spelled as an `EDC_` variable); on compose, warm runs 3 to 7 then took 283–420 ms to FINALIZED (RC9 with the two `send.retry` keys, which the 1.0.0 upgrade removed again). On Azure each wait is the same 100 ms, so the gain is the same 0.4 to 0.5 s per negotiation; it is not what makes Azure take seconds. The fetch of a batch of 100 (in v1.0.0, of `workers + prefetch`) that waits up to `max-wait` for it is still EDC's default there.
