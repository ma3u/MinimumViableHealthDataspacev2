# freshEHR's EHDS templates at Xt-EHR 1.0.0

Written by `scripts/openehr/xtehr_rewrite.py` (#1386) from freshEHR [`1a38396e`](https://github.com/freshehr/EHDS/tree/1a38396ecfeb058cd08a4e1cfe01502b4082fa3e) and the Xt-EHR logical models 0.2.1 and 1.0.0. The change is [`freshehr-xtehr-1.0.0.patch`](freshehr-xtehr-1.0.0.patch); the paths and their successors are those of [`xtehr-drift.md`](xtehr-drift.md).

## Summary

- Annotations naming an EHDS model: 123, in 16 templates; 12 templates change.
- Annotations by status: moved 34, removed 7, valid 82.
- Values changed: `mapTargetFhirPath` 34, `mapTargetName` 20, `mapTargetCardinality` 16, `mapTargetDefinition` 59.
- The rewritten templates against 1.0.0: 101 of 107 distinct paths name a 1.0.0 element; 6 do not (below); 0 carry a cardinality other than the model's.

Cardinality and definition change only where freshEHR had copied 0.2.1's; a value written by hand stays. `mapTargetBindings` stays.

## Left for freshEHR

These paths have no element in 1.0.0. Their annotations are unchanged: whether to drop the mapping or map the node elsewhere is freshEHR's call.

| Path | Templates | Closest in 1.0.0 |
| --- | --- | --- |
| `EHDSAllergyIntolerance.typeOfPropensity` | EHDS Allergy intolerance.t.json | allergy or intolerance is no longer a separate element |
| `EHDSDosaging.asNeededFor` | EHDS Dosaging.t.json | only asNeeded remains; the coded reason is gone |
| `EHDSDosaging.timing.event` | EHDS Dosaging.t.json | no exact administration times in 1.0.0; repeat.timeOfDay is the closest |
| `EHDSDosaging.timing.repeat.eventTime.offset` | EHDS Dosaging.t.json | eventTime is a single element in 1.0.0 |
| `EHDSMedicationDispense.substitution.reason` | local/EHDS Medication Dispense.t.json | the dispense no longer records why it substituted |
| `EHDSMedicationPrescription.prescriptionItem.preparationInstructions` | local/EHDS Medication Prescription.t.json | no preparation instructions in 1.0.0 |

## Cardinality other than the model's

None: every annotated cardinality is the 1.0.0 model's.

## Not in the patch

- The mapping CSVs in `Mappings/` name the same paths. freshEHR generates them from the templates' Web Template export, so they follow once the templates are exported again.
- The README says the mappings are to 0.2.1.
- freshEHR edits the templates in a modelling tool. Applied there, the change survives the next export; applied to the files alone, an export from an older copy would undo it.

## Changes per template

| Template | Annotations | Changed | Paths moved |
| --- | ---: | ---: | ---: |
| EHDS Allergy intolerance.t.json | 12 | 6 | 3 |
| EHDS Condition.t.json | 14 | 5 | 4 |
| EHDS Device use.t.json | 3 | 3 | 2 |
| EHDS Device.t.json | 13 | 10 | 2 |
| EHDS Dosaging.t.json | 17 | 13 | 13 |
| EHDS Medication statement.t.json | 4 | 4 | 3 |
| EHDS Medication.t.json | 17 | 13 | 2 |
| EHDS Procedure.t.json | 8 | 7 | 2 |
| local/EHDS Allergies and Intolerances.t.json | 3 | 0 | 0 |
| local/EHDS Body structure.t.json | 5 | 2 | 0 |
| local/EHDS Medical Devices and Implants.t.json | 1 | 1 | 0 |
| local/EHDS Medication Dispense.t.json | 6 | 5 | 2 |
| local/EHDS Medication Prescription.t.json | 11 | 4 | 1 |
| local/EHDS Medication Summary.t.json | 3 | 0 | 0 |
| local/EHDS Problems.t.json | 3 | 0 | 0 |
| local/EHDS Procedures.t.json | 3 | 0 | 0 |

## Moved paths

| 0.2.1 | 1.0.0 | Why |
| --- | --- | --- |
| `EHDSAllergyIntolerance.status` | `EHDSAllergyIntolerance.header.status` | the header's status (1..1) now carries the clinical status |
| `EHDSAllergyIntolerance.description` | `EHDSAllergyIntolerance.note` | free text moved to note |
| `EHDSAllergyIntolerance.reaction.date` | `EHDSAllergyIntolerance.reaction.onset` | renamed |
| `EHDSCondition.problemStatus` | `EHDSCondition.header.status` | the header's status (1..1) now carries the clinical status |
| `EHDSDeviceUse.startDate` | `EHDSDeviceUse.periodOfUse` | start and end merged into one period |
| `EHDSDeviceUse.endDate` | `EHDSDeviceUse.periodOfUse` | start and end merged into one period |
| `EHDSDevice.identifier` | `EHDSDevice.instanceIdentifier` | split into instanceIdentifier and udi |
| `EHDSDosaging` | `EHDSDosage` | model renamed to EHDSDosage |
| `EHDSDosaging.sequence` | `EHDSDosage.dosageDetails.sequence` | model renamed to EHDSDosage |
| `EHDSDosaging.text` | `EHDSDosage.renderedDosageInstruction` | free text dosage is now the rendered instruction |
| `EHDSDosaging.doseAndRate.rate[x]` | `EHDSDosage.dosageDetails.doseAndRate.rate[x]` | model renamed to EHDSDosage |
| `EHDSDosaging.doseAndRate.dose[x]` | `EHDSDosage.dosageDetails.doseAndRate.dose[x]` | model renamed to EHDSDosage |
| `EHDSDosaging.timing.repeat.duration` | `EHDSDosage.dosageDetails.repeat.duration` | model renamed to EHDSDosage |
| `EHDSDosaging.timing` | `EHDSDosage.dosageDetails.repeat` | timing flattened into repeat |
| `EHDSDosaging.timing.repeat.eventTime` | `EHDSDosage.dosageDetails.repeat.eventTime` | model renamed to EHDSDosage |
| `EHDSDosaging.timing.repeat.eventTime.when` | `EHDSDosage.dosageDetails.repeat.eventTime` | eventTime is a single element in 1.0.0 |
| `EHDSDosaging.asNeeded` | `EHDSDosage.dosageDetails.asNeeded` | model renamed to EHDSDosage |
| `EHDSDosaging.timing.repeat.frequency` | `EHDSDosage.dosageDetails.repeat.frequency` | model renamed to EHDSDosage |
| `EHDSDosaging.timing.repeat.dayOfWeek` | `EHDSDosage.dosageDetails.repeat.dayOfWeek` | model renamed to EHDSDosage |
| `EHDSMedicationStatement` | `EHDSMedicationUse` | model renamed to EHDSMedicationUse |
| `EHDSMedicationStatement.medicationReason` | `EHDSMedicationUse.reason[x]` | renamed |
| `EHDSMedicationStatement.periodOfUse` | `EHDSMedicationUse.periodOfUse` | model renamed to EHDSMedicationUse |
| `EHDSMedication.identifyingCode.identifyingCodeCodeableConcept` | `EHDSMedication.identifyingCode[x]` | the choice element, written as a slice name |
| `EHDSMedication.packSize` | `EHDSMedication.item.amount` | the items' combined amount is the package size |
| `EHDSProcedure.date[x]` | `EHDSProcedure.procedureDate[x]` | renamed |
| `EHDSMedicationDispense.substitution.substitutionOccurred` | `EHDSMedicationDispense.substitutionOccurred` | moved up out of substitution |
| `EHDSMedicationDispense.comment` | `EHDSMedicationDispense.note` | renamed |
| `EHDSMedicationPrescription.prescriptionItem.comment` | `EHDSMedicationPrescription.prescriptionItem.note` | renamed |
