# #1386: openEHR as an EHDS source

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-29 · [All documents](../../README.md) · Previous: [Issue triage](issue-triage-2026-11-24.md) · Next: [EEHRxF epics](eehrxf-epics-2026-11.md)

<details open>
<summary>Contents</summary>

- [Where it stands (2026-12-26)](#where-it-stands-2026-12-26)
- [Design note: the EU Health Data API over an openEHR holder (A5)](#design-note-the-eu-health-data-api-over-an-openehr-holder-a5)
- [Carried forward from A5](#carried-forward-from-a5)
- [Carried forward from A4](#carried-forward-from-a4)
- [Carried forward from A3 path 1](#carried-forward-from-a3-path-1)
- [Carried forward from A2](#carried-forward-from-a2)
- [Carried forward from A1](#carried-forward-from-a1)

</details>

<!-- docs-index:end -->

Issue: [#1386](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1386)
(plan and checklist), concept in Discussion
[#1385](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1385),
decision in [ADR-116](../../ADRs/ADR-116-openehr-is-an-optional-source-through-ehrbase-openfhir-and-eos.md).
The issue's checklist is the record; this file says where the work stands.

## Where it stands (2026-12-26)

| Step                            | State                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A0 decision record              | Done: ADR-116, accepted 2026-12-22 (#1468)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| A1 compose overlay              | Done: [`docker-compose.openehr.yml`](../../../docker-compose.openehr.yml), all six services healthy locally; findings in [`services/openehr/README.md`](../../../services/openehr/README.md#what-a1-found)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| A2 templates and test data      | Done: EPS patient summary and KDS lab report from openFHIR 3.0.8 in [`services/openehr/`](../../../services/openehr/); all nine hub documents round-trip, report in [`scripts/openehr/report/roundtrip.md`](../../../scripts/openehr/report/roundtrip.md); findings in [`services/openehr/README.md`](../../../services/openehr/README.md#what-a2-found); discharge report waits for a mapping set                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| A3 two paths                    | Path 1 done: [`scripts/openehr/path1.py`](../../../scripts/openehr/path1.py) loads the CDR's compositions through openFHIR and the L3 loader into L3 and L4, report in [`scripts/openehr/report/path1.md`](../../../scripts/openehr/report/path1.md), findings in [`services/openehr/README.md`](../../../services/openehr/README.md#what-a3-path-1-found); path 2: with the vocabulary subset (A9) Eos converts all nine compositions into OMOP, report in [`scripts/openehr/report/vocabulary.md`](../../../scripts/openehr/report/vocabulary.md); [`scripts/openehr/path2.py`](../../../scripts/openehr/path2.py) loads Eos's rows into L4 next to path 1's on the comparison graph only ([ADR-119](../../ADRs/ADR-119-path-2-lives-in-l4-only-on-the-comparison-graph.md)), row against row in [`scripts/openehr/report/path2.md`](../../../scripts/openehr/report/path2.md), findings in [`services/openehr/README.md`](../../../services/openehr/README.md#what-path-2-in-l4-found). Both results in one page on the site: [openEHR to FHIR and OMOP](../../developer/openehr-results.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| A4 graph model                  | Done: [`scripts/openehr/templates.py`](../../../scripts/openehr/templates.py) writes [`register-openehr-templates.cypher`](../../../neo4j/register-openehr-templates.cypher): `OpenEhrTemplate` in L2 with `MAPS_TO` its EEHRxF profile (validated false until A5) and its term bindings as `CodeMapping` in L5; path 1 links each import's `Provenance` to its template; findings in [`services/openehr/README.md`](../../../services/openehr/README.md#what-a4-found)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| A5 EEHRxF out of the CDR        | Validation done (#1489): openFHIR's output for the nine compositions is the source `openehr` of the EEHRxF validation ([`validation-report.json`](../../../scripts/eehrxf/validation-report.json)), shown on `/eehrxf`, never counted; none of it passes, findings in [`services/openehr/README.md`](../../../services/openehr/README.md#what-a5-found). Opt-out black-box test done: [`optout.py`](../../../scripts/openehr/optout.py), report in [`optout.md`](../../../scripts/openehr/report/optout.md). EU Health Data API: design note below. Access log (Art. 9) done: [`access_log.py`](../../../scripts/openehr/access_log.py) copies the CDR's commits onto the record chain and path 1 records its reads, report in [`access-log.md`](../../../scripts/openehr/report/access-log.md). Patient Summary (Art. 7) done: [`export.py`](../../../scripts/openehr/export.py) has the hub's builder write the documents from a graph of path 1's records, 6/6 pass the EPS profiles, and the laboratory reports, 3/3 pass the EU lab profiles, both in CI, report in [`export.md`](../../../scripts/openehr/report/export.md). The `EHR_ACCESS` test (Art. 8) open                                                                                                                                                                                                                                                                                                                                                                                                                           |
| A6 secondary use                | HealthDCAT-AP done: [`register-openehr-dataset-hdcatap.cypher`](../../../neo4j/register-openehr-dataset-hdcatap.cypher) describes the CDR's dataset (openEHR, FHIR and OMOP CDM as standards, the templates on its distribution); served by the proxy it passes the Release 9 SHACL, report in [`scripts/openehr/report/dataset.md`](../../../scripts/openehr/report/dataset.md), findings in [`services/openehr/README.md`](../../../services/openehr/README.md#what-a6-found). opt-out before Eos done: [`scripts/openehr/eos.py`](../../../scripts/openehr/eos.py) sends Eos only the EHRs that are neither opted out at the hub nor marked not queryable in the CDR, and purges a person who opts out after an export, report in [`scripts/openehr/report/eos.md`](../../../scripts/openehr/report/eos.md), findings in [`services/openehr/README.md`](../../../services/openehr/README.md#what-the-opt-out-in-front-of-eos-found-a6). SPE release checked: [`scripts/openehr/spe.py`](../../../scripts/openehr/spe.py) shows the SPE loader carries every openEHR record and L4 row into one workspace with its provenance fields and the `OptedOut` label, report in [`scripts/openehr/report/spe.md`](../../../scripts/openehr/report/spe.md); the permit chooses the data since [ADR-121](../../ADRs/ADR-121-the-permit-chooses-what-an-spe-workspace-receives.md) (accepted): the loader takes the patients of the datasets the permit `GRANTS_ACCESS_TO`, for the SPE whose holder holds them, so AlphaKlinik's dataset goes to SPE-1 only; open: the Provenance nodes stay on the hub |
| A9 operations                   | Vocabulary subset done: [`scripts/openehr/vocabulary.py`](../../../scripts/openehr/vocabulary.py) builds it from the public OHDSI service, the repository holds only [`manifest.json`](../../../services/openehr/vocabulary/manifest.json) (ids and codes, #1384); the records as a seed for a hub without the stack: [`hub_seed.py`](../../../scripts/openehr/hub_seed.py) ([ADR-127](../../ADRs/ADR-127-the-live-hub-gets-its-openehr-records-as-a-seed.md), accepted 2026-12-26), not loaded on Azure; the stack on Azure and the SNOMED value set check not started                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| A7 dataspace profile (optional) | Built: AlphaKlinik offers `dataset:alphaklinik-openehr-cdr` over DSP under its own id, and the proxy releases it only under a data permit ([ADR-128](../../ADRs/ADR-128-the-openehr-offer-checks-its-permit-at-every-read.md), accepted 2026-12-26); negotiated and pulled on the local stack, findings in [`services/openehr/README.md`](../../../services/openehr/README.md#what-a7-found); not registered on Azure; follow-up: the hub's other offers are held to the permit for their own dataset too, and record ids are pseudonymised ([ADR-130](../../ADRs/ADR-130-a-dataspace-offer-is-held-to-the-permit-for-its-own-dataset.md), accepted 2026-12-26)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| A10 conformance                 | Suite done: [`scripts/openehr/run-cdr-conformance.sh`](../../../scripts/openehr/run-cdr-conformance.sh) checks a CDR over the REST API and AQL only (templates, round trip, path 1's and Eos's AQL, EEHRxF findings); EHRbase 2.40.0 passes, report in [`scripts/openehr/report/conformance/ehrbase-v2.40.0.md`](../../../scripts/openehr/report/conformance/ehrbase-v2.40.0.md), run in CI; no other CDR yet                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Xt-EHR 1.0.0 drift              | Checked: [`scripts/openehr/xtehr_drift.py`](../../../scripts/openehr/xtehr_drift.py) reads freshEHR's annotations (written for Xt-EHR 0.2.1) against 1.0.0: of 110 paths 76 valid, 27 moved, 6 gone, header and device obligations unmapped; report in [`scripts/openehr/report/xtehr-drift.md`](../../../scripts/openehr/report/xtehr-drift.md), findings in [`services/openehr/README.md`](../../../services/openehr/README.md#do-freshehrs-mappings-fit-xt-ehr-100); rewritten by [`scripts/openehr/xtehr_rewrite.py`](../../../scripts/openehr/xtehr_rewrite.py) into [`freshehr-xtehr-1.0.0.patch`](../../../scripts/openehr/report/freshehr-xtehr-1.0.0.patch): 101 of 107 paths at 1.0.0, 6 without successor left for freshEHR ([report](../../../scripts/openehr/report/xtehr-rewrite.md)); offering it to freshEHR waits on approval                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| A8 tests and UI                 | CI job [`openehr-roundtrip.yml`](../../../.github/workflows/openehr-roundtrip.yml): starts EHRbase and openFHIR from the overlay, runs the round trip and fails when the committed compositions, report or openFHIR FHIR (the EEHRxF `openehr` source) differ from a fresh run (ADR-079, no `continue-on-error`); Docs: the demo page [`openehr-demo.md`](../../developer/openehr-demo.md), published at `/docs/developer/openehr-demo`, with pictures taken by `capture-screenshots-openehr.spec.ts`; Playwright journey done: [`60-openehr-to-spe.spec.ts`](../../../ui/__tests__/e2e/journeys/60-openehr-to-spe.spec.ts) (J1130 to J1136) walks source, EEHRxF findings, catalogue, permit, the SPE loader's release and the revocation on the seeded graph, in CI. UI: `/eehrxf` lists the openEHR source since A5; the graph explorer is retired, so `/overview` marks a patient's diagnosis an openEHR CDR recorded with its template and composition (`ui/src/lib/record-source.ts`, passed through the profile route); no new route, so no Bruno request                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

## Design note: the EU Health Data API over an openEHR holder (A5)

The question in #1386: can the EU Health Data API facade (E2 of
[#1143](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1143),
[EU Health Data API](https://build.fhir.org/ig/euridice-org/eu-health-data-api/en/)
1.0.0-ballot) proxy openFHIR for a holder whose records live in an openEHR
CDR? A note only; E2 decides whether to build.

Two ways to answer a FHIR request for such a holder:

1. **From the graph.** Path 1 has already taken the CDR's compositions into
   L3, and the proxy's FHIR facade (`/fhir/*`,
   [`fhir.ts`](../../../services/neo4j-proxy/src/routes/fhir.ts)) serves L3
   with a `CapabilityStatement` (`/fhir/metadata`). Nothing new is needed
   for search, and the Art. 71 filter of ADR-062 applies as for any record
   (the A5 black-box test shows it does for records from openEHR).
2. **Through openFHIR on request.** The facade finds the patient's EHR by
   subject with AQL, reads the compositions over ITS-REST, sends each to
   openFHIR's `tofhir` and returns the result. The answer is as fresh as the
   CDR, and the hub keeps no copy.

Recommendation: the first for search and `$export`, the second only for a
document the holder must produce at the time of asking (a Patient Summary
for Art. 7, E3), and only after openFHIR's output passes the EEHRxF
validation. Reasons:

Tested since (A5, [`export.md`](../../../scripts/openehr/report/export.md)):
the first way gives a valid Patient Summary for a record that came only from
the CDR, 6 of 6 documents, once the builder stops passing on openFHIR's
zoneless date-times. So Art. 7 needs no openFHIR proxy either; the second
way stays for a document the graph does not hold.

- A5 found that openFHIR's output passes no EEHRxF profile: no subject and
  no Patient, date-times without a zone, missing `fullUrl`. A facade that
  proxied it would serve invalid FHIR, or repair it on the way out, which
  is a mapping layer of its own in the wrong place. The repairs belong in
  the FHIRconnect mappings upstream.
- ADR-116 keeps openEHR a source, never the hub's store, and has the hub
  reach a CDR only through ITS-REST and AQL. The second way stays inside that
  (AQL to find, ITS-REST to read), but every request becomes a CDR round
  trip and an openFHIR call; the first answers from one store.
- The opt-out has one place to hold in the first way. In the second, the
  facade must apply the hub's opt-out record before it asks the CDR, since
  the A5 test shows EHRbase does not apply `is_queryable` to a query.
- SMART scopes, `$export` and the `CapabilityStatement` the API asks for are
  the same work in both ways and belong to E2, not to #1386.

## Carried forward from A5

- openFHIR's FHIR has no subject and no Patient, writes date-times without a
  zone and leaves out `fullUrl` on the Composition and DiagnosticReport:
  upstream reports (openFHIR or the FHIRconnect mappings), to be filed only
  with Matthias's go.
- The KDS output is no EU lab report (collection, no `category` on the
  Observations, no composition extension); an EEHRxF lab mapping set closes it.
- `kds-condition-de` flags `recordedDate` on openFHIR's Conditions only: not
  traced yet.
- EHRbase 2.40.0 returns an EHR with `is_queryable: false` to AQL and serves
  its compositions: a CDR's own flag is no filter, the hub's opt-out record is
  (optout.py). Path 1 could read the flag as an opt-out signal; an ADR-062
  question, not decided here.
- EHRbase 2.40.0 records commits and no reads, so the Art. 9 log shows who
  wrote at the holder and the hub's own reads, never a direct reader of the
  CDR. A demonstrated gap: an EHRbase enhancement issue with the failing test,
  only with Matthias's go.
- The patient's `/overview` shows the record chain since 2026-12-29: who
  wrote to the CDR, the hub's reads there, and imported documents (journey
  61). A hub that runs no import, such as the live one, has no such events.
- `EHR_ACCESS` (Art. 8) needs FerroEHR, whose BUSL-1.1 licence question to its
  author is open.
- What path 1 keeps out of the graph cannot be in an exported Patient
  Summary: a refused composition (P2), allergies (the loader writes no
  `AllergyIntolerance`), medications (openFHIR's EPS output has none). Loading
  allergies is a loader change of its own.

## Carried forward from A4

- The eleven SNOMED CT concepts EPS binds are not in the graph, so their
  `CodeMapping` nodes have no `TO_CODE`; a terminology seed with them (or
  #1384) closes that.
- `MAPS_TO` stays `validated: false`: A5 validated openFHIR's output and
  none of it passes.

## Carried forward from A3 path 1

- openFHIR 3.0.8 overwrites the second item of a list longer than ten
  (`sliceForOccurrence`): reported as
  [openFHIR/openfhir#198](https://github.com/openFHIR/openfhir/issues/198);
  path 1 refuses such a composition until it is fixed.
- `load_fhir_neo4j.py` writes no AllergyIntolerance and no DiagnosticReport;
  A5 decides whether path 1 needs them (A4 left them out).
- The loader keys records by FHIR id alone, so two documents with the same
  ids share nodes across Patient nodes.

## Carried forward from A2

- Path 1 cannot match round-tripped resources to L3 nodes by identifier:
  match by patient, code and date.
- Medication summary and immunizations are not in the EPS template; a
  template and mappings for them, and for the discharge report, are upstream
  contributions (#1386 Part B).
- Empty EPS sections need the template's fixed absence statement; report it
  upstream with the case from `roundtrip.md`.
- A further mapping set needs tenants or distinct model names: openFHIR keeps
  one model mapper per name.

## Carried forward from A1

- The OMOP vocabulary subset and the CDM foreign keys come together; Eos's
  `omop-db` has neither yet.
- Eos keys rows with `integer` from its own sequences; the L4 loader maps to
  the ADR-098 key (`BIGINT`, ADR-112).
- `services/openehr/omocl/` is mounted into Eos only once it holds a mapping:
  Eos parses every file there.
