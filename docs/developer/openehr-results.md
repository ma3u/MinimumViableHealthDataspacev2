# openEHR to FHIR and OMOP: what arrives

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-30 · [All documents](../README.md) · Previous: [openEHR demo](openehr-demo.md) · Next: [Post-quantum cryptography](post-quantum-cryptography.md)

<details open>
<summary>Contents</summary>

- [Into openEHR and back](#into-openehr-and-back)
- [openFHIR and Eos compared](#openfhir-and-eos-compared)
- [What this means for a hospital](#what-this-means-for-a-hospital)
- [The full reports](#the-full-reports)

</details>

<!-- docs-index:end -->

A hospital that keeps its records in openEHR needs them in the European exchange format,
which builds on FHIR, for the patient (EHDS primary use). Researchers often want OMOP
(secondary use). We sent 9 fictional documents into an openEHR repository and measured
what came out again.

**In short:**

- Diagnoses, lab values, procedures and allergies come back as FHIR. Medications and
  vaccinations do not: the template used here has no place for them.
- The hub uses **openFHIR**, because one conversion serves both the patient and
  research. **Eos**, which writes OMOP directly, is there for comparison.
- Every lab value Eos found, openFHIR found too. The diagnoses differ, and every
  difference is explained below.

## Into openEHR and back

FHIR documents went through [openFHIR](https://github.com/openFHIR/openfhir/tree/3.0.8)
into [EHRbase](https://github.com/ehrbase/ehrbase/tree/v2.40.0) and back to FHIR.

<!-- round-trip:start (scripts/openehr/results_page.py) -->

| Records      | Sent | Came back |
| ------------ | ---: | --------: |
| Diagnoses    |   29 |        29 |
| Lab values   |   12 |        12 |
| Procedures   |    2 |         2 |
| Allergies    |    1 |         1 |
| Medications  |   27 |         0 |
| Vaccinations |   12 |         0 |

<!-- round-trip:end -->

The hub does not load allergies yet, so they stop after this step.

What changes on the way:

- **Record numbers are lost.** The hub finds a record again by patient, code and date.
- **Lab values keep value, code and unit**, but lose the reference range and the
  laboratory's name.
- **Long lists break.** In a list of 12 diagnoses, openFHIR 3.0.8 replaced one with
  another ([openFHIR#198](https://github.com/openFHIR/openfhir/issues/198), fixed but not
  released yet). The count is right, the content is not. The hub refuses such a document.

## openFHIR and Eos compared

Both read the same repository. A record is _in both_ when patient, code and day match.

<!-- paths:start (scripts/openehr/results_page.py) -->

| Records     | openFHIR | Eos | In both | Only openFHIR | Only Eos |
| ----------- | -------: | --: | ------: | ------------: | -------: |
| Diagnoses   |       16 |  31 |      15 |             1 |       16 |
| Lab values  |       12 |  10 |      10 |             2 |        0 |
| Procedures  |        1 |   0 |       0 |             1 |        0 |
| Medications |        0 |   0 |       0 |             0 |        0 |

<!-- paths:end -->

Why they differ:

- **The 16 diagnoses only Eos has:** 13 are from the document the hub refused (its 12,
  one of them twice), and 3 more are repeats that Eos wrote.
- **What only openFHIR has:** records of a person who opted out of research (one diagnosis,
  one procedure) and two lab values of an app account. The hub keeps them for the patient
  and never sends them to Eos.
- **3 lab values have no unit concept in Eos.** OMOP's vocabulary has no entry for the
  units of eGFR and INR.
- **Dates:** 4 of 6 visits from Eos carry the time of the conversion, not a clinical date.

## What this means for a hospital

- Check that your templates cover medications and vaccinations. The European Patient
  Summary requires a medication section.
- Have your mappings carry your own record number. The ones used here do not, so records
  can only be matched by content.
- What openFHIR returns does not pass the European profiles yet. The Patient Summary the
  hub builds from the same records does
  ([the validation](openehr-demo.md#4-the-data-holder-sees-what-the-validator-says)).

These are 9 test documents and two templates, not a benchmark of the products.

## The full reports

| Report                                                           | What it shows                                                 |
| ---------------------------------------------------------------- | ------------------------------------------------------------- |
| [Round trip](../../scripts/openehr/report/roundtrip.md)          | Every field kept, changed or lost                             |
| [openFHIR into the graph](../../scripts/openehr/report/path1.md) | What reaches FHIR and OMOP, next to loading the FHIR directly |
| [Eos beside openFHIR](../../scripts/openehr/report/path2.md)     | The comparison above, with its checks                         |

Run it yourself: [the openEHR demo](openehr-demo.md#run-it). Why the hub works this way:
[ADR-116](../ADRs/ADR-116-openehr-is-an-optional-source-through-ehrbase-openfhir-and-eos.md)
and [ADR-119](../ADRs/ADR-119-path-2-lives-in-l4-only-on-the-comparison-graph.md).
