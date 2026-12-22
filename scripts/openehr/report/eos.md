# Eos exports only the EHRs that may go to research

Written by `scripts/openehr/eos.py check` (#1386 A6, Art. 71, ADR-062). The hub opted
out `patient-2000`; the CDR marked `fhir-pat-1002`'s EHR
not queryable for the run. A full Eos run is the baseline.

| Check | Result | Observed |
| ----- | ------ | -------- |
| Eos is sent no EHR of an opted-out patient | pass | 1 left out, 4 sent |
| Eos is sent no EHR the CDR marks not queryable | pass | 1 left out |
| purge removes every row of a person exported before opting out | pass | 6 rows before, 0 after, 0 orphans |
| purge leaves everyone else as they were | pass | 5 EHRs compared |
| After the export, no row for a left-out EHR | pass | 2 left out, 0 rows |
| Every sent EHR converts as in a full run | pass | 54 rows for 4 EHRs |
| The CDR's flag is set back | pass | is_queryable true again |

| EHR of | Full run | After purge | Export |
| ------ | -------- | ----------- | ------ |
| `9fcadfa3-8101-830a-b36f-0c0f274143d4` | 10 | 10 | 10 |
| `P1` | 16 | 16 | 16 |
| `P2` | 21 | 21 | 21 |
| `fhir-pat-1002` | 4 | 4 | 0 |
| `patient-2000` | 6 | 0 | 0 |
| `sandbox-demo` | 7 | 7 | 7 |
