# openEHR CDR conformance: EHRbase

Written by `scripts/openehr/conformance.py` (#1386 A10). What Levels 1 and 2
of #1386 need from a clinical data repository, checked through the openEHR
REST API and AQL only. Steps 1 to 4 decide the result; the EEHRxF profile
results are findings, because they measure openFHIR's mapping as much as the CDR.

| | |
| --- | --- |
| solution | EHRbase |
| solution_version | v2.40.0 |
| vendor | Vitagroup |
| restapi_specs_version | 1.0.3 |
| conformance_profile | STANDARD |

## Checks

| Check | Result | Detail |
| --- | --- | --- |
| system: OPTIONS on the REST base | pass | EHRbase v2.40.0, REST 1.0.3 |
| templates: upload and read back | pass | EPS Patient Summary, Hospital Discharge Report, KDS_Laborbericht |
| round trip: commit and read back | pass | 9 documents committed and read back |
| aql: path 1's compositions | pass | 9 compositions of 6 subjects, each with its template |
| aql: the Eos loader's EHRs | pass | one queryable EHR for each of 6 subjects |

## Round trip fields

Kept 436, changed 69, lost 1187, added 39 (fields counted once per resource). Totals per document are in the JSON; the field-by-field detail is `roundtrip.py`'s report, with `OPENEHR_REST_URL` set to this CDR.

## EEHRxF profiles (findings)

| Profile | Passed | Most frequent issues |
| --- | --- | --- |
| bundle-eps-eu | 0 of 6 | Bundle.entry[n]: Bundle entry missing fullUrl<br>Bundle.entry[n]: Bundle.entry.fullUrl: minimum required = 1, but only found 0 (from http://hl7.eu/fhir/eps/StructureDefinition/bundle-eu-eps\|1.0.0-ballot)<br>Bundle.entry[n]: Bundle.entry.fullUrl: minimum required = 1, but only found 0 (from http://hl7.org/fhir/uv/ips/StructureDefinition/Bundle-uv-ips\|2.0.0) |
| composition-eps-eu | 0 of 6 | Composition: Composition.identifier: minimum required = 1, but only found 0 (from http://hl7.eu/fhir/eps/StructureDefinition/composition-eu-eps\|1.0.0-ballot)<br>Composition: Composition.section: minimum required = 5, but only found 4 (from http://hl7.eu/fhir/eps/StructureDefinition/composition-eu-eps\|1.0.0-ballot)<br>Composition: Composition.subject: minimum required = 1, but only found 0 (from http://hl7.eu/fhir/eps/StructureDefinition/composition-eu-eps\|1.0.0-ballot) |
| condition-eu-core | 0 of 20 | Condition.onset.ofType(dateTime): If a date has a time, it must have a timezone<br>Condition: Condition.subject: minimum required = 1, but only found 0 (from http://hl7.eu/fhir/base/StructureDefinition/condition-eu-core\|2.0.1)<br>Condition: Condition.subject: minimum required = 1, but only found 0 (from http://hl7.org/fhir/StructureDefinition/Condition\|4.0.1) |
| diagnostic-report-lab-eu | 0 of 3 | DiagnosticReport: DiagnosticReport.extension: minimum required = 1, but only found 0 (from http://hl7.eu/fhir/laboratory/StructureDefinition/DiagnosticReport-eu-lab\|2.1.0)<br>DiagnosticReport: DiagnosticReport.subject: minimum required = 1, but only found 0 (from http://hl7.eu/fhir/laboratory/StructureDefinition/DiagnosticReport-eu-lab\|2.1.0)<br>DiagnosticReport: Slice '...' for extension '...': a matching slice is required, but not found (from http://hl7.eu/fhir/laboratory/StructureDefinition/DiagnosticReport-eu-lab\|2.1.0). Note that other slices are allowed in addition to this re |

Result: **conformant** for Levels 1 and 2.
