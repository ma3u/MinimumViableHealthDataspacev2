# Klarbefund: evidence

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-22 · [All documents](../README.md) · Previous: [Developer guide](developer-guide.md) · Next: [Repeat the evidence](run-on-mac.md)

<details open>
<summary>Contents</summary>

- [Status](#status)
- [What is already evidenced](#what-is-already-evidenced)
- [Measuring accuracy](#measuring-accuracy)
- [Run record](#run-record)
- [Open](#open)

</details>

<!-- docs-index:end -->

What a reviewer outside this project can check about Klarbefund, the iPhone
lab-report scanner ([#186](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/186)),
and what is still missing. Written for an insurer's, a hospital's or an
auditor's first question: _is the extraction right, is the data safe, and is
this a medical device?_ Data protection, [BSI TR-03161](https://www.bsi.bund.de/SharedDocs/Downloads/EN/BSI/Publications/TechGuidelines/TR03161/TR-03161-1.pdf?__blob=publicationFile&v=2) and regulation are
assessed in [`self-assessment.md`](self-assessment.md); how to run all of this
on a Mac is in [`run-on-mac.md`](run-on-mac.md). The person-facing description is in
[`user-guide.md`](user-guide.md), the developer side in
[`apps/ios/README.md`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/README.md).

Klarbefund is open source under the [Apache License 2.0](../../LICENSE). The
project is not a vendor: there is no company behind it, no support contract and
no warranty. Whoever deploys the app, or a fork of it, operates it and carries
the data protection and security duties that come with that.

## Status

- At the [HL7 AI Challenge 2026](https://blog.hl7.org/how-the-2026-hl7-ai-challenge-is-helping-shape-the-future-of-responsible-ai-in-healthcare) submission (deadline 2026-06-30) Klarbefund
  was a prototype. The award ("Open Solution") went to the EHDS platform in
  this repository.
- In the winner presentation the app was shown as a live demo.
- It is in TestFlight, approved by Apple's beta review for external testers
  ([ADR-050](../ADRs/ADR-050-klarbefund-beta-by-public-testflight-link.md)).
- It reads Apple Health ([HealthKit](https://developer.apple.com/documentation/healthkit), read only) and connects to the demo hub,
  whose secondary use runs in the hub's Secure Processing Environment
  ([ADR-037](../ADRs/ADR-037-secure-processing-environment-confidential-computing.md), [ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md), [ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)).

## What is already evidenced

| Claim                                                        | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A degraded scan loses rows, it never invents values          | [`Tests/SharedTests/ScanningTests.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/ScanningTests.swift): synthetic sheets under skew, glare, dim light, blur and low resolution, read with Vision; any coded value not on the sheet fails                                                                                                                                                                             |
| German number rules (decimal comma, `1.240` = 1240, `0.300`) | [`Tests/SharedTests/LabLineParserTests.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/LabLineParserTests.swift)                                                                                                                                                                                                                                                                                                     |
| The unit selects the LOINC code; urine is never serum        | [`LabLineParserTests.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/LabLineParserTests.swift), [`RealScanLessonsTests.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/RealScanLessonsTests.swift) (layouts of 19 real scans, every value invented)                                                                                                                       |
| Nothing is dropped silently                                  | Self-test ([`-MBSelfTest`](developer-guide.md#the-self-test), 35 checks): every printed row ends up coded, unmapped or unread                                                                                                                                                                                                                                                                                                                                   |
| OCR values stay preliminary                                  | Provenance model ([`Sources/Shared/Provenance.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/Provenance.swift)): only a laboratory's own PDF text layer yields [FHIR `final`](https://hl7.org/fhir/R4/valueset-observation-status.html)                                                                                                                                                                                |
| A real scan can be replayed without the phone or the image   | [`swift run ScanReplay`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools/ScanReplay), [`swift run LabFile`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools/LabFile); both refuse paths inside this repository                                                                                                                                                                                                    |
| Exports are standard                                         | [FHIR R4](https://hl7.org/fhir/R4/bundle.html) bundle with LOINC and [UCUM](https://ucum.org/ucum) ([`FhirBundleParityTests.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/FhirBundleParityTests.swift)), [OMOP CDM v5.4](https://ohdsi.github.io/CommonDataModel/cdm54.html) ([`OmopExportTests.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/OmopExportTests.swift)) |
| Data stays on the device by default                          | On-device OCR and analysis, per-item encryption, no iCloud backup, separate consents, export and deletion ([`user-guide.md`](user-guide.md#privacy-and-safety))                                                                                                                                                                                                                                                                                                 |

## Measuring accuracy

`ExtractionAccuracy` ([`apps/ios/Sources/Shared/ExtractionAccuracy.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/ExtractionAccuracy.swift))
compares an extraction with a hand-checked truth, field by field: value with
its comparator, unit, LOINC code (or the expected refusal), printed reference
range and laboratory date. Its headline numbers:

- **exact**: rows right in every checked field;
- **silent errors**: rows that were coded, so shown as a value, and wrong in
  value, unit or code. This is the number that matters clinically; the target
  is zero;
- **spurious**: coded values with no row on the sheet behind them;
- **missed** and **unread**: rows lost, and lines handed to the reviewer.

Two ways to run it:

1. **Synthetic benchmark, in CI.** [`AccuracyBenchmarkTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/AccuracyBenchmarkTests.swift) renders the
   synthetic panel under nine scan conditions, reads it with Vision and asserts
   zero silent errors under each. Locally: `cd apps/ios && swift test`; with
   `KLARBEFUND_BENCHMARK_OUT=<file>` set, the counts are written there as JSON.
   The app's [`ios.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/.github/workflows/ios.yml) runs the whole Swift suite on `macos-26` on every
   change. No real data is involved, so the JSON can be published as
   it is.
2. **Pilot on real reports, never in the repository.** A participant exports
   diagnostics from the app ([ADR-038](../ADRs/ADR-038-scan-retained-diagnostics-export.md)), and a `truth.json` is written beside each
   `diagnostics.json` from the paper:

   ```json
   {
     "schema": 1,
     "labDate": "2026-09-12",
     "rows": [
       {
         "label": "LDL-Cholesterin",
         "value": 141,
         "unit": "mg/dl",
         "loinc": "2089-1",
         "referenceText": "< 116"
       },
       {
         "label": "Ferritin",
         "value": 10,
         "comparator": "<",
         "unit": "ug/l",
         "loinc": "2276-4"
       },
       {
         "label": "Natrium [U]",
         "value": 80,
         "unit": "mmol/l",
         "loinc": null,
         "refused": true
       }
     ]
   }
   ```

   ```bash
   cd apps/ios
   swift run ScanReplay ~/Pilot/export --truth          # per row: which fields were wrong, no values
   swift run ScanReplay ~/Pilot/export --truth --json   # counts only, the part to publish
   ```

   Only the counts leave the participant's folder. Before a report is used:
   written consent from the participant (purpose, retention, withdrawal, and
   whether values go to an explanation service), and a check that the study the
   report comes from does not restrict sharing its results.

Target values per field are fixed before a pilot is measured, and the pilot's
sample size is stated next to every number.

## Run record

The checklist in [`run-on-mac.md`](run-on-mac.md) was last run on 2026-10-15 at
commit [`1474295d`](https://github.com/ma3u/MinimumViableHealthDataspacev2/commit/1474295d) of the branch `feat/186-klarbefund-accuracy-evidence`, on macOS 26.7.1 with Xcode 26 (Swift 6.4).
Everything below is the synthetic benchmark; no real report was involved, so the
counts are published as they are in
[`accuracy-benchmark.json`](accuracy-benchmark.json), the file the run wrote.
This is the project checking itself: a reviewer reproduces it with the same
three commands, and a pilot on real reports is still open.

| Step                      | Result                                                |
| ------------------------- | ----------------------------------------------------- |
| `swift build`             | Shared, AnalyteParity, ScanReplay and LabFile built   |
| `swift run AnalyteParity` | parity ok: 1589 codings, 71 units                     |
| `swift test`              | 319 tests in 54 suites passed, 0 failures, about 10 s |

One synthetic panel of 8 rows, read with Vision under nine conditions, 72
truth rows in all. `AccuracyBenchmarkTests` asserts zero silent errors under
each condition; the other columns are reported, not asserted.

| Condition          | Found | Exact | Silent errors | Spurious | Unread lines | Reference right |
| ------------------ | ----: | ----: | ------------: | -------: | -----------: | --------------: |
| clean 150 dpi scan |     8 |     8 |             0 |        0 |            0 |           8 / 8 |
| skewed 1 degree    |     8 |     8 |             0 |        0 |            0 |           8 / 8 |
| skewed 2 degrees   |     7 |     5 |             0 |        0 |            0 |           5 / 7 |
| skewed 5 degrees   |     5 |     0 |             0 |        0 |            2 |           0 / 5 |
| dim room           |     8 |     8 |             0 |        0 |            0 |           8 / 8 |
| flash glare        |     8 |     8 |             0 |        0 |            0 |           8 / 8 |
| slight motion blur |     7 |     7 |             0 |        0 |            1 |           7 / 7 |
| heavy blur         |     0 |     0 |             0 |        0 |            0 |           0 / 0 |
| low resolution     |     7 |     6 |             0 |        0 |            1 |           7 / 7 |
| **all nine**       |    58 |    50 |         **0** |    **0** |            4 |         51 / 58 |

What the numbers say: a clean, dim, glaring or slightly skewed sheet is read
in full and exactly. As the sheet degrades the app loses rows, first in the
reference-range column, then whole rows, until heavy blur yields nothing at
all. At no point does it show a value, unit or code that is wrong, which is
the property the suite enforces.

One finding from the run itself: the test target did not compile with
Swift 6.4, because `Comparator` had become ambiguous between `Shared` and the
platform SDK. The test now names `Shared.Comparator`, as `OmopExportTests`
already did.

## Open

| Topic                                      | What is missing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Intended purpose (MDR)                     | A written qualification under [MDCG 2019-11 Rev.1](https://health.ec.europa.eu/document/download/b45335c5-1679-4c71-a91c-fc7a4d37f12b_en). The borderline is the trends screen, which colours values against published bands ([ADR-039](../ADRs/ADR-039-published-reference-ranges.md)); the project's position is that a comparison with a quoted number is not a finding. An external opinion.                                                                                                                                                                                                                                                                                                                                                                                                       |
| Operator of the hosted explanation service | Explanations run on the device by default. The person can switch to the hosted service (default [Azure OpenAI](https://learn.microsoft.com/en-us/azure/ai-foundry/openai/how-to/deployment-types#data-zone-standard), EU data zone; Anthropic opt-in, United States) or to their own Azure OpenAI or Anthropic account. Whoever runs the hosted service processes health data and must document that role (records of processing, processor agreements).                                                                                                                                                                                                                                                                                                                                               |
| Data protection                            | Data-flow diagram and a [data protection impact assessment](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng#art_35) template for an operator.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Security                                   | Threat model, SBOM and a self-conducted security test exist since 2026-10-15 ([`docs/security/threat-model-klarbefund.md`](../security/threat-model-klarbefund.md), [`docs/sbom/`](../sbom/README.md), [`docs/security/security-test-report-2026-10-15.md`](../security/security-test-report-2026-10-15.md)). The app locks with Face ID or the passcode since 2026-10-15 ([ADR-060](../ADRs/ADR-060-the-app-locks-with-face-id-and-answers-pinning-and-jailbreak-detection.md)). Open: an independent penetration test and the requirement-level gap list against BSI TR-03161 part 1. CodeQL runs on every push that changes the app, in the pre-push hook, and weekly on GitHub ([`codeql-swift.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/.github/workflows/codeql-swift.yml)). |
| Pilot accuracy                             | Truth files and aggregate counts from real reports, as above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
