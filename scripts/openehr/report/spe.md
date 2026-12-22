# What an SPE workspace receives of an openEHR source

Written by `scripts/openehr/spe.py check` (#1386 A6). The SPE loader's `export` ran for both
SPEs against a throwaway hub holding the CDR's records through path 1, with
`patient-2000` opted out and the permit `permit-openehr-check`.

| Check | Result | Observed |
| ----- | ------ | -------- |
| Every openEHR record on the hub reaches a workspace | pass | 29 of 29 |
| No record reaches both workspaces | pass | 0 in both |
| Every patient is in one workspace only | pass | SPE-1 3 / SPE-2 3 |
| Every L4 row of these patients reaches a workspace | pass | OMOPConditionOccurrence 16, OMOPMeasurement 12, OMOPProcedureOccurrence 1 |
| Every openEHR record keeps its provenance | pass | sourceSystem, compositionUid, templateId, ehrId |
| The opted-out patient's records travel with OptedOut | pass | 2 of 2 records, and the Patient |
| The permit's id reaches the extract | pass | permit-openehr-check |

| SPE | Holder | Patients | openEHR records | openEHR patients |
| --- | ------ | -------- | --------------- | ---------------- |
| SPE-1 | AlphaKlinik Berlin | 3 | Condition 14, Observation 10 | `9fcadfa3-8101-830a-b36f-0c0f274143d4`, `P1`, `P2` |
| SPE-2 | Limburg Medical Centre | 3 | Condition 2, Observation 2, Procedure 1 | `fhir-pat-1002`, `patient-2000`, `sandbox-demo` |

openEHR-sourced nodes on the hub that no workspace receives: `Provenance` 8
