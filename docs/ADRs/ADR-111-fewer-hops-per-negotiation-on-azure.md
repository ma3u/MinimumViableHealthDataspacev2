# ADR-111: Fewer hops per negotiation on Azure: measure, cache DIDs for an hour, push the agreement

Date: 2026-12-19

**Status:** Proposed (2026-12-19). Code in the PR for [#1430](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1430); the Azure steps run on Monday 2026-12-21 by [the runbook](../knowledge/runbooks/fewer-hops-rollout.md).
**Relates to:** [ADR-045](ADR-045-observability-and-regulatory-audit-trail.md) (the audit callback and the collector), [ADR-053](ADR-053-everything-stops-off-hours.md) (the morning start), [ADR-078](ADR-078-edc-1-on-container-apps-without-cfm.md), [ADR-089](ADR-089-the-java-edc-apps-shrink-to-what-they-use.md) (stays: Java EDC, right-sized). From discussion [#1429](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1429).

## Context

The same control plane agrees in 1.0 s (p50) on the compose stack and in 6.2 to 11.4 s on Azure ([EDC sizing under load](../developer/edc-sizing-under-load.md)). The difference is the deployment, not the language: each DSP message makes about seven network calls warm and ten cold (STS token, IdentityHub signing, DID resolution, presentation query, issuer status list, Postgres, NATS), each through the Container Apps ingress to an app with 0.25 or 0.5 vCPU. That hop map is read from config and upstream sources; nobody has traced it. And the numbers themselves sit on k6's poll ticks (1, 3, 6, 11, 19 s), while the negotiate page adds up to 3 s of its own polling on top of what a person waits.

The target is p50 ≤ 2 s and p95 ≤ 5 s on Azure, with the DSP and DCP TCKs green.

## Decision

1. **Measure before cutting deeper.** The EDC images carry the OpenTelemetry Java agent, idle until `JDK_JAVA_OPTIONS` names it (`scripts/azure/trace-edc.sh on|off`). While on, the collector keeps every EDC trace. Time to agreement is computed from the connector's own callback events on the `dsp` audit chain (first event to `FINALIZED`, at the connector's time), served by the proxy and shown in Grafana. k6's poll ticks stop being the measurement.
2. **DID documents are cached for an hour on Azure**, not five minutes, on the control plane and the IdentityHub (`edc.did.resolver.cache.expiry`). The hub's DIDs do not change during a day; the identity-layer re-seed, which does change them, restarts both apps. Compose and CI keep the default and the TCK stacks keep 0, because their seeds re-create DIDs while the runtimes run.
3. **The UI server warms the dataspace up when it starts:** one catalogue request per participant context, in a ring, so the first negotiation of the day does not pay for the cold DID and status-list hops. Catalogue requests only, so nothing reaches the audit trail. `EDC_WARMUP=false` switches it off.
4. **The negotiate page is told, not only polled.** The proxy already receives every negotiation state as an audit callback; it now also publishes each one, once it is on the chain, to a per-process server-sent event stream, which the UI passes on after checking the negotiation exists for that participant context. The page re-reads the negotiation when a state arrives. The 3 s poll stays as the fallback (static site, a second proxy replica, a broken stream).
5. **The IdentityHub runs at 0.5 vCPU for the measurement** and keeps it only if its hops get clearly shorter; then ADR-089 is amended by a new ADR. Otherwise it goes back to 0.25.

Not decided here, each waiting for the trace: the signature STS (`edc.iam.sts = signature`, Vault transit; removes the STS hops from the sending side, gated by the DCP TCK), co-locating the control plane, IdentityHub and Vault in one Container App, an in-process Vault cache, and sending same-plane DSP messages over `localhost`.

## Consequences

- A key rotated outside the re-seed is seen by the other runtime within an hour instead of five minutes. The re-seed workflow restarts both apps; a manual rotation must do the same.
- The EDC images grow by 26 MB (the agent). With tracing on, each EDC app starts a few seconds slower and uses more memory; it is on for the measurement only.
- The audit records of connector events gain `edcEventAt`. Records written before keep their shape and hash; their timing falls back to when the proxy recorded them.
- A stream per open negotiate page is one held connection on the UI and the proxy for at most two minutes.
- Every UI start sends one catalogue request per participant context (at most ten), once.
