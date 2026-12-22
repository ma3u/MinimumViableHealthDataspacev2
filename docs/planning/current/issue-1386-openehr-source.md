# #1386: openEHR as an EHDS source

Issue: [#1386](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1386)
(plan and checklist), concept in Discussion
[#1385](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1385),
decision in [ADR-116](../../ADRs/ADR-116-openehr-is-an-optional-source-through-ehrbase-openfhir-and-eos.md).
The issue's checklist is the record; this file says where the work stands.

## Where it stands (2026-12-22)

| Step                       | State                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A0 decision record         | Done: ADR-116, accepted 2026-12-22 (#1468)                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| A1 compose overlay         | Done: [`docker-compose.openehr.yml`](../../../docker-compose.openehr.yml), all six services healthy locally; findings in [`services/openehr/README.md`](../../../services/openehr/README.md#what-a1-found)                                                                                                                                                                                                                                                                     |
| A2 templates and test data | Done: EPS patient summary and KDS lab report from openFHIR 3.0.8 in [`services/openehr/`](../../../services/openehr/); all nine hub documents round-trip, report in [`scripts/openehr/report/roundtrip.md`](../../../scripts/openehr/report/roundtrip.md); findings in [`services/openehr/README.md`](../../../services/openehr/README.md#what-a2-found); discharge report waits for a mapping set                                                                             |
| A3 two paths               | Path 1 done: [`scripts/openehr/path1.py`](../../../scripts/openehr/path1.py) loads the CDR's compositions through openFHIR and the L3 loader into L3 and L4, report in [`scripts/openehr/report/path1.md`](../../../scripts/openehr/report/path1.md), findings in [`services/openehr/README.md`](../../../services/openehr/README.md#what-a3-path-1-found); path 2 waits on the vocabulary subset (ADR-116 decision 9), Eos converts nothing without it                        |
| A4 graph model             | Done: [`scripts/openehr/templates.py`](../../../scripts/openehr/templates.py) writes [`register-openehr-templates.cypher`](../../../neo4j/register-openehr-templates.cypher): `OpenEhrTemplate` in L2 with `MAPS_TO` its EEHRxF profile (validated false until A5) and its term bindings as `CodeMapping` in L5; path 1 links each import's `Provenance` to its template; findings in [`services/openehr/README.md`](../../../services/openehr/README.md#what-a4-found)        |
| A5 EEHRxF out of the CDR   | Validation done: openFHIR's output for the nine compositions is the source `openehr` of the EEHRxF validation ([`validation-report.json`](../../../scripts/eehrxf/validation-report.json)), written by [`roundtrip.py`](../../../scripts/openehr/roundtrip.py), shown on `/eehrxf`, never counted; none of it passes, findings in [`services/openehr/README.md`](../../../services/openehr/README.md#what-a5-found); export (#718), API note, access log and opt-out test open |
| A6 to A10                  | Not started                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## Carried forward from A5

- openFHIR's FHIR has no subject and no Patient, writes date-times without a
  zone and leaves out `fullUrl` on the Composition and DiagnosticReport:
  upstream reports (openFHIR or the FHIRconnect mappings), to be filed only
  with Matthias's go.
- The KDS output is no EU lab report (collection, no `category` on the
  Observations, no composition extension); an EEHRxF lab mapping set closes it.
- `kds-condition-de` flags `recordedDate` on openFHIR's Conditions only: not
  traced yet.

## Carried forward from A4

- The eleven SNOMED CT concepts EPS binds are not in the graph, so their
  `CodeMapping` nodes have no `TO_CODE`; a terminology seed with them (or
  #1384) closes that.
- `MAPS_TO` stays `validated: false`: A5 validated openFHIR's output and
  none of it passes.

## Carried forward from A3 path 1

- openFHIR 3.0.8 overwrites the second item of a list longer than ten
  (`sliceForOccurrence`): reported as
  [openFHIR/openfhir#198](https://github.com/openFHIR/openfhir/issues/198);
  path 1 refuses such a composition until it is fixed.
- `load_fhir_neo4j.py` writes no AllergyIntolerance and no DiagnosticReport;
  A5 decides whether path 1 needs them (A4 left them out).
- The loader keys records by FHIR id alone, so two documents with the same
  ids share nodes across Patient nodes.

## Carried forward from A2

- Path 1 cannot match round-tripped resources to L3 nodes by identifier:
  match by patient, code and date.
- Medication summary and immunizations are not in the EPS template; a
  template and mappings for them, and for the discharge report, are upstream
  contributions (#1386 Part B).
- Empty EPS sections need the template's fixed absence statement; report it
  upstream with the case from `roundtrip.md`.
- A further mapping set needs tenants or distinct model names: openFHIR keeps
  one model mapper per name.

## Carried forward from A1

- The OMOP vocabulary subset and the CDM foreign keys come together; Eos's
  `omop-db` has neither yet.
- Eos keys rows with `integer` from its own sequences; the L4 loader maps to
  the ADR-098 key (`BIGINT`, ADR-112).
- `services/openehr/omocl/` is mounted into Eos only once it holds a mapping:
  Eos parses every file there.
