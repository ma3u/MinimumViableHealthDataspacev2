# The openEHR demo: a hospital's openEHR records in the EHDS hub

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-29 · [All documents](../README.md) · Previous: [Moving the SPE to Contrast](../spe-contrast-migration.md) · Next: [openEHR to FHIR and OMOP](openehr-results.md)

<details open>
<summary>Contents</summary>

- [Connect your own openEHR system](#connect-your-own-openehr-system)
- [What runs](#what-runs)
- [Run it](#run-it)
- [1. The record in the hospital](#1-the-record-in-the-hospital)
- [2. The patient sees where a diagnosis came from](#2-the-patient-sees-where-a-diagnosis-came-from)
- [3. The researcher finds the dataset](#3-the-researcher-finds-the-dataset)
- [4. The data holder sees what the validator says](#4-the-data-holder-sees-what-the-validator-says)
- [What we measured](#what-we-measured)
- [Limits](#limits)
- [Stop it](#stop-it)
- [Read more](#read-more)

</details>

<!-- docs-index:end -->

Many hospitals keep their records in an [openEHR](https://specifications.openehr.org/)
clinical data repository (CDR), not in FHIR. This demo shows what the hub does with
such a hospital: it reads the repository through its own API, turns the records
into FHIR and OMOP, and shows every record's origin to the patient, the researcher
and the data holder. The hospital changes nothing.

All people and organisations here are fictional. The demo runs on a laptop: **no
openEHR software runs on the live hub**
([ADR-116](../ADRs/ADR-116-openehr-is-an-optional-source-through-ehrbase-openfhir-and-eos.md)
keeps it an option that is off by default). A seed can bring the result there: the
same records with their openEHR source, and the catalogue entry
([ADR-127](../ADRs/ADR-127-the-live-hub-gets-its-openehr-records-as-a-seed.md),
accepted 2026-12-26). Steps 2 and 3 below work on a hub that has it. Step 4 works on every hub,
since the validation results come with the UI. Step 1 needs the CDR itself.

## Connect your own openEHR system

Your system stays as it is. The hub reads it through the openEHR REST API and AQL,
and never writes to it once it is connected.

```mermaid
flowchart LR
  subgraph H["Your hospital"]
    CDR["openEHR CDR<br/>REST API and AQL"]
    MAP["Templates and<br/>FHIRconnect mappings"]
  end
  subgraph I["Integration Hub"]
    OF["openFHIR<br/>openEHR to FHIR R4"]
    G["Graph: records<br/>with their origin"]
    OUT["Opt-out filter<br/>(Art. 71)"]
    CAT["Catalogue entry<br/>HealthDCAT-AP"]
  end
  SPE["Secure processing<br/>environment"]
  CDR -->|"read only"| OF --> G --> OUT -->|"data permit"| SPE
  MAP --> OF
  G --> CAT
```

| Step                | You provide                                        | The hub does                                                                                                                         | Today                                                                                 |
| ------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| 1. Check the system | A **test** system with a login that may write      | Runs [four checks](../../services/openehr/README.md#is-a-cdr-ready-for-the-hub-a10) over the API. They write and delete test records | Local. Only EHRbase is tested                                                         |
| 2. Map the records  | Your templates and their FHIRconnect mappings      | Turns each record into FHIR R4 [with openFHIR](../../services/openehr/fhirconnect/README.md)                                         | Local. Two templates: Patient Summary and German lab report                           |
| 3. Import           | A read login, and patient IDs the hub knows        | [Reads the records](../../scripts/openehr/path1.py) and notes the source of each one                                                 | Local, started by hand. The live hub can only show a seed copy                        |
| 4. Respect opt-outs | Nothing                                            | Keeps opted-out people [out of research](../ADRs/ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md)                              | Live, for every source                                                                |
| 5. Describe         | Title, contact and access body                     | Publishes a [HealthDCAT-AP entry](../../scripts/openehr/report/dataset.md)                                                           | Written by hand for the demo hospital                                                 |
| 6. Release          | A secure processing environment, and a data permit | Releases only [what the permit names](../ADRs/ADR-121-the-permit-chooses-what-an-spe-workspace-receives.md)                          | Live for the hub's own data, [local](../../scripts/openehr/report/spe.md) for openEHR |

**Not built yet**, and needed before a real hospital could connect:

- A connection that runs by itself. The import is a script written for the demo
  hospital, and it signs in with a username and password only. There is no sign-up or
  admin screen.
- Matching people. The import finds a patient by ID only.

Optional: the dataset can also be [offered over the Dataspace Protocol](../../services/openehr/README.md#offering-the-dataset-over-dsp-a7-optional)
(DSP). The steps above work without it.

One known gap: what openFHIR returns [does not pass the European profiles](#4-the-data-holder-sees-what-the-validator-says)
yet. The Patient Summary the hub builds from the same records does.

## What runs

```mermaid
flowchart LR
  CDR["EHRbase<br/>AlphaKlinik Berlin's openEHR CDR"]
  OF["openFHIR<br/>openEHR to FHIR R4"]
  EOS["Eos<br/>openEHR to OMOP"]
  G["The hub's graph<br/>FHIR R4 and OMOP CDM"]
  CMP["Comparison graph<br/>OMOP only"]
  UI["Overview, catalogue,<br/>EEHRxF validation"]
  CDR -->|"path 1: AQL"| OF --> G --> UI
  CDR -->|"path 2: AQL"| EOS --> CMP
```

| Part                                                              | What it does here                                                                                                                 | Local address                                                                                 |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [EHRbase 2.40.0](https://github.com/ehrbase/ehrbase/tree/v2.40.0) | The CDR of AlphaKlinik Berlin (fictional)                                                                                         | [localhost:8101](http://localhost:8101/ehrbase/swagger-ui/index.html), its API in the browser |
| [openFHIR 3.0.8](https://github.com/openFHIR/openfhir/tree/3.0.8) | Maps openEHR to FHIR R4 with FHIRconnect mappings                                                                                 | [localhost:8102](http://localhost:8102/health)                                                |
| [Eos](https://github.com/SevKohler/Eos)                           | Maps openEHR to OMOP CDM 5.4, for comparison only ([ADR-119](../ADRs/ADR-119-path-2-lives-in-l4-only-on-the-comparison-graph.md)) | localhost:8103                                                                                |

The CDR holds nine records (openEHR calls them compositions) of six fictional
people: six European Patient Summaries and three laboratory reports.

## Run it

You need the [full local stack](stack-and-environment.md#two-ways-to-run-it) with its
seed data (sign-in needs its Keycloak), about 4 GB more Docker memory, and Python 3.10
or later with `pip install neo4j`. The hub is then at `localhost:3003`; the demo
accounts are in the [README](../../README.md#demo-users--roles).

```bash
# 1. The CDR, openFHIR and Eos. The first start takes about five minutes.
docker compose -f docker-compose.openehr.yml up -d --build --wait

# 2. Fill the CDR with the nine records (about 20 seconds)
python3 scripts/openehr/roundtrip.py

# 3. Read them from the CDR into the hub's graph
python3 scripts/openehr/path1.py load --known-only --uri bolt://localhost:7687
```

`--known-only` leaves out the records of people your graph does not hold and names
them. Without it the first such person stops the import. Step 3 can be repeated: a
diagnosis or lab value the patient already has is confirmed, not written twice.

Step 2 also rewrites the committed report and samples; `git status` shows whether
your run differs from ours.

## 1. The record in the hospital

Ask the CDR for the diagnoses of patient P1. The query is
[AQL](https://specifications.openehr.org/releases/QUERY/latest/AQL.html), openEHR's
own query language; the login is the overlay's local default.

```bash
export OPENEHR_USER=ehrbase-user OPENEHR_PASSWORD=ehrbase-local
curl -s -u "$OPENEHR_USER:$OPENEHR_PASSWORD" -H 'Content-Type: application/json' \
  http://localhost:8101/ehrbase/rest/openehr/v1/query/aql -d @- <<'JSON'
{"q": "SELECT p/data[at0001]/items[at0002]/value/value AS diagnosis, c/uid/value AS composition FROM EHR e CONTAINS COMPOSITION c CONTAINS EVALUATION p[openEHR-EHR-EVALUATION.problem_diagnosis.v1] WHERE e/ehr_status/subject/external_ref/id/value = 'P1'"}
JSON
```

It returns seven diagnoses, all from one composition: asthma, chronic sinusitis,
hypertension, obesity, type 2 diabetes, stress and respiratory distress.

## 2. The patient sees where a diagnosis came from

Sign in as `patient1` and open [localhost:3003/overview](http://localhost:3003/overview).
Click **Hypertension** in the scene.

![The patient's overview with the details of the diagnosis Hypertension: code 38341003, source "openEHR CDR, template EPS Patient Summary" and the composition's identifier](img/openehr-demo-diagnosis.png)

The panel names the source, the openEHR template and the composition, so the
diagnosis can be found in the CDR again. Filling the CDR again (step 2) makes new
compositions, so your identifiers differ from the picture.

In the picture's graph the FHIR seed already had this diagnosis. The import
confirmed it and recorded the CDR as a source, and did not write a second one.

## 3. The researcher finds the dataset

Sign in as `researcher` and search the
[catalogue](http://localhost:3003/catalog?search=openEHR) for `openEHR`.

![The catalogue entry "AlphaKlinik Berlin openEHR records (synthetic)": publisher AlphaKlinik Berlin, access body MedReg DE, conforms to openEHR, with its tables and columns](img/openehr-demo-catalogue.png)

The description is HealthDCAT-AP and
[passes the official Release 9 SHACL check](../../scripts/openehr/report/dataset.md).
A data permit for this dataset releases these patients to their holder's secure
processing environment only
([ADR-121](../ADRs/ADR-121-the-permit-chooses-what-an-spe-workspace-receives.md),
[check](../../scripts/openehr/report/spe.md)).

## 4. The data holder sees what the validator says

Sign in as `clinicuser` and open [localhost:3003/eehrxf](http://localhost:3003/eehrxf).
Under **What we validated** the CDR is a source of its own.

![The list of validated sources on the EEHRxF page, with "openEHR CDR via openFHIR": 60 resources, optional hub input, never counted](img/openehr-demo-eehrxf-source.png)

Choose **View resources** at _Condition (EU core)_ and the source `openehr`.

![The validation viewer for Condition (EU core): the openEHR record Asthma fails with 4 errors, a missing subject and a date-time without a time zone](img/openehr-demo-eehrxf-condition.png)

This is the demo's most useful finding. **What openFHIR returns does not pass the
European profiles**: 0 of 35 results
([the causes](../../services/openehr/README.md#what-a5-found)). It names no patient, and
it writes date-times without a time zone. The "53/53 pass" on the left counts the
hub's other sources, not these.

**What the hub builds from the same records does pass.** Once they are in the graph,
the hub's own Patient Summary (EHDS Art. 7) is valid in
[6 of 6 documents](../../scripts/openehr/report/export.md). Four of the six hold openEHR
records; for the other two people nothing was imported, and the report says why. All
three laboratory reports are valid too, with every value unchanged. What the CDR does not
give back is the laboratory's name and the reference ranges.

## What we measured

The two paths in detail: [openEHR to FHIR and OMOP, what arrives](openehr-results.md).

| Question                               | Result                                                                                                                | Report                                                                     |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Does the CDR take the hub's documents? | All 9 stored; the 6 Patient Summaries only after a fixed text for empty sections                                      | [Round trip](../../scripts/openehr/report/roundtrip.md)                    |
| What reaches the graph?                | 29 records: 16 diagnoses, 12 lab values, 1 procedure. No medications: the template's mappings return none             | [Path 1](../../scripts/openehr/report/path1.md)                            |
| Do openFHIR and Eos agree?             | All 10 lab values and 15 of the 16 diagnoses of path 1 match a row from Eos                                           | [Path 2](../../scripts/openehr/report/path2.md)                            |
| Does an opt-out hold (Art. 71)?        | Yes, in the hub. EHRbase itself does not apply its own flag to a query                                                | [Opt-out](../../scripts/openehr/report/optout.md)                          |
| Is every access logged (Art. 9)?       | The CDR's 9 writes and the hub's 9 reads are. EHRbase records no reads, so a direct reader of the CDR leaves no trace | [Access log](../../scripts/openehr/report/access-log.md)                   |
| Would another CDR work?                | The same checks run against any CDR through the openEHR API; only EHRbase is tested so far                            | [Conformance](../../scripts/openehr/report/conformance/ehrbase-v2.40.0.md) |

## Limits

- One composition, P2's Patient Summary, is refused on purpose: openFHIR 3.0.8 repeats
  one diagnosis and drops another when a list is longer than ten
  ([openFHIR#198](https://github.com/openFHIR/openfhir/issues/198), fixed on 2026-12-24 but
  not released yet). So P2's diagnoses show no openEHR source.
- Allergies are not loaded yet.
- To log the hub's reads (Art. 9), add `--audit-proxy http://localhost:9090` to step 3.
  The patient then sees in the overview who wrote to the record and when the hub read it.

## Stop it

```bash
docker compose -f docker-compose.openehr.yml down      # keeps the CDR's data
docker compose -f docker-compose.openehr.yml down -v   # deletes it
```

Records already in the hub's graph stay there.

## Read more

- Every finding, step by step: [services/openehr/README.md](../../services/openehr/README.md)
- How the records are modelled in the graph: [openEHR as a source](../knowledge/datamodels/openehr-source.md)
- The plan and what is open: [#1386](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1386);
  the discussion: [#1385](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1385)
- Take the pictures again: [`capture-screenshots-openehr.spec.ts`](../../ui/__tests__/e2e/capture-screenshots-openehr.spec.ts)
