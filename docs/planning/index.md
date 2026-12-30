# Planning index

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-30 · [All documents](../README.md) · Previous: [Roadmap and issue table](../planning-health-dataspace-v2.md) · Next: [Issue triage](current/issue-triage-2026-11-24.md)

<details open>
<summary>Contents</summary>

- [current/](#current)
- [future/](#future)
- [done/](#done)

</details>

<!-- docs-index:end -->

Work items flow `future/ → current/ → done/` — files keep their dated record and
are never deleted. Roadmap detail stays in `roadmap-phases-*.md`; the issue/ADR
tables live in [`../planning-health-dataspace-v2.md`](../planning-health-dataspace-v2.md).
Groom with `/plan`. Token budget per ADR-026: keep this index small.

## current/

- [Next, in this order](../planning-health-dataspace-v2.md#next-in-this-order): the ten issues to work on next, and what each waits for (2026-12-30)
- [issue-triage-2026-11-24](current/issue-triage-2026-11-24.md): all open issues by priority (P1 in work order) and epic; the taxonomy (epic, lane, priority, type); 7 closed
- [issue-973-cfm-0-0-7-spike](current/issue-973-cfm-0-0-7-spike.md): ADR-085 step 1: a participant registered at `/onboarding` is provisioned through CFM 0.0.7 end to end (token proxy, two activities of our own) and fetches a catalogue over DSP; dispose works since our fork; **closed 2026-12-26**
- [Roadmap to 2035: EHDS, wallets and Simpl](../planning-health-dataspace-v2.md#roadmap-to-2035-ehds-wallets-and-simpl): the dates, P1 to P3, plan #725 over issues #708 to #724, from the [gap analysis](../simpl-ehds-gap-analysis.md)
- [issue-182-german-national-wallet-integration](current/issue-182-german-national-wallet-integration.md) — German EUDI Wallet (RP contract, self-hosted verifier, wallet-provider backend) **+ the #72 citizen consent demo** it enables (W7–W9)
- [persona-journeys/registration-identification-exchange](../persona-journeys/registration-identification-exchange.md) — the seven-actor map: registration · identification · data exchange, primary and secondary use
- [sbom-and-component-updates](current/sbom-and-component-updates.md) — SBOM, automated CVE scanning, evidence-based update queue
- [issue-20-leitlinien-ingestion](current/issue-20-leitlinien-ingestion.md) — AWMF Leitlinien Layer-6 ingestion (Docling)
- [Issue #5 — completing the pentest checklist](current/issue-5-pentest-completion.md) — the five items that need a harness, not a probe; **closed 2026-10-28**
- [issue-571-after-the-load-tests](current/issue-571-after-the-load-tests.md): the UI's size (ADR-061), the live runs left (`soak`, `signin`) and the decision on the trust centre register
- [issue-1386-openehr-source](current/issue-1386-openehr-source.md): openEHR as an EHDS source (ADR-116); A0 to A6, A8 and A10 done apart from the points the file lists, the records reach the hub as a seed (ADR-127); A7 (DSP offer, optional) built, ADR-128 accepted
- [eehrxf-epics-2026-11](current/eehrxf-epics-2026-11.md): seven EHRxF epics from the xShare procurement guidance; E1 (#1144) in progress, E7 is #1145, the rest wait on discussion [#1143](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1143)

## future/

- [mii-ag-interoperabilitaet-2026-11](future/mii-ag-interoperabilitaet-2026-11.md): the MII working group, its core data set (KDS) and tooling, and what the hub takes from it; first step in PR #1260
- [issue-4-bsi-c5-production](future/issue-4-bsi-c5-production.md): BSI C5 production audit; #4 closed 2026-10-04 with the demo track done, this track is a future milestone
- [longevity-community-data-sharing](future/longevity-community-data-sharing.md) — no CVD Fox Insight exists; the behaviour lives in longevity communities. S3 journey deferred here
- [phase-26g-deferred](future/phase-26g-deferred.md) — federation observability leftovers

- [nedrex-repo4eu-call-2027-01-19](future/nedrex-repo4eu-call-2027-01-19.md): NeDRex (REPO4EU) call on 19 Jan 2027; open dump mapped to the hub's conditions, licence question, agenda; #1167
- [simpl-live-and-ehds-partners-2026-11](future/simpl-live-and-ehds-partners-2026-11.md): Simpl-Live wave 1 is procured, not applied to; EU4Health EHDS Readiness Package (Q4 2026); calls, tenders and partner analysis; discussion [#895](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/895)

- [ehds-operating-company](future/ehds-operating-company.md): what the demonstrator would need to show the operating model, not only the journey. Paper: [`../ehds-operating-company.md`](../ehds-operating-company.md)

## done/

- [issue-847-ci-minutes](done/issue-847-ci-minutes.md): CI job-minutes cut by about three quarters; nightly suites per [ADR-074](../ADRs/ADR-074-e2e-and-compliance-suites-run-nightly-when-main-changed.md) (closed 2026-11-24)
- [issue-26-healthdcat-ap-validation](done/issue-26-healthdcat-ap-validation.md) — SHACL validation + DQV source-level quality for the catalog (closed 2026-11-24, ShEx not planned)
- [issue-951-e2e-visible](done/issue-951-e2e-visible.md): E2E fails visibly and runs on the pull requests that can break it, per [ADR-079](../ADRs/ADR-079-e2e-runs-on-pull-requests-and-fails-visibly.md) (closed)
- [issue-97-edc-upgrade](done/issue-97-edc-upgrade.md) and [phase B](done/issue-97-phase-b-analysis.md): EDC 0.18 refresh, superseded by #881 (EDC 1.0); closed 2026-11-08. Upstream releases now reach #963 through Dependabot and the upstream watch
- [issue-19-nlq-researcher](done/issue-19-nlq-researcher.md): NLQ for researchers, every criterion met live (closed 2026-10-04)
- [issue-11-weekly-demo-reset](done/issue-11-weekly-demo-reset.md): superseded by ADR-053, everything stops off hours (closed 2026-10-04)
- [eudi-wallet-cluster](done/eudi-wallet-cluster.md): #22, #24, #80 closed; the German wallet continues in #182
- [issue-206-hdab-tasks](done/issue-206-hdab-tasks.md) — the access body's tasks under Regulation (EU) 2025/327, M0 to M7 (2026-09-25)
- [issue-8-federated-discovery](done/issue-8-federated-discovery.md) — Phase 26 complete (2026-07-15)
- [issue-10-azure-deployment](done/issue-10-azure-deployment.md) — ACA deployment (ADR-012)
- [issue-1-trust-center](done/issue-1-trust-center.md) — pseudonym resolution (EHDS Art. 50/51)

Older completed phases: see `roadmap-phases-01-10.md`, `-11-20.md`, `-21-24.md`
and the issue table — not backfilled here (record lives there already).
