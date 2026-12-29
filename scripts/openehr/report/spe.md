# What an SPE workspace receives of an openEHR source

Written by `scripts/openehr/spe.py check` (#1386 A6). The SPE loader's `export` ran for both
SPEs against a throwaway hub holding the CDR's records through path 1, with
`patient-2000` opted out, `sandbox-demo` an app account and the permit
`permit-openehr-check`, which grants
`dataset:alphaklinik-openehr-cdr` (published by AlphaKlinik Berlin). The loader releases only the
patients of the datasets a permit grants, to the SPE whose holder holds them (ADR-121).

| Check | Result | Observed |
| ----- | ------ | -------- |
| Every other openEHR record on the hub reaches a workspace | pass | 27 of 27 |
| The app account reaches no workspace (ADR-124) | pass | 0 of its 2 records |
| No record reaches both workspaces | pass | 0 in both |
| Every patient is in one workspace only | pass | SPE-1 5 / SPE-2 refused |
| The permit's dataset reaches its holder's workspace only | pass | dataset:alphaklinik-openehr-cdr to SPE-1; SPE-2 refused |
| Every L4 row of these patients reaches a workspace | pass | OMOPConditionOccurrence 16, OMOPMeasurement 10, OMOPProcedureOccurrence 1 |
| Every openEHR record keeps its provenance | pass | sourceSystem, compositionUid, templateId, ehrId |
| The opted-out patient's records travel with OptedOut | pass | 2 of 2 records, and the Patient |
| The permit's id reaches the extract | pass | permit-openehr-check |
| The same permit revoked releases nothing | pass | permit permit-openehr-check is REVOKED, not APPROVED; nothing is released |

| SPE | Holder | Patients | openEHR records | openEHR patients |
| --- | ------ | -------- | --------------- | ---------------- |
| SPE-1 | AlphaKlinik Berlin | 5 | Condition 16, Observation 10, Procedure 1 | `9fcadfa3-8101-830a-b36f-0c0f274143d4`, `P1`, `P2`, `fhir-pat-1002`, `patient-2000` |
| SPE-2 | Limburg Medical Centre | refused | none | permit permit-openehr-check covers no dataset Limburg Medical Centre holds (dataset:alphaklinik-openehr-cdr); nothing is released to SPE-2 |

openEHR-sourced nodes on the hub that no workspace receives: `Provenance` 8
