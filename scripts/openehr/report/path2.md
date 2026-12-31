# openEHR path 2 in L4, next to path 1

Written by `scripts/openehr/path2.py check` (#1386 A3 path 2, ADR-119) on a throwaway
Neo4j: path 1 (openFHIR, the L3 loader, the transform), then Eos with the vocabulary
subset, then this loader. `patient-2000` opted out, `sandbox-demo` is an app account.

| Check | Result | Observed |
| ----- | ------ | -------- |
| Every Eos row of a table L4 has is in L4 | pass | condition_occurrence 31 of 31, measurement 10 of 10, procedure_occurrence 4 of 4, visit_occurrence 6 of 6 |
| One OMOP person per patient | pass | 5 persons, 0 patients with two |
| Path 1's L4 is the same with path 2 loaded and the transform run again | pass | 29 rows before, 29 after, 29 after a rerun |
| A second load gives the same keys | pass | keys compared |
| The opted-out patient has no path 2 row | pass | 0 rows; Eos was not sent 1 EHR |
| The app account has no OMOP person and no row | pass | 0 persons and rows; Eos was not sent 1 EHR |
| Every path 2 row is linked from path 1 or counted as without a counterpart | pass | condition_occurrence 15 linked, 16 without, measurement 10 linked, 0 without, procedure_occurrence 2 linked, 2 without, drug_exposure 0 linked, 0 without |

## Row against row

| Table | Path 2 rows | Linked to path 1 | Path 2 only | Path 1 only | Lost on the link |
| ----- | ----------- | ---------------- | ----------- | ----------- | ---------------- |
| `condition_occurrence` | 31 | 15 | 16 | 1 | nothing |
| `measurement` | 10 | 10 | 0 | 2 | unit 3 |
| `procedure_occurrence` | 4 | 2 | 2 | 1 | date 2 |
| `drug_exposure` | 0 | 0 | 0 | 0 | nothing |

Dated with the time openFHIR converted the document, not a clinical date: `procedure_occurrence` 4 of 4, `visit_occurrence` 4 of 6

Not loaded (no L4 label in the hub): nothing
