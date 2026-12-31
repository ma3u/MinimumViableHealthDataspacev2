# FHIR -> openEHR -> FHIR round trip

Written by `scripts/openehr/roundtrip.py` (#1386 A2). Each of the hub's EEHRxF
documents, and a reference hospital discharge report the hub does not write
itself, went through openFHIR into EHRbase and back. A field is *kept* when
every value it had is still there, *changed* when it is there with other
values, *lost* when it is gone and *added* when only the result has it.
Fields are counted once per resource; sections are compared as one list.

*As received* is what EHRbase said to the document as the hub wrote it;
*adapted* means it was refused and sent again with the change `adapt()`
describes (an empty section's emptyReason.text set to the fixed absence
statement the EPS template allows).

| Document | Template | As received | Kept | Changed | Lost | Added | Error |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| `P1-lab-report.json` | KDS_Laborbericht | committed | 66 | 2 | 139 | 1 |  |
| `P1-patient-summary-own-copy.json` | EPS Patient Summary | refused, adapted | 66 | 12 | 225 | 8 |  |
| `P1-patient-summary.json` | EPS Patient Summary | refused, adapted | 66 | 12 | 226 | 8 |  |
| `P2-lab-report.json` | KDS_Laborbericht | committed | 66 | 2 | 139 | 1 |  |
| `P2-patient-summary.json` | EPS Patient Summary | refused, adapted | 91 | 20 | 209 | 13 |  |
| `fhir-pat-1002-patient-summary.json` | EPS Patient Summary | refused, adapted | 18 | 5 | 111 | 2 |  |
| `patient-2000-patient-summary.json` | EPS Patient Summary | refused, adapted | 23 | 7 | 40 | 2 |  |
| `sandbox-klarbefund-lab-report.json` | KDS_Laborbericht | committed | 32 | 3 | 89 | 1 |  |
| `sandbox-patient-summary-with-allergy.json` | EPS Patient Summary | refused, adapted | 22 | 6 | 13 | 3 |  |
| `hospital-discharge-report.json` | Hospital Discharge Report | committed | 80 | 4 | 26 | 14 |  |

## EPS Patient Summary

| Resource type | In | Out | Fields kept | Changed | Lost | Added |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| AllergyIntolerance | 1 | 1 | 12 | 1 | 2 | 2 |
| Composition | 6 | 6 | 10 | 5 | 3 | 1 |
| Condition | 28 | 28 | 8 | 4 | 7 | 1 |
| Immunization | 12 | 0 | 0 | 0 | 11 | 0 |
| MedicationRequest | 16 | 0 | 0 | 0 | 21 | 0 |
| MedicationStatement | 11 | 0 | 0 | 0 | 11 | 0 |
| Organization | 6 | 0 | 0 | 0 | 2 | 0 |
| Patient | 6 | 0 | 0 | 0 | 8 | 0 |
| Procedure | 3 | 3 | 7 | 1 | 2 | 0 |

**AllergyIntolerance, lost:**

- `identifier.system` (`https://ehds.mabu.red/fhir/sid/graph-node`)
- `identifier.value` (`sandbox-demo-allergy-1`)

**AllergyIntolerance, changed:**

- `onsetDateTime` (`2002-07-01` -> `2002-07-01T00:00:00`)

**AllergyIntolerance, added:**

- `clinicalStatus.coding.display` (`Active`)
- `verificationStatus.coding.display` (`Confirmed`)

**Composition, lost:**

- `custodian.display` (`EHDS Integration Hub (demo)`)
- `identifier.system` (`https://ehds.mabu.red/fhir/sid/patient-summary`)
- `identifier.value` (`P1`)

**Composition, changed:**

- `author.display` (`EHDS Integration Hub (demo)` -> `openFHIR`)
- `date` (`2026-11-20T09:00:00Z` -> `<time of the run>`)
- `section.code.coding.code` (`10160-0` -> `11450-4`)
- `section.code.coding.display` (`Allergies and adverse reactions Document` -> `Allergies and adverse reactions Document`)
- `section.title` (`Allergies and intolerances` -> `Allergies and Intolerances`)

**Composition, added:**

- `section.emptyReason.text` (`No information about allergies`)

**Condition, lost:**

- `_recordedDate.extension.url` (`http://hl7.org/fhir/StructureDefinition/data-absent-reason`)
- `_recordedDate.extension.valueCode` (`unknown`)
- `category.coding.code` (`problem-list-item`)
- `category.coding.display` (`Problem List Item`)
- `category.coding.system` (`http://terminology.hl7.org/CodeSystem/condition-category`)
- `identifier.system` (`https://ehds.mabu.red/fhir/sid/graph-node`)
- `identifier.value` (`cond-p1-195967001`)

**Condition, added:**

- `clinicalStatus.coding.display` (`Active`)

**Immunization, lost:**

- `identifier.system` (`https://ehds.mabu.red/fhir/sid/graph-node`)
- `identifier.value` (`imm-p1-2019-05-06-115`)
- `lotNumber` (`TD19-2208`)
- `occurrenceDateTime` (`2019-05-06`)
- `performer.actor.display` (`Hausarztpraxis Musterstadt (fictional)`)
- `resourceType` (`Immunization`)
- `status` (`completed`)
- `vaccineCode.coding.code` (`115`)
- `vaccineCode.coding.display` (`Tdap`)
- `vaccineCode.coding.system` (`http://hl7.org/fhir/sid/cvx`)
- `vaccineCode.text` (`Tdap`)

**MedicationRequest, lost:**

- `_authoredOn.extension.url` (`http://hl7.org/fhir/StructureDefinition/data-absent-reason`)
- `_authoredOn.extension.valueCode` (`unknown`)
- `authoredOn` (`2009-02-27`)
- `contained.code.coding.code` (`2123111`)
- `contained.code.coding.display` (`Salbutamol 100 mcg inhaler`)
- `contained.code.coding.system` (`http://www.nlm.nih.gov/research/umls/rxnorm`)
- `contained.code.text` (`Salbutamol 100 mcg inhaler`)
- `contained.ingredient.itemCodeableConcept.coding.extension.url` (`http://hl7.org/fhir/StructureDefinition/data-absent-reason`)
- `contained.ingredient.itemCodeableConcept.coding.extension.valueCode` (`unknown`)
- `contained.resourceType` (`Medication`)
- `identifier.system` (`https://ehds.mabu.red/fhir/sid/graph-node`)
- `identifier.value` (`med-p1-2123111`)
- `intent` (`order`)
- `medicationReference.display` (`Salbutamol 100 mcg inhaler`)
- `requester.extension.url` (`http://hl7.org/fhir/StructureDefinition/data-absent-reason`)
- `requester.extension.valueCode` (`unknown`)
- `resourceType` (`MedicationRequest`)
- `status` (`active`)
- `subject.identifier._value.extension.url` (`http://hl7.org/fhir/StructureDefinition/data-absent-reason`)
- `subject.identifier._value.extension.valueCode` (`unknown`)
- `subject.identifier.system` (`http://fhir.de/sid/gkv/kvid-10`)

**MedicationStatement, lost:**

- `dosage.text` (`as needed, at most 8 puffs a day`)
- `effectivePeriod.start` (`2009-02-27`)
- `identifier.system` (`https://ehds.mabu.red/fhir/sid/graph-node`)
- `identifier.value` (`ms-p1-R03AC02`)
- `medicationCodeableConcept.coding.code` (`R03AC02`)
- `medicationCodeableConcept.coding.display` (`Salbutamol 100 mcg inhaler`)
- `medicationCodeableConcept.coding.system` (`http://www.whocc.no/atc`)
- `medicationCodeableConcept.text` (`Salbutamol 100 mcg inhaler`)
- `reasonCode.text` (`Asthma`)
- `resourceType` (`MedicationStatement`)
- `status` (`active`)

**Organization, lost:**

- `name` (`EHDS Integration Hub (demo)`)
- `resourceType` (`Organization`)

**Patient, lost:**

- `_birthDate.extension.url` (`http://hl7.org/fhir/StructureDefinition/data-absent-reason`)
- `_birthDate.extension.valueCode` (`masked`)
- `birthDate` (`1979-03-15`)
- `gender` (`female`)
- `identifier.system` (`https://ehds.mabu.red/fhir/sid/patient-record`)
- `identifier.value` (`P1`)
- `name.text` (`Patient 0a1b2c3d`)
- `resourceType` (`Patient`)

**Procedure, lost:**

- `identifier.system` (`https://ehds.mabu.red/fhir/sid/graph-node`)
- `identifier.value` (`proc-p1-399208008-2021-03-08`)

## Hospital Discharge Report

| Resource type | In | Out | Fields kept | Changed | Lost | Added |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| AllergyIntolerance | 1 | 1 | 11 | 1 | 0 | 3 |
| Composition | 1 | 1 | 9 | 2 | 3 | 0 |
| Condition | 1 | 1 | 8 | 1 | 4 | 3 |
| Encounter | 1 | 1 | 18 | 0 | 0 | 3 |
| MedicationRequest | 2 | 2 | 14 | 0 | 0 | 2 |
| Organization | 1 | 0 | 0 | 0 | 4 | 0 |
| Patient | 1 | 0 | 0 | 0 | 7 | 0 |
| Practitioner | 1 | 0 | 0 | 0 | 8 | 0 |
| Procedure | 1 | 1 | 6 | 0 | 0 | 1 |

**AllergyIntolerance, changed:**

- `onsetDateTime` (`2002-07-01` -> `2002-07-01T00:00:00`)

**AllergyIntolerance, added:**

- `clinicalStatus.coding.display` (`Active`)
- `code.text` (`Allergy to penicillin`)
- `verificationStatus.coding.display` (`Confirmed`)

**Composition, lost:**

- `author.display` (`Dr. Lena Vogt`)
- `identifier.system` (`https://ehds.mabu.red/fhir/sid/discharge-report`)
- `identifier.value` (`HDR-0001`)

**Composition, changed:**

- `section.title` (`Allergies and intolerances` -> `Allergies and Intolerances`)
- `title` (`Hospital discharge report (fictional)` -> `Hospital discharge report`)

**Condition, lost:**

- `category.coding.code` (`encounter-diagnosis`)
- `category.coding.display` (`Encounter Diagnosis`)
- `category.coding.system` (`http://terminology.hl7.org/CodeSystem/condition-category`)
- `recordedDate` (`2026-03-02`)

**Condition, changed:**

- `onsetDateTime` (`2026-03-01` -> `2026-03-01T00:00:00`)

**Condition, added:**

- `clinicalStatus.coding.display` (`Active`)
- `code.text` (`Pneumonia`)
- `verificationStatus.coding.display` (`Confirmed`)

**Encounter, added:**

- `hospitalization.admitSource.text` (`From accident/emergency department`)
- `hospitalization.dischargeDisposition.text` (`Home`)
- `reasonCode.text` (`Fever`)

**MedicationRequest, added:**

- `dosageInstruction.route.text` (`Oral route`)
- `medicationCodeableConcept.text` (`doxycycline hyclate 100 MG Oral Tablet`)

**Organization, lost:**

- `identifier.system` (`https://ehds.mabu.red/fhir/sid/organization`)
- `identifier.value` (`ALPHA-KLINIK`)
- `name` (`AlphaKlinik Berlin (fictional)`)
- `resourceType` (`Organization`)

**Patient, lost:**

- `birthDate` (`1968-04-02`)
- `gender` (`female`)
- `identifier.system` (`https://ehds.mabu.red/fhir/sid/patient`)
- `identifier.value` (`P1`)
- `name.family` (`Schmidt`)
- `name.given` (`Maria`)
- `resourceType` (`Patient`)

**Practitioner, lost:**

- `active` (`true`)
- `gender` (`female`)
- `identifier.system` (`https://ehds.mabu.red/fhir/sid/practitioner`)
- `identifier.value` (`PRAC-0001`)
- `name.family` (`Vogt`)
- `name.given` (`Lena`)
- `name.prefix` (`Dr.`)
- `resourceType` (`Practitioner`)

**Procedure, added:**

- `code.text` (`Plain chest X-ray`)

## KDS_Laborbericht

| Resource type | In | Out | Fields kept | Changed | Lost | Added |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Composition | 3 | 0 | 0 | 0 | 16 | 0 |
| DiagnosticReport | 3 | 3 | 11 | 3 | 8 | 1 |
| Observation | 12 | 12 | 11 | 0 | 23 | 0 |
| Organization | 6 | 0 | 0 | 0 | 2 | 0 |
| Patient | 3 | 0 | 0 | 0 | 6 | 0 |
| Provenance | 3 | 0 | 0 | 0 | 13 | 0 |

**Composition, lost:**

- `author.display` (`AlphaKlinik Berlin, Zentrallabor (fictional)`)
- `custodian.display` (`EHDS Integration Hub (demo)`)
- `date` (`2026-11-20T09:00:00Z`)
- `identifier.system` (`https://ehds.mabu.red/fhir/sid/lab-report`)
- `identifier.value` (`lab-p1-2026-08-21-alphaklinik-berlin-zentrallabor-fictional`)
- `resourceType` (`Composition`)
- `section.code.coding.code` (`26436-6`)
- `section.code.coding.display` (`Laboratory studies (set)`)
- `section.code.coding.system` (`http://loinc.org`)
- `section.title` (`Laboratory examinations`)
- `status` (`final`)
- `title` (`Laboratory report 2026-08-21, AlphaKlinik Berlin, Zentrallabor (fictional)`)
- `type.coding.code` (`11502-2`)
- `type.coding.display` (`Laboratory report`)
- `type.coding.system` (`http://loinc.org`)
- `type.text` (`Laboratory report`)

**DiagnosticReport, lost:**

- `basedOn.extension.url` (`http://hl7.org/fhir/StructureDefinition/data-absent-reason`)
- `basedOn.extension.valueCode` (`unknown`)
- `category.coding.display` (`Laboratory`)
- `extension.url` (`http://hl7.org/fhir/5.0/StructureDefinition/extension-DiagnosticReport.composition`)
- `identifier.assigner.display` (`EHDS Integration Hub (demo)`)
- `identifier.system` (`https://ehds.mabu.red/fhir/sid/lab-report`)
- `identifier.type.coding.display` (`Filler Identifier`)
- `performer.display` (`AlphaKlinik Berlin, Zentrallabor (fictional)`)

**DiagnosticReport, changed:**

- `code.coding.display` (`Laboratory report` -> `Laboratory report 2026-08-21, AlphaKlinik Berlin, Zentrallabor (fictional)`)
- `issued` (`2026-11-20T09:00:00Z` -> `2026-08-21T08:30:00Z`)

**DiagnosticReport, added:**

- `category.text` (`laboratory`)

**Observation, lost:**

- `category.coding.code` (`26436-6`)
- `category.coding.display` (`Laboratory`)
- `category.coding.system` (`http://loinc.org`)
- `effectiveDateTime` (`2026-08-21T08:30:00Z`)
- `extension.url` (`https://ehds.mabu.red/fhir/StructureDefinition/epa-ingest-source-kind`)
- `extension.valueCode` (`ocr-transcribed`)
- `extension.valueString` (`1@0.08,0.41,0.84,0.02`)
- `identifier.assigner.display` (`EHDS Integration Hub (demo)`)
- `identifier.system` (`https://ehds.mabu.red/fhir/sid/graph-node`)
- `identifier.type.coding.code` (`OBI`)
- `identifier.type.coding.display` (`Observation Instance Identifier`)
- `identifier.type.coding.system` (`http://terminology.hl7.org/CodeSystem/v2-0203`)
- `identifier.value` (`obs-p1-2089-1-2026-08-21`)
- `performer.display` (`AlphaKlinik Berlin, Zentrallabor (fictional)`)
- `referenceRange.high.code` (`mg/dL`)
- `referenceRange.high.system` (`http://unitsofmeasure.org`)
- `referenceRange.high.unit` (`mg/dL`)
- `referenceRange.high.value` (`116.0`)
- `referenceRange.low.code` (`mg/dL`)
- `referenceRange.low.system` (`http://unitsofmeasure.org`)
- `referenceRange.low.unit` (`mg/dL`)
- `referenceRange.low.value` (`0.0`)
- `referenceRange.text` (`0 - 116 mg/dL (as printed on the report)`)

**Organization, lost:**

- `name` (`AlphaKlinik Berlin, Zentrallabor (fictional)`)
- `resourceType` (`Organization`)

**Patient, lost:**

- `birthDate` (`1979-03-15`)
- `gender` (`female`)
- `identifier.system` (`https://ehds.mabu.red/fhir/sid/patient-record`)
- `identifier.value` (`P1`)
- `name.text` (`Maria Schmidt`)
- `resourceType` (`Patient`)

**Provenance, lost:**

- `activity.coding.code` (`CREATE`)
- `activity.coding.display` (`create`)
- `activity.coding.system` (`http://terminology.hl7.org/CodeSystem/v3-DataOperation`)
- `activity.text` (`Values reported by the performing laboratory`)
- `agent.type.coding.code` (`assembler`)
- `agent.type.coding.system` (`http://terminology.hl7.org/CodeSystem/provenance-participant-type`)
- `agent.who.display` (`AlphaKlinik Berlin, Zentrallabor (fictional)`)
- `entity.role` (`source`)
- `entity.what.display` (`The paper report scanned in the Klarbefund app`)
- `entity.what.identifier.system` (`https://ehds.mabu.red/fhir/sid/klarbefund-report`)
- `entity.what.identifier.value` (`0d3c6a52-6a3e-4c55-9d0e-8f1b2a7c4e19`)
- `recorded` (`2026-11-20T09:00:00Z`)
- `resourceType` (`Provenance`)
