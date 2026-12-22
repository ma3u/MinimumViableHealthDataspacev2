# ADR-120: The control plane on Azure gets a whole core and two NATS workers per subscriber

Date: 2026-12-22

**Status:** Accepted (2026-12-22, by the maintainer: "Accept and apply")
**Supersedes in part:** [ADR-089](ADR-089-the-java-edc-apps-shrink-to-what-they-use.md), decision 2, for the control plane only. The IdentityHub and the IssuerService keep their size.
**Relates to:** [ADR-041](ADR-041-managed-postgres-on-azure-containerised-locally.md) (Postgres B1ms), [ADR-053](ADR-053-everything-stops-off-hours.md) (off hours), [ADR-061](ADR-061-the-ui-scales-out-on-whole-cores.md) (the UI's scale rule), [ADR-084](ADR-084-the-control-plane-restarts-when-its-nats-task-streams-are-gone.md) (the NATS task streams)
**Tracks:** [#1451](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1451)

## Context

ADR-089 sized the control plane at 0.5 vCPU and 1 GiB from seven quiet days,
and said a `contracts` load run would show whether negotiation under load fits.
It does not. The EDC 1.0.0 load report
([`docs/developer/edc-1-0-under-load.md`](../developer/edc-1-0-under-load.md#more-workers-on-azure))
measured contract negotiation as the hub's first bottleneck, and on
2026-12-22 measured the two settings that move it, all four runs behind the
TLS proxy (ADR-115) with `contracts-stress` at `TIME_SCALE=0.6` and the
control plane's database pool at 8:

| run    | control plane | NATS workers | agreed | agreement p50 / p95 | API p95 | control plane CPU | Postgres peak |
| ------ | ------------- | -----------: | -----: | ------------------: | ------: | ----------------: | ------------: |
| `1554` | 0.5 vCPU      |            1 |    367 |       14.1 / 49.4 s |  1.32 s |        up to 80 % |            27 |
| `1515` | 0.5 vCPU      |            2 |    380 |       10.8 / 46.3 s |  3.71 s |        up to 95 % |            31 |
| `1658` | 1 vCPU        |            1 |    463 |        9.4 / 31.2 s |  0.67 s |        up to 50 % |            25 |
| `1843` | 1 vCPU        |            2 |    539 |        6.5 / 21.7 s |  1.36 s |        up to 86 % |            30 |

Agreement times are the connector's own, from its callback events in the
audit trail, not k6's poll points.

What the runs say:

- **EDC negotiates on one worker by default.** A trace found every
  negotiation step on one NATS subscriber thread. At 0.5 vCPU a second worker
  has no CPU to use: 380 against 367 is inside the 8 % the two one-worker runs
  differ by, and the management API slows to 3.7 s.
- **At 1 vCPU one worker leaves half the core idle**, and a second one uses
  it: 16 % more agreements than one worker, about 1.17 per second from 20
  users on, no failed request.
- **Against today's setting** (0.5 vCPU, one worker) 1 vCPU with two workers
  agrees 47 % more and halves the median wait for a researcher, from 14.1 s to
  6.5 s.
- **Four workers stalled the hub** at 10 users: the pool of 8 ran dry, the
  management API stopped answering, and the CPU sat at 64 to 74 % because it
  was waiting, not working. More workers than the pool can serve is worse than
  one.
- **The pool cannot grow on B1ms.** The Flexible Server gives users 35
  connections; the mixed `load` run peaked at 34 with the control plane's pool
  at 8. Two workers stay inside the pool, so they need no more connections.

Dynamic scaling does not reach this. Container Apps scales replicas on a rule,
as the UI does (ADR-061), but changes CPU only by a new revision, which
restarts the app. A second control plane replica would bring its own pool of 8
that B1ms has no room for, and whether two replicas share the NATS pull
consumers safely has not been tested (ADR-084 records how fragile those
streams are on Azure).

## Decision

1. **`mvhd-controlplane` gets 1 vCPU and 2 GiB.** `scripts/azure/env.sh`
   changes the defaults of `EDC_CP_CPU` and `EDC_CP_MEMORY`;
   `scripts/azure/size-edc.sh mvhd-controlplane` applies them to the live app,
   with its rollback when the new revision is not healthy in ten minutes. The
   heap ceiling stays at half the container (`EDC_JVM_HEAP_OPTS`), so 1 GiB.
2. **Two NATS workers per subscriber**, for negotiations and for transfers:
   `-Dedc.nats.cn.subscriber.workers=2` and
   `-Dedc.nats.tp.subscriber.workers=2`, from `EDC_CP_NATS_WORKERS` in
   `scripts/azure/env.sh`. `size-edc.sh` puts them into the control plane's
   `JAVA_TOOL_OPTIONS` in the same revision as its size, and gives the old
   options back with the old size when that revision is not healthy;
   `scripts/azure/migrate-edc-to-v1.sh` writes them next to the fetch settings
   when it rebuilds the app. Never more workers than the pool can serve: a
   third needs a larger pool, and so a larger Postgres tier, first.
3. **The pool stays at 8**, and the replica count at one. Scaling the control
   plane out (a second replica on a rule) is a later decision, after a compose
   test that two replicas share the task streams safely and a Postgres tier
   with the connections for a second pool.
4. **Compose keeps EDC's one worker.** It runs on a laptop beside other
   stacks, where the 4-worker run was not a fair measurement (load average 49
   on 10 cores) and 6 negotiations failed with a provider `404 Unauthorized`
   that a quiet machine has not yet explained. Compose follows when it has.

## Consequences

- **Cost.** At list price ($0.0864 per vCPU hour, $0.0108 per GiB hour, about
  280 office hours a month, ADR-053), 0.5 vCPU and 1 GiB more are about $15 a
  month, $39 if the hub ran around the clock. That is half of what ADR-089
  saved, spent where the load report found the bottleneck.
- **What a researcher sees.** The median wait from "negotiate" to an agreement
  under load falls from about 14 s to about 6.5 s, and the hub carries a
  workshop or a pilot with tens of concurrent researchers, which the report
  says 0.5 vCPU does not.
- **The management API is a little slower under negotiation load** with two
  workers than with one at the same CPU (p95 1.36 s against 0.67 s at 1 vCPU),
  still faster than today (1.32 s at 0.5 vCPU, 3.71 s with two workers there).
- **Not yet measured:** the mixed `load` run with two workers. At 1 vCPU and
  one worker it took the control plane to 94 % of its core. It runs once
  after the change; if the management API or the Postgres connections get
  worse than today's, the workers go back to one and this ADR is amended.
- **The morning start** after the off-hours stop gets a whole core, so the JVM
  starts faster than at 0.5 vCPU.
- The two follow-ups from #1451 that take work off the control plane (the
  transfer list and catalogue requests, reusing a valid agreement) add to this
  and do not replace it.

## Alternatives considered

- **Keep 0.5 vCPU and one worker.** Cheapest, and the hub's ceiling stays at
  0.71 agreements per second with a 14 s median: enough for a demo with a few
  users, not for the pilots the hub is meant to carry.
- **0.5 vCPU with two workers.** Measured: no gain in agreements, a slower
  management API.
- **1 vCPU with one worker.** Measured: 26 % more agreements than today but
  half the core idle; the second worker is free once the CPU is there.
- **Four workers, or a larger pool.** Four stalled the hub on the pool of 8; a
  larger pool needs a Postgres tier above B1ms, a cost and sizing decision of
  its own.
- **Dynamic scaling of the control plane.** Container Apps cannot change CPU
  without a new revision, and a second replica is blocked on the Postgres
  connections and an untested NATS consumer share (decision 3).
