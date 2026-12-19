# Fewer hops per negotiation: rollout and measurement

Issue [#1430](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1430), decision [ADR-111](../../ADRs/ADR-111-fewer-hops-per-negotiation-on-azure.md), from discussion [#1429](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1429). Planned for Monday 2026-12-21, office hours, the stack started.

What reaches Azure how:

| Change                                         | Reaches Azure by                                        |
| ---------------------------------------------- | ------------------------------------------------------- |
| Warm-up at UI start, SSE on the negotiate page | merging the PR (`deploy-azure.yml`: UI and proxy)       |
| Proxy: state stream, negotiation timings       | merging the PR                                          |
| OTel agent in the EDC images                   | `push-edc1-images.sh` + `migrate-edc-to-v1.sh app …`    |
| DID cache one hour (CP, IdentityHub)           | `migrate-edc-to-v1.sh app controlplane` / `identityhub` |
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

Each `app` waits until its revision is healthy. The settings blocks replay what the apps run with, plus `EDC_DID_RESOLVER_CACHE_EXPIRY=3600000` on the control plane and the IdentityHub. A negotiation on the negotiate page must still reach `FINALIZED`. Rollback of one app: `scripts/azure/migrate-edc-to-v1.sh rollback <name>`.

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
