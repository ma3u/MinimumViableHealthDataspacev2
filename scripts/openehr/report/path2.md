# openEHR path 2 in L4, next to path 1

Written by `scripts/openehr/path2.py check` (#1386 A3 path 2, ADR-119) on a throwaway
Neo4j: path 1 (openFHIR, the L3 loader, the transform), then Eos with the vocabulary
subset, then this loader. `patient-2000` opted out.

| Check | Result | Observed |
| ----- | ------ | -------- |
| Every Eos row of a table L4 has is in L4 | pass | condition_occurrence 33 of 33, measurement 12 of 12, procedure_occurrence 2 of 2, visit_occurrence 9 of 9 |
| One OMOP person per patient | pass | 6 persons, 0 patients with two |
| Path 1's L4 is the same with path 2 loaded and the transform run again | pass | 29 rows before, 29 after, 29 after a rerun |
| A second load gives the same keys | pass | keys compared |
| The opted-out patient's path 2 rows carry OptedOut | pass | 5 of 5 |
| Every path 2 row is linked from path 1 or counted as without a counterpart | pass | condition_occurrence 16 linked, 17 without, measurement 12 linked, 0 without, procedure_occurrence 1 linked, 1 without, drug_exposure 0 linked, 0 without |

## Row against row

| Table | Path 2 rows | Linked to path 1 | Path 2 only | Path 1 only | Lost on the link |
| ----- | ----------- | ---------------- | ----------- | ----------- | ---------------- |
| `condition_occurrence` | 33 | 16 | 17 | 0 | nothing |
| `measurement` | 12 | 12 | 0 | 0 | unit 3 |
| `procedure_occurrence` | 2 | 1 | 1 | 0 | date 1 |
| `drug_exposure` | 0 | 0 | 0 | 0 | nothing |

Dated on the day Eos ran, not a clinical date (their key changes with every Eos run): `procedure_occurrence` 2 of 2, `visit_occurrence` 6 of 9

Not loaded (no L4 label in the hub): `observation` 2
