# openEHR operational templates

Bootstrapped into openFHIR at start (`docker-compose.openehr.yml` mounts this
folder at `/app/bootstrap/templates`) and uploaded to EHRbase by
`scripts/openehr/roundtrip.py`. openFHIR skips this README with a log line.

The first two are copied byte for byte from openFHIR's own tests at tag
[3.0.8](https://github.com/openFHIR/openfhir/tree/3.0.8/core/src/test/resources)
(sha256 of the tarball in [`../fhirconnect/README.md`](../fhirconnect/README.md)).

| Template | Copied from | Licence stated in the template |
| --- | --- | --- |
| `EPS Patient Summary.opt` | `eps/EPS Patient Summary.opt` | CC-BY-SA 4.0, openEHR Foundation (the archetypes it is built from) |
| `KDS_Laborbericht.opt` | `kds/laborbericht/KDS_Laborbericht.opt` | none in the file; author Hannover Medical School (HiGHmed, MII), distributed in openFHIR's Apache-2.0 repository |
| `Hospital Discharge Report.opt` | built by [`discharge_template.py`](../../../scripts/openehr/discharge_template.py), do not edit ([ADR-136](../../../docs/ADRs/ADR-136-the-hub-writes-its-own-openehr-discharge-report.md)) | CC-BY-SA 4.0, as the openEHR archetypes it is built from |
