# ADR-134: The Eclipse TCKs run on the pull requests that can break them

Date: 2026-12-29

**Status:** Proposed
**Supersedes:** decision 1 of [ADR-074](ADR-074-e2e-and-compliance-suites-run-nightly-when-main-changed.md) for the two Eclipse TCK jobs, as [ADR-079](ADR-079-e2e-runs-on-pull-requests-and-fails-visibly.md) did for the Playwright suite
**Relates to:** [ADR-031](ADR-031-checks-must-assert.md), [ADR-076](ADR-076-edc-1-runtimes-are-built-here.md)
**Tracks:** [#1578](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1578)

## Status

Accepted when the pull request that adds `.github/workflows/eclipse-tck.yml`
is merged.

## Context

The Eclipse DSP and DCP TCKs test the hub's control plane, IdentityHub and
IssuerService as a protocol peer. They ran only in the nightly, so a change
that broke the protocol was found up to a day after its merge. Each takes two
to three minutes.

They could not simply move in front of the merge, because they were red
without a cause in the change. Between 2 and 29 December, 8 of the two jobs'
runs failed:

- **Four times Maven Central answered 429** while the launchers were built. It
  refuses the runner's address, not a burst: on 4, 22 and 23 December four
  tries over six minutes were all refused, from the first file on. Waiting,
  which the build did, does not help.
- **Once the DSP TCK timed out in one test** (19 December). EDC 1.0.0
  publishes the next step of a negotiation to NATS inside the transaction that
  saves its state (`TaskServiceImpl.create`, `NatsTaskPublisher.created`). When
  the subscriber is faster than the commit, `ContractNegotiationTaskExecutorImpl`
  finds the old state, logs "is in state 'REQUESTED', expected 'OFFERING'" and
  acknowledges the step. The negotiation then never moves on. None of 13 green
  reports has that line.
- **Three times the DCP TCK got a 401** where the verifier should accept (20,
  21 and 29 December), each time in another test. The report did not say why:
  the control plane names the reason only at DEBUG.

## Decision

1. **`eclipse-tck.yml` holds both kits.** It runs on a pull request that
   changes what they test: `runtimes/edc/`, `docker-compose.tck.yml`,
   `docker-compose.dcp-tck.yml`, `jad/dsp-tck/` and the two scripts.
   `compliance.yml` calls the same file, so the nightly keeps the full set and
   nothing is defined twice.
2. **Not on the rest of `jad/`, nor on `docker-compose.jad.yml`.** The kits run
   on stacks of their own. A change there cannot turn them red, and a green run
   would claim something it did not test. The nightly's own suites cover it.
3. **After a 429 the launcher build uses a mirror of Maven Central at once**
   (`runtimes/edc/build-launcher.sh`). The first try always asks Maven Central
   alone, and only a 429 is tried again.
4. **The DSP kit gets one second run for the fault in EDC, and only for it.**
   The script looks for the warning above in the connector's log. The second
   run decides, the first report is kept, and the run carries a warning. Any
   other failure is red at once.
5. **The verifier under test logs at DEBUG**, so a refusal names its reason.
6. **It is not a required check.** A workflow with a paths filter reports
   nothing on the other pull requests, and a required check that never reports
   blocks them.
