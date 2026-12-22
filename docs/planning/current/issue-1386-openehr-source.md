# #1386: openEHR as an EHDS source

Issue: [#1386](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1386)
(plan and checklist), concept in Discussion
[#1385](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1385),
decision in [ADR-116](../../ADRs/ADR-116-openehr-is-an-optional-source-through-ehrbase-openfhir-and-eos.md).
The issue's checklist is the record; this file says where the work stands.

## Where it stands (2026-12-22)

| Step                       | State                                                                                                                                                                                                      |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A0 decision record         | Done: ADR-116, accepted 2026-12-22 (#1468)                                                                                                                                                                 |
| A1 compose overlay         | Done: [`docker-compose.openehr.yml`](../../../docker-compose.openehr.yml), all six services healthy locally; findings in [`services/openehr/README.md`](../../../services/openehr/README.md#what-a1-found) |
| A2 templates and test data | Next: the freshEHR/Nictiz EHDS set into `services/openehr/{templates,fhirconnect}` (`.yaml`, not `.yml`)                                                                                                   |
| A3 path 2                  | Waits on the vocabulary subset (ADR-116 decision 9); Eos converts nothing without it                                                                                                                       |
| A4 to A10                  | Not started                                                                                                                                                                                                |

## Carried forward from A1

- The OMOP vocabulary subset and the CDM foreign keys come together; Eos's
  `omop-db` has neither yet.
- Eos keys rows with `integer` from its own sequences; the L4 loader maps to
  the ADR-098 key (`BIGINT`, ADR-112).
- `services/openehr/omocl/` is mounted into Eos only once it holds a mapping:
  Eos parses every file there.
