# Art. 7 documents from an openEHR CDR

Written by `scripts/openehr/export.py check` (#1386 A5, #718, EHDS Art. 7).
The graph held only the CDR's people and what path 1 imported from it; the
documents are the hub's own builders' ([`export/`](export/)).

## Patient Summary

| Person | Records imported | In the document | Left out before the graph |
| ------ | ---------------- | --------------- | ------------------------- |
| `9fcadfa3-8101-830a-b36f-0c0f274143d4` | 8 (7 Condition, 1 Procedure) | 8 | nothing |
| `P1` | 8 (7 Condition, 1 Procedure) | 8 | nothing |
| `P2` | 0 (none) | 0 | composition refused: openFHIR repeats 84114007 2 times, the composition holds it 1 |
| `fhir-pat-1002` | 1 (1 Condition) | 1 | nothing |
| `patient-2000` | 2 (1 Condition, 1 Procedure) | 2 | nothing |
| `sandbox-demo` | 0 (none) | 0 | 1 AllergyIntolerance not loaded |

## Laboratory reports

| Person | Results | Same value, unit, day and status | Lost on the way through the CDR |
| ------ | ------- | -------------------------------- | ------------------------------- |
| `P1` | 5 | 5 | the laboratory's name, 5 reference ranges |
| `P2` | 5 | 5 | the laboratory's name, 5 reference ranges |
| `sandbox-demo` | 2 | 2 | the laboratory's name, 2 reference ranges, 2 sources on the paper |

## Hospital discharge report

The reference example (ADR-136), imported on this throwaway graph only and written
again by the hub's builder (ADR-138).

| Facts of the stay | The same | Lost on the way |
| ----------------- | -------- | --------------- |
| 7 | 7 | the allergies, the author's name, the dosage (free text), the hospital course (free text), the hospital's name |

## Validation

| Profile | Passed |
| ------- | ------ |
| `bundle-eps-eu` | 6/6 |
| `bundle-hdr-eu` | 1/1 |
| `bundle-lab-report-eu` | 3/3 |
| `composition-eps-eu` | 6/6 |
| `composition-hdr-eu` | 1/1 |
| `condition-eu-core` | 17/17 |
| `diagnostic-report-lab-eu` | 3/3 |
| `encounter-hdr-eu` | 1/1 |
| `medication-request-eu` | 2/2 |
| `observation-results-lab-eu` | 12/12 |
| `organization-eu-core` | 13/13 |
| `patient-eu-core` | 10/10 |

| Check | Result | Observed |
| ----- | ------ | -------- |
| Every record path 1 imported is in the person's Patient Summary | pass | 19 records, all in a document |
| Each document is tested as an EPS Bundle | pass | 6 of 6 documents |
| Every lab value path 1 imported is in a laboratory report | pass | 12 values, all in a report |
| Each laboratory report is one document, tested as an EU lab Bundle | pass | 3 tested, 3 reports in the CDR |
| Value, unit, day and status are the ones the CDR was given | pass | 12 of 12 results |
| The stay is one discharge report, tested as an EU HDR Bundle | pass | 1 tested, 1 from the graph |
| Dates, reason, origin, destination, diagnoses, procedures and discharge medication are the ones the CDR was given | pass | 7 of 7 facts |
| Every document and entry passes its EEHRxF profile | pass | bundle-eps-eu 6/6, bundle-hdr-eu 1/1, bundle-lab-report-eu 3/3, composition-eps-eu 6/6, composition-hdr-eu 1/1, condition-eu-core 17/17, diagnostic-report-lab-eu 3/3, encounter-hdr-eu 1/1, medication-request-eu 2/2, observation-results-lab-eu 12/12, organization-eu-core 13/13, patient-eu-core 10/10 |
