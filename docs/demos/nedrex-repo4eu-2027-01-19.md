# Demo: NeDRex (REPO4EU) call, 19 January 2027

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-11-30 · [All documents](../README.md) · Previous: [Demo material](README.md) · Next: [Spanish access body, 30 minutes](hdab-spain-30min-guide.md)

<details open>
<summary>Contents</summary>

- [The point to make](#the-point-to-make)
- [The journey](#the-journey)
- [Follow-up questions on the query page](#follow-up-questions-on-the-query-page)
- [Say it plainly where the hub stops](#say-it-plainly-where-the-hub-stops)
- [Rehearsal, 28 November 2026](#rehearsal-28-november-2026)
- [Live hub (30 November 2026)](#live-hub-30-november-2026)
- [Before the day](#before-the-day)

</details>

<!-- docs-index:end -->

**Call:** Tuesday 19 January 2027, 60 minutes online, in English. The demo is item 2 of the
agenda and takes 15 minutes.
**Issue:** [#1167](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1167).
**Briefing:** [`nedrex-repo4eu-call-2027-01-19.md`](../planning/future/nedrex-repo4eu-call-2027-01-19.md)
has the agenda, the questions and the mapping test.
**Live demo:** https://ehds.mabu.red · **Fallback:** https://ma3u.github.io/MinimumViableHealthDataspacev2/

## The point to make

A NeDRex disease module can become an OHDSI cohort definition that a health data access body
runs unchanged inside a secure processing environment, and only aggregate counts leave it. The
demo shows the hub's half of that: dataset, permit, query, and the rheumatoid arthritis cohort
built from NeDRex 2.2.13. It ends on what we need from NeDRex.

## The journey

All on-screen steps use one persona, `researcher` (PharmaCo Research AG, data user). The permit
appears on the query page itself, so nobody has to sign in as a second persona. Steps 5 to 7
are files on GitHub. Open them in tabs before the call.

| #   | Min  | Where                                                                                                                                                    | What to show                                                                                                                                                                                                                                                                                                          |
| --- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 1:00 | `/catalog`                                                                                                                                               | HealthDCAT-AP Release 8 catalogue. Open "Synthea Synthetic FHIR R4 Patient Cohort" (AlphaKlinik Berlin): FHIR R4, transformed to OMOP CDM. Everything is synthetic, every organisation fictional.                                                                                                                     |
| 2   | 1:30 | `/query`, "Policy Scope" and "Data permits (Art. 68)"                                                                                                    | The access body's permit `hdab-medreg-pharmaco-2026-001` for the OMOP CDM v5.4 Analytics Warehouse: purposes allowed, re-identification prohibited, valid until 2028-12-31. The query engine enforces it (ODRL).                                                                                                      |
| 3   | 2:00 | `/query`, type **Patients with rheumatoid arthritis**                                                                                                    | One row: Rheumatoid Arthritis, its patients and share (live hub: 23 patients of 423; re-measure the share before the walk, below). Point at "k = 5" and "ODRL Enforced", then open "Cypher" to show the query the question became.                                                                                    |
| 4   | 1:00 | `/query`, chip **Patients with diabetes**                                                                                                                | Three rows. Two of them show `<5`: groups under five never leave. That is the same rule the cohort run in step 6 follows.                                                                                                                                                                                             |
| 5   | 3:00 | Briefing, "Mapping test against the hub"                                                                                                                 | The hub's 31 SNOMED CT codes against NeDRex: 20 through the disorder's SNOMED xref, 3 through ICD-10, 8 not at all. Rheumatoid arthritis: 69896004 to `mondo.0008383`, 77 DrugCentral and 35 CTD-only indications.                                                                                                    |
| 6   | 3:00 | [`mondo-0008383.json`](../../scripts/nedrex/cohorts/mondo-0008383.json) and [its provenance](../../scripts/nedrex/cohorts/mondo-0008383.provenance.json) | The Circe JSON ATLAS imports. Concept set 0: OMOP 80809. Concept set 1: 60 RxNorm ingredients. The provenance file names NeDRex 2.2.13, CC BY 4.0, the 17 drugs with no RxNorm ingredient and the 35 CTD-only indications left out.                                                                                   |
| 7   | 2:00 | The run, below                                                                                                                                           | The cohort enters and every member was exposed to an indicated drug, prednisone and ibuprofen above all, none of the 58 DMARDs and biologics (local stack: 21, prednisone 19, ibuprofen 14; re-measure on the live hub, below). Our synthetic data has no methotrexate patient. Say that it is the generator's limit. |
| 8   | 1:30 | Briefing, "Proposed joint test"                                                                                                                          | What we ask: a DIAMOnD or ROBUST module for rheumatoid arthritis, candidate drugs with an RxNorm or UNII id, and the licence that lets the dump run inside a processing environment.                                                                                                                                  |

Total 15:00. For ten minutes, drop steps 1 and 4 and cut step 5 to two minutes.

The run of step 7, from the repository root on a stack seeded with `neo4j/seed.sh`:

```bash
python3 -I scripts/nedrex/build_cohort.py mondo.0008383 --run
```

It prints the counts as a processing environment would release them, any count below 5 shown
as `<5`. Show the printed JSON, not the terminal history; the counts are in the table above.

## Follow-up questions on the query page

If the NeDRex team asks after step 3, these two answer the cohort on `/query` too. Both
answered the wrong thing in the rehearsal of 28 November 2026 and have their own templates
since #1167's fix (`condition_medications`, `condition_by_gender`):

- "What are the most prescribed medications for patients with rheumatoid arthritis?" gives the
  medications by patients in the cohort of 23 on the live hub: prednisone 19, ibuprofen 14,
  lisinopril 5; the smaller ones show `<5`.
- "Show me patients with rheumatoid arthritis by gender" gives 13 female and 10 male on the
  live hub.

Both agree with the cohort run of step 7, which counts the same patients in OMOP.

## Say it plainly where the hub stops

- **The run in step 7 is a script, not a page.** No page imports a cohort definition yet; the
  SPE answers questions, it does not run Circe JSON.
- **The hub has no OMOP `concept_ancestor` table.** The run reaches an ingredient through its
  name in the clinical drug's name. In an OMOP CDM, the definition's `includeDescendants` does
  that.
- **The NeDRex API was not used,** only the open dump. Its platform licence is question 4 of the
  briefing.
- **The graph explorer** does not show NeDRex nodes. `/graph` is retired; the mapping is shown
  from the briefing and the provenance file instead.

## Rehearsal, 28 November 2026

Local compose stack, signed in as `researcher`, graph seeded with `seed-nedrex.cypher` and
`seed-omop-concept-ids.cypher`.

| #   | Result                                                                                                     |
| --- | ---------------------------------------------------------------------------------------------------------- |
| 1   | 41 of 41 datasets, HealthDCAT-AP Release 8; the Synthea FHIR R4 cohort from AlphaKlinik Berlin is listed   |
| 2   | Policy Scope "HDAB Approved", permit `hdab-medreg-pharmaco-2026-001`, valid until 2028-12-31               |
| 3   | Template `condition_prevalence`, k = 5, ODRL enforced: Rheumatoid Arthritis, 21, 216, 9.72                 |
| 4   | Type 2 Diabetes 16, two further diabetes rows `<5`                                                         |
| 6   | 1 condition concept, 60 drug ingredients, 17 drugs without an ingredient, 35 CTD-only indications left out |
| 7   | entry 21, after the inclusion rule 21, female 11, male 10, prednisone 19, ibuprofen 14                     |

## Live hub (30 November 2026)

The table above is the local stack. The walk runs on the live hub, which until 30 November held
only 2 patients with rheumatoid arthritis: the local stack's 200 generated patients, the
cohort's 21 among them, had never been seeded there ([#1167](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1167#issuecomment-7271626005)).
Since [#1358](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1358) the live hub's seed carries them too, so it holds 423 patients and a
cohort of 23 (the 21 and 2 from Synthea).

Measured live on 30 November ([Demo smoke run 46417661359](https://github.com/ma3u/MinimumViableHealthDataspacev2/actions/runs/46417661359), DATA_USER):

- medications in the cohort of 23: prednisone 19, ibuprofen 14, lisinopril 5;
- by gender: 13 female, 10 male.

Not yet measured live: step 3's share and step 7's cohort run. Re-measure both before the walk.

## Before the day

- [x] Rehearsal on the local stack, 28 November (above)
- [ ] Send the agenda and the questions by Tuesday 12 January 2027 (needs Matthias's go)
- [ ] Live walk on Monday 18 January on https://ehds.mabu.red as `researcher`. Read the live
      counts for steps 1, 3 and 4, and check `/query` answers step 3 with the same template.
- [ ] On the day: Tuesday is a working day, so the off-hours schedule has the stack up from
      06:17 UTC ([runbook](../knowledge/runbooks/live-demo-off-hours.md), ADR-053). Check it an hour
      before the call with `scripts/azure/check-keycloak-health.sh`.
- [ ] Open the GitHub tabs for steps 5 to 7 and the static site as fallback.
- [ ] Re-measure on the live hub step 3's share (`condition_prevalence`) and step 7's cohort run, and put the live figures in the walk table.
