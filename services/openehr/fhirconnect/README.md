# FHIRconnect mappings

Bootstrapped into openFHIR at start: `docker-compose.openehr.yml` mounts this
folder at `/app/bootstrap/fhirconnect`. openFHIR reads `*.context.yaml` and
`*.context.yml` as context mappers, every other `*.yaml` and `*.yml` as a
model mapper, and skips this README with a log line.

`hdr/` is the hub's own (Apache-2.0,
[ADR-136](../../../docs/ADRs/ADR-136-the-hub-writes-its-own-openehr-discharge-report.md)).
The others are copied byte for byte from openFHIR's own tests at tag
[3.0.8](https://github.com/openFHIR/openfhir/tree/3.0.8/core/src/test/resources)
(Apache-2.0; tarball sha256
`70cd1036eda48ba112d61800c2871ecb371e51c4d6dee9cf79fb54e4f5d06977`), the
version of the engine the overlay runs, so the engine's own tests vouch for
them. Pre-commit and Prettier leave them alone.

| Folder | Copied from | What it maps |
| --- | --- | --- |
| `eps/` | [`eps/`](https://github.com/openFHIR/openfhir/tree/3.0.8/core/src/test/resources/eps), every `*.yml` | European Patient Summary document (`Composition-uv-ips` profile) to the `EPS Patient Summary` template: allergies, problems, procedures, medical devices |
| `kds/laborbericht/` | [`kds/core/projects/org.highmed/KDS/laborbericht/`](https://github.com/openFHIR/openfhir/tree/3.0.8/core/src/test/resources/kds/core/projects/org.highmed/KDS/laborbericht) | MII KDS lab report (`DiagnosticReportLab`) to `KDS_Laborbericht` |
| `kds/model/` | five files of [`kds/core/model/`](https://github.com/openFHIR/openfhir/tree/3.0.8/core/src/test/resources/kds/core/model) | the archetype mappings the lab report uses: `laboratory_test_result.v1`, `laboratory_test_analyte.v1`, `specimen.v1`, `case_identification.v0`, `report_result.v1.DiagnosticReport` |
| `hdr/` | written here | HL7 Europe Hospital Discharge Report 1.0.0 (`composition-eu-hdr`) to the `Hospital Discharge Report` template: stay, discharge diagnoses, procedures, discharge medication, allergies, hospital course; uses the `eps/` diagnosis, procedure and allergy models |

Only five of the KDS models are here because openFHIR keeps one model mapper
per name: four KDS models share a name with an EPS model
(`ACTION.procedure.v1`, `EVALUATION.problem_diagnosis.v1`,
`CLUSTER.problem_qualifier.v2`, `CLUSTER.anatomical_location.v1`), and the
second one bootstrapped fails. See [`../README.md`](../README.md#what-a2-found).
