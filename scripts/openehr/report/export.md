# Art. 7 Patient Summary from an openEHR CDR

Written by `scripts/openehr/export.py check` (#1386 A5, #718, EHDS Art. 7).
The graph held only the CDR's people and what path 1 imported from it; the
documents are the hub's own builder's ([`export/`](export/)).

| Person | Records imported | In the document | Left out before the graph |
| ------ | ---------------- | --------------- | ------------------------- |
| `9fcadfa3-8101-830a-b36f-0c0f274143d4` | 7 (7 Condition) | 7 | nothing |
| `P1` | 7 (7 Condition) | 7 | nothing |
| `P2` | 0 (none) | 0 | composition refused: openFHIR repeats 84114007 2 times, the composition holds it 1 |
| `fhir-pat-1002` | 1 (1 Condition) | 1 | nothing |
| `patient-2000` | 2 (1 Condition, 1 Procedure) | 2 | nothing |
| `sandbox-demo` | 0 (none) | 0 | 1 AllergyIntolerance not loaded |

| Profile | Passed |
| ------- | ------ |
| `bundle-eps-eu` | 6/6 |
| `composition-eps-eu` | 6/6 |
| `condition-eu-core` | 16/16 |
| `organization-eu-core` | 6/6 |
| `patient-eu-core` | 6/6 |

| Check | Result | Observed |
| ----- | ------ | -------- |
| Every record path 1 imported is in the person's Patient Summary | pass | 17 records, all in a document |
| Each document is tested as an EPS Bundle | pass | 6 of 6 documents |
| Every document and entry passes its EEHRxF profile | pass | bundle-eps-eu 6/6, composition-eps-eu 6/6, condition-eu-core 16/16, organization-eu-core 6/6, patient-eu-core 6/6 |
