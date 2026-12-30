# OMOP vocabulary subset for Eos

Written by `scripts/openehr/vocabulary.py check` (#1386 A9, ADR-116 decision 9). The
subset is built from the public OHDSI vocabulary service; the repository holds only
[`manifest.json`](../../../services/openehr/vocabulary/manifest.json), ids and codes.

- Manifest: 10 concept ids, 35 codes
- Subset: 42 concepts, 6 relationships, vocabularies Condition Status, LOINC, None, OMOP Extension, SNOMED, Type Concept, UCUM, Visit
- Codes the service does not know: 3 (`UCUM` mL/min/{1.73_m2}, `UCUM` {INR}, `local` at0131)

| Check | Result | Observed |
| ----- | ------ | -------- |
| Eos converts the compositions (POST /ehr answers 200) | pass | {'amount of ehrs mapped': 7, 'amount of clinical data table rows added': 10, 'amount of compositions mapped': 10} |
| Every concept Eos asked for is in the manifest | pass | 0 ids, 0 codes missing |
| Clinical rows reach the OMOP tables | pass | person 7, visit_occurrence 11, condition_occurrence 35, measurement 12, observation 2, procedure_occurrence 8 |
| Every condition, measurement, observation and procedure gets a standard concept | pass | condition_occurrence 0 of 35 at 0, measurement 0 of 12 at 0, observation 0 of 2 at 0, procedure_occurrence 0 of 8 at 0 |

## Rows and concept 0

| Column | Rows | Concept 0 |
| ------ | ---- | --------- |
| `person.gender_concept_id` | 7 | 7 |
| `person.race_concept_id` | 7 | 7 |
| `person.ethnicity_concept_id` | 7 | 7 |
| `person.gender_source_concept_id` | 7 | 7 |
| `person.race_source_concept_id` | 7 | 7 |
| `person.ethnicity_source_concept_id` | 7 | 0 |
| `visit_occurrence.visit_concept_id` | 11 | 0 |
| `visit_occurrence.visit_type_concept_id` | 11 | 0 |
| `visit_occurrence.visit_source_concept_id` | 11 | 0 |
| `visit_occurrence.admitted_from_concept_id` | 11 | 10 |
| `visit_occurrence.discharged_to_concept_id` | 11 | 10 |
| `condition_occurrence.condition_concept_id` | 35 | 0 |
| `condition_occurrence.condition_type_concept_id` | 35 | 0 |
| `condition_occurrence.condition_status_concept_id` | 35 | 0 |
| `condition_occurrence.condition_source_concept_id` | 35 | 0 |
| `measurement.measurement_concept_id` | 12 | 0 |
| `measurement.measurement_type_concept_id` | 12 | 0 |
| `measurement.operator_concept_id` | 12 | 0 |
| `measurement.value_as_concept_id` | 12 | 0 |
| `measurement.unit_concept_id` | 12 | 3 |
| `measurement.measurement_source_concept_id` | 12 | 0 |
| `measurement.unit_source_concept_id` | 12 | 3 |
| `measurement.meas_event_field_concept_id` | 12 | 0 |
| `observation.observation_concept_id` | 2 | 0 |
| `observation.observation_type_concept_id` | 2 | 0 |
| `observation.value_as_concept_id` | 2 | 0 |
| `observation.qualifier_concept_id` | 2 | 2 |
| `observation.unit_concept_id` | 2 | 0 |
| `observation.observation_source_concept_id` | 2 | 0 |
| `observation.obs_event_field_concept_id` | 2 | 0 |
| `procedure_occurrence.procedure_concept_id` | 8 | 0 |
| `procedure_occurrence.procedure_type_concept_id` | 8 | 0 |
| `procedure_occurrence.modifier_concept_id` | 8 | 0 |
| `procedure_occurrence.procedure_source_concept_id` | 8 | 0 |
