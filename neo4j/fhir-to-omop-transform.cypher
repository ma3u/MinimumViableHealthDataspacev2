// Copyright (c) 2026 Sopra Steria SE and others
//
// This program and the accompanying materials are made available under the
// terms of the Apache License, Version 2.0 which is available at
// https://www.apache.org/licenses/LICENSE-2.0.
//
// SPDX-License-Identifier: Apache-2.0

// ============================================================================
// Phase 3b: FHIR R4 → OMOP CDM Transformation
//
// Transforms Layer 3 (FHIR Clinical Graph) nodes into Layer 4 (OMOP Research
// Analytics) nodes by creating OMOP-structured counterparts and MAP_TO links.
//
// Run after load_fhir_neo4j.py:
//   cat neo4j/fhir-to-omop-transform.cypher | \
//     docker exec -i health-dataspace-neo4j cypher-shell -u neo4j -p healthdataspace
//
// Re-runnable: MERGE only, and a second run creates nothing (every step skips
// a record that is already MAPPED_TO its OMOP counterpart). A row with
// `omopPath` is another path's (openEHR path 2, ADR-119, only on the
// comparison graph) and does not count: path 1 maps the record anyway.
//
// Two shapes of the FHIR layer reach this script, and it reads both:
//
// - Key. scripts/load_fhir_neo4j.py keys a node by `id`; the seeds under
//   neo4j/ and the FHIR document import key it by `resourceId`. A record's
//   key is `coalesce(fhirId, id, resourceId)`, the same fallback as
//   `fhirIdOf` in services/neo4j-proxy/src/fhir-resource.ts. A node with
//   none of the three is skipped rather than merged on a null id.
// - Dates. The loader writes strings ('2024-09-12T10:15:00Z'); the seeds
//   write Neo4j DATE and DATETIME values, on which `left()` fails. Every date
//   is read through `left(toString(x), 10)`, which gives 'YYYY-MM-DD' for a
//   string, a date and a datetime alike, and null for a missing one.
//
// The seeds also name a few properties differently from the loader; the
// coalesce() calls below read either (Observation `effectiveDate`,
// `valueQuantity`, `valueUnit`; MedicationRequest `medicationCode` and
// HAS_MEDICATION_REQUEST; Procedure `date`). An Observation without a
// category counts as uncategorised, as the loader's '' does.
//
// Art. 71 (ADR-062): an OMOP row written or adopted for a patient who opted
// out carries OptedOut from the start, as the FHIR document import does, so
// it never shows in secondary use and a reversal unmarks it with the rest.
//
// Keys (ADR-098). Every OMOP row is keyed by its CDM column, an integer:
// personId, visitOccurrenceId, conditionOccurrenceId, measurementId,
// drugExposureId, procedureOccurrenceId; every event row also carries its
// person's personId. The integer is the first 13 hex digits (52 bits) of the
// MD5 of the FHIR reference, `<type>/<id>`, so the same record gets the same
// row in every run, on every rebuilt graph and from
// scripts/generate-graph-seed.py, which derives it the same way. A MERGE on
// that key is also what adopts a row another writer already made. The link
// back to the FHIR record is the MAPPED_TO edge, never a property.
// ============================================================================

// ── 0. Older rows to the CDM keys (ADR-098) ─────────────────────────────────
// Graphs written before ADR-098 key OMOP rows three ways: this script's
// `id: 'omop-<kind>-' + FHIR id`, the graph seed's FHIR id under `visitId`,
// `conditionId`, `drugId`, `procedureId` and a text `measurementId`, and
// integers from neo4j/insert-synthetic-schema-data.cypher. A row without an
// integer key gets the one derived from its FHIR record: the record it is
// MAPPED_TO from, else the FHIR id it carries. An integer key it already has is
// kept. The old keys go. Re-runnable: each step only touches rows not yet
// converted.
//
// The test is valueType(), not `NOT (x IS :: INTEGER NOT NULL)`: on a property
// with a uniqueness constraint Neo4j 5.26 answers the negated type predicate
// from the index and finds no row whose key is missing (checked 2026-11-21).

MATCH (op:OMOPPerson)
WHERE valueType(op.personId) <> 'INTEGER NOT NULL'
OPTIONAL MATCH (p:Patient)-[:MAPPED_TO]->(op)
WITH op, head(collect(toString(coalesce(p.fhirId, p.id, p.resourceId)))) AS fromRecord
WITH op, coalesce(fromRecord,
       CASE WHEN op.id STARTS WITH 'omop-person-' THEN substring(op.id, 12) END) AS key
WHERE key IS NOT NULL
WITH op, reduce(n = 0, h IN split(left(apoc.util.md5(['Patient/' + key]), 13), '') |
       n * 16 + size(split('0123456789abcdef', h)[0])) AS personId
SET op.personId = personId,
    op.name = 'OMOP person ' + personId
REMOVE op.id
RETURN count(op) AS omop_person_keys_set;

MATCH (ov:OMOPVisitOccurrence)
WHERE valueType(ov.visitOccurrenceId) <> 'INTEGER NOT NULL'
OPTIONAL MATCH (r:Encounter)-[:MAPPED_TO]->(ov)
WITH ov, head(collect(toString(coalesce(r.fhirId, r.id, r.resourceId)))) AS fromRecord
WITH ov, coalesce(fromRecord, ov.visitId,
       CASE WHEN ov.id STARTS WITH 'omop-visit-' THEN substring(ov.id, 11) END) AS key
WHERE key IS NOT NULL
SET ov.visitOccurrenceId = reduce(n = 0, h IN split(left(apoc.util.md5(['Encounter/' + key]), 13), '') |
       n * 16 + size(split('0123456789abcdef', h)[0]))
REMOVE ov.id, ov.visitId
RETURN count(ov) AS visitoccurrence_keys_set;

MATCH (oc:OMOPConditionOccurrence)
WHERE valueType(oc.conditionOccurrenceId) <> 'INTEGER NOT NULL'
OPTIONAL MATCH (r:Condition)-[:MAPPED_TO]->(oc)
WITH oc, head(collect(toString(coalesce(r.fhirId, r.id, r.resourceId)))) AS fromRecord
WITH oc, coalesce(fromRecord, oc.conditionId,
       CASE WHEN oc.id STARTS WITH 'omop-cond-' THEN substring(oc.id, 10) END) AS key
WHERE key IS NOT NULL
SET oc.conditionOccurrenceId = reduce(n = 0, h IN split(left(apoc.util.md5(['Condition/' + key]), 13), '') |
       n * 16 + size(split('0123456789abcdef', h)[0]))
REMOVE oc.id, oc.conditionId
RETURN count(oc) AS conditionoccurrence_keys_set;

MATCH (om:OMOPMeasurement)
WHERE valueType(om.measurementId) <> 'INTEGER NOT NULL'
OPTIONAL MATCH (r:Observation)-[:MAPPED_TO]->(om)
WITH om, head(collect(toString(coalesce(r.fhirId, r.id, r.resourceId)))) AS fromRecord
WITH om, coalesce(fromRecord, CASE WHEN om.measurementId IS :: STRING THEN om.measurementId END,
       CASE WHEN om.id STARTS WITH 'omop-meas-' THEN substring(om.id, 10) END) AS key
WHERE key IS NOT NULL
SET om.measurementId = reduce(n = 0, h IN split(left(apoc.util.md5(['Observation/' + key]), 13), '') |
       n * 16 + size(split('0123456789abcdef', h)[0]))
REMOVE om.id
RETURN count(om) AS measurement_keys_set;

MATCH (od:OMOPDrugExposure)
WHERE valueType(od.drugExposureId) <> 'INTEGER NOT NULL'
OPTIONAL MATCH (r:MedicationRequest)-[:MAPPED_TO]->(od)
WITH od, head(collect(toString(coalesce(r.fhirId, r.id, r.resourceId)))) AS fromRecord
WITH od, coalesce(fromRecord, od.drugId,
       CASE WHEN od.id STARTS WITH 'omop-drug-' THEN substring(od.id, 10) END) AS key
WHERE key IS NOT NULL
SET od.drugExposureId = reduce(n = 0, h IN split(left(apoc.util.md5(['MedicationRequest/' + key]), 13), '') |
       n * 16 + size(split('0123456789abcdef', h)[0]))
REMOVE od.id, od.drugId
RETURN count(od) AS drugexposure_keys_set;

MATCH (opo:OMOPProcedureOccurrence)
WHERE valueType(opo.procedureOccurrenceId) <> 'INTEGER NOT NULL'
OPTIONAL MATCH (r:Procedure)-[:MAPPED_TO]->(opo)
WITH opo, head(collect(toString(coalesce(r.fhirId, r.id, r.resourceId)))) AS fromRecord
WITH opo, coalesce(fromRecord, opo.procedureId,
       CASE WHEN opo.id STARTS WITH 'omop-proc-' THEN substring(opo.id, 10) END) AS key
WHERE key IS NOT NULL
SET opo.procedureOccurrenceId = reduce(n = 0, h IN split(left(apoc.util.md5(['Procedure/' + key]), 13), '') |
       n * 16 + size(split('0123456789abcdef', h)[0]))
REMOVE opo.id, opo.procedureId
RETURN count(opo) AS procedureoccurrence_keys_set;

// This script hung visits on HAS_VISIT; every other writer and reader uses
// HAS_VISIT_OCCURRENCE.
MATCH (op:OMOPPerson)-[old:HAS_VISIT]->(ov:OMOPVisitOccurrence)
MERGE (op)-[:HAS_VISIT_OCCURRENCE]->(ov)
DELETE old
RETURN count(old) AS visit_edges_renamed;

// Every event row carries its person's key, the CDM's person_id.
MATCH (op:OMOPPerson)-[:HAS_VISIT_OCCURRENCE|HAS_CONDITION_OCCURRENCE|HAS_MEASUREMENT|HAS_DRUG_EXPOSURE|HAS_PROCEDURE_OCCURRENCE]->(x)
WHERE op.personId IS NOT NULL
  AND (x.personId IS NULL OR x.personId <> op.personId)
SET x.personId = op.personId
RETURN count(x) AS event_person_keys_set;

// ── 0b. Records that describe no realised event (ADR-122) ───────────────────
// The HL7 FHIR to OMOP IG 2.0.0 (rule f2o-060) keeps a record out of the
// clinical event tables when it was entered in error, cancelled, planned, not
// done or not confirmed. Without this a refuted diagnosis counts as one. The
// reason is written on the FHIR record as `omopExcluded`; steps 1 to 6 skip a
// record that has it, step 0c reports it. The allowed values are the IG's:
// anything else a record states, `unknown` included, keeps it out. A record
// that states nothing is mapped: many seeds and older loads kept no status,
// and FHIR makes verificationStatus optional.
//
// One deliberate difference, the hub's convention for prescriptions: the IG
// takes a MedicationRequest only with the intent `instance-order`. The hub's
// sources write `order`, so its drug exposures are prescriptions written, and
// `stopped` is a past prescription. Both are kept (ADR-122).
//
// First of all, the record of a Klarbefund app account never reaches OMOP
// (ADR-124): it is a real person's, who made an account for themself and gave
// no study consent. `sandbox` and `appAccount` mark the account,
// `contributedBy` a record the app sent, whoever's record it is in.

MATCH (r:Encounter|Condition|Observation|MedicationRequest|Procedure)
WITH r, CASE
  WHEN r.contributedBy = 'klarbefund-app'
    OR EXISTS { (p:Patient)-->(r) WHERE p.sandbox = true OR p.appAccount IS NOT NULL }
    THEN 'app account'
  WHEN r:Condition THEN
    CASE WHEN coalesce(r.verificationStatus, '') IN ['', 'confirmed'] THEN null
         ELSE 'verificationStatus: ' + r.verificationStatus END
  WHEN r:MedicationRequest AND NOT coalesce(r.intent, '') IN
       ['', 'order', 'original-order', 'reflex-order', 'filler-order', 'instance-order']
    THEN 'intent: ' + r.intent
  WHEN coalesce(r.status, '') = '' THEN null
  WHEN r:Encounter AND r.status IN ['finished', 'in-progress', 'arrived', 'triaged'] THEN null
  WHEN r:Observation AND r.status IN ['final', 'amended', 'corrected'] THEN null
  WHEN r:MedicationRequest AND r.status IN ['active', 'completed', 'stopped'] THEN null
  WHEN r:Procedure AND r.status = 'completed' THEN null
  ELSE 'status: ' + r.status
END AS reason
WHERE coalesce(r.omopExcluded, '') <> coalesce(reason, '')
SET r.omopExcluded = reason
RETURN count(r) AS records_reclassified;

// The same finding as a label, which the question assistant's queries exclude
// (ADR-135, packages/query-rules/src/opt-out.ts). An app account's record has
// OwnUseOnly instead: its reason above says nothing about its status.
MATCH (r:Encounter|Condition|Observation|MedicationRequest|Procedure)
WHERE NOT r:NotRealised AND r.omopExcluded <> 'app account'
SET r:NotRealised
RETURN count(r) AS records_marked_not_realised;

MATCH (r:NotRealised)
WHERE r.omopExcluded IS NULL OR r.omopExcluded = 'app account'
REMOVE r:NotRealised
RETURN count(r) AS records_realised_again;

// A row an earlier run wrote for such a record goes. Only this path's rows: a
// row with `omopPath` is another path's.
MATCH (r:Encounter|Condition|Observation|MedicationRequest|Procedure)-[:MAPPED_TO]->(x)
WHERE r.omopExcluded IS NOT NULL
  AND x.omopPath IS NULL
  AND (x:OMOPVisitOccurrence OR x:OMOPConditionOccurrence OR x:OMOPMeasurement
    OR x:OMOPDrugExposure OR x:OMOPProcedureOccurrence)
WITH collect(DISTINCT x) AS rows
FOREACH (x IN rows | DETACH DELETE x)
RETURN size(rows) AS omop_rows_of_excluded_records_removed;

// An app account's person goes with every row it has, found from the person:
// the app replaces its weekly means on each sync, which left rows whose
// Observation is gone (219 of 409 on the live hub, 2026-12-23).
MATCH (p:Patient)-[:MAPPED_TO]->(op:OMOPPerson)
WHERE p.sandbox = true OR p.appAccount IS NOT NULL
OPTIONAL MATCH (op)-[:HAS_VISIT_OCCURRENCE|HAS_CONDITION_OCCURRENCE|HAS_MEASUREMENT|HAS_DRUG_EXPOSURE|HAS_PROCEDURE_OCCURRENCE]->(x)
WITH collect(DISTINCT op) AS persons, collect(DISTINCT x) AS rows
FOREACH (n IN rows + persons | DETACH DELETE n)
RETURN size(persons) AS omop_persons_of_app_accounts_removed,
       size(rows) AS omop_rows_of_app_accounts_removed;

// ── 0c. Exclusion report ─────────────────────────────────────────────────────
// Filtering leaves no trace in L4, so each run says what it left out and why.
MATCH (r:Encounter|Condition|Observation|MedicationRequest|Procedure)
WHERE r.omopExcluded IS NOT NULL
RETURN labels(r)[0] AS resourceType, r.omopExcluded AS reason, count(r) AS records_excluded
ORDER BY resourceType, reason;

// ── 1. OMOPPerson from Patient ───────────────────────────────────────────────
// Map each FHIR Patient to an OMOPPerson with CDM-compatible fields.
//
// No name: the OMOP CDM has no column for one, and this is the research
// layer. It used to copy the patient's name here, which put names in front of
// every researcher (#475). The label is a neutral one derived from the key.
//
// Only a patient with something for research gets a person: a condition, a
// medication, a procedure or a mappable observation (the events of steps 3
// to 6). Step 7 would delete any other person again, and a second run would
// create it once more.

MATCH (p:Patient)
WHERE NOT (p)-[:MAPPED_TO]->(:OMOPPerson)
WITH p, toString(coalesce(p.fhirId, p.id, p.resourceId)) AS key
WHERE key IS NOT NULL
  AND (EXISTS { (p)-[:HAS_CONDITION]->(c:Condition) WHERE c.omopExcluded IS NULL }
    OR EXISTS {
      (p)-[:HAS_MEDICATION|HAS_MEDICATION_REQUEST]->(m:MedicationRequest)
      WHERE m.omopExcluded IS NULL
    }
    OR EXISTS { (p)-[:HAS_PROCEDURE]->(pr:Procedure) WHERE pr.omopExcluded IS NULL }
    OR EXISTS {
      (p)-[:HAS_OBSERVATION]->(o:Observation)
      WHERE o.omopExcluded IS NULL
        AND coalesce(o.category, '') IN ['laboratory', 'vital-signs', '']
    })
WITH p,
     reduce(n = 0, h IN split(left(apoc.util.md5(['Patient/' + key]), 13), '') |
       n * 16 + size(split('0123456789abcdef', h)[0])) AS personId,
     CASE p.gender WHEN 'male' THEN 8507 WHEN 'female' THEN 8532 ELSE 0 END AS gender,
     // Unknown stays empty (ADR-123). It was 1900, a person of 126 in every age group.
     toInteger(left(toString(p.birthDate), 4)) AS yearOfBirth
MERGE (op:OMOPPerson {personId: personId})
  ON CREATE SET op.name            = 'OMOP person ' + personId,
                op.genderConceptId = gender,
                op.yearOfBirth     = yearOfBirth,
                op.ethnicity       = 'Unknown',
                op.raceConceptId   = 0
  ON MATCH SET  op.genderConceptId = gender,
                op.yearOfBirth     = coalesce(yearOfBirth, op.yearOfBirth)
MERGE (p)-[:MAPPED_TO]->(op)
FOREACH (_o IN CASE WHEN p:OptedOut THEN [1] ELSE [] END | SET op:OptedOut)
RETURN count(op) AS omop_persons_mapped;

// ── 1b. Repair: OMOP persons that carry a copied patient name ──────────────
// Graphs transformed before #475 gave each OMOPPerson its patient's name.
// Idempotent: once replaced, the name no longer equals the patient's.

MATCH (p:Patient)-[:MAPPED_TO]->(op:OMOPPerson)
WHERE op.name = p.name
SET op.name = 'OMOP person ' + toString(op.personId)
RETURN count(op) AS omop_person_names_removed;

// ── 1c. Repair: the birth year follows the record (ADR-123) ─────────────────
// Step 1 skips a person it has mapped. One that carries the invented 1900 loses
// it, and one without a year gets it once the patient has a birth date. A
// person whose patient was born in 1900 keeps the year.

MATCH (p:Patient)-[:MAPPED_TO]->(op:OMOPPerson)
WITH op, toInteger(left(toString(p.birthDate), 4)) AS recorded
WHERE (recorded IS NULL AND op.yearOfBirth = 1900)
   OR (recorded IS NOT NULL AND op.yearOfBirth IS NULL)
SET op.yearOfBirth = recorded
RETURN count(op) AS omop_birth_years_corrected;

// The same for the gender of a person step 1 did not write:
// neo4j/insert-synthetic-schema-data.cypher leaves seven without one.

MATCH (p:Patient)-[:MAPPED_TO]->(op:OMOPPerson)
WHERE op.genderConceptId IS NULL
SET op.genderConceptId = CASE p.gender WHEN 'male' THEN 8507 WHEN 'female' THEN 8532 ELSE 0 END
RETURN count(op) AS omop_genders_filled;

// Steps 2 to 6 MERGE each event on the key derived from its FHIR record. A row
// scripts/generate-graph-seed.py already wrote for that record has the same
// key, so it is found rather than written a second time, and gets the
// MAPPED_TO it lacked.

// ── 2. OMOPVisitOccurrence from Encounter ────────────────────────────────
// The visit concept comes from the encounter's class first (ADR-123), by the
// IG's table (https://hl7.org/fhir/uv/omop/2.0.0/en/ConceptMap-EncounterClass.html);
// `ambulatory`, `inpatient` and `emergency` are the words of
// scripts/generate-graph-seed.py. Any other class is 0, "no standard concept",
// and visitSourceValue keeps it. Every class but three used to be an
// outpatient visit, home and virtual ones and the word `inpatient` included.
// The concept is written on the Encounter, so that a visit an earlier run
// mapped is corrected by the same table.

MATCH (e:Encounter)
WITH e, CASE e.class
       WHEN 'AMB'        THEN 9202
       WHEN 'ambulatory' THEN 9202
       WHEN 'IMP'        THEN 9201
       WHEN 'inpatient'  THEN 9201
       WHEN 'EMER'       THEN 9203
       WHEN 'emergency'  THEN 9203
       WHEN 'OBSENC'     THEN 262
       WHEN 'VR'         THEN 722455
       WHEN 'HH'         THEN 581476
       ELSE 0
     END AS concept
WHERE e.omopVisitConceptId IS NULL OR e.omopVisitConceptId <> concept
SET e.omopVisitConceptId = concept
RETURN count(e) AS encounter_classes_mapped;

MATCH (e:Encounter)-[:MAPPED_TO]->(ov:OMOPVisitOccurrence)
WHERE ov.omopPath IS NULL
  AND (coalesce(ov.visitConceptId, -1) <> e.omopVisitConceptId
       OR coalesce(ov.visitSourceValue, '') <> coalesce(e.class, ''))
SET ov.visitConceptId   = e.omopVisitConceptId,
    ov.visitSourceValue = e.class
RETURN count(ov) AS omop_visit_concepts_corrected;

MATCH (p:Patient)-[:HAS_ENCOUNTER]->(e:Encounter)
MATCH (p)-[:MAPPED_TO]->(op:OMOPPerson)
WHERE e.omopExcluded IS NULL
  AND NOT (e)-[:MAPPED_TO]->(:OMOPVisitOccurrence)
WITH e, op, p:OptedOut AS optedOut, toString(coalesce(e.fhirId, e.id, e.resourceId)) AS key,
     left(toString(e.date), 10) AS day,
     e.omopVisitConceptId AS visitConceptId
WHERE key IS NOT NULL
WITH e, op, optedOut, key, day, visitConceptId,
     reduce(n = 0, h IN split(left(apoc.util.md5(['Encounter/' + key]), 13), '') |
       n * 16 + size(split('0123456789abcdef', h)[0])) AS cdmId
MERGE (ov:OMOPVisitOccurrence {visitOccurrenceId: cdmId})
  ON CREATE SET ov.name           = 'Visit ' + coalesce(day, key),
                  ov.visitStartDate = coalesce(day, ''),
                  ov.visitConceptId = visitConceptId,
                  ov.visitSourceValue = e.class,
                  ov.personId       = op.personId
  ON MATCH SET  ov.visitStartDate = coalesce(day, ''),
                  ov.visitConceptId = visitConceptId,
                  ov.visitSourceValue = e.class,
                  ov.personId       = op.personId
MERGE (e)-[:MAPPED_TO]->(ov)
MERGE (op)-[:HAS_VISIT_OCCURRENCE]->(ov)
FOREACH (_o IN CASE WHEN optedOut THEN [1] ELSE [] END | SET ov:OptedOut)
RETURN count(ov) AS omop_visits_mapped;

// ── 3. OMOPConditionOccurrence from Condition ────────────────────────────

MATCH (p:Patient)-[:HAS_CONDITION]->(c:Condition)
MATCH (p)-[:MAPPED_TO]->(op:OMOPPerson)
WHERE c.omopExcluded IS NULL
  AND NOT EXISTS { MATCH (c)-[:MAPPED_TO]->(x:OMOPConditionOccurrence) WHERE x.omopPath IS NULL }
WITH c, op, p:OptedOut AS optedOut, toString(coalesce(c.fhirId, c.id, c.resourceId)) AS key,
     left(toString(c.onsetDate), 10) AS day
WHERE key IS NOT NULL
WITH c, op, optedOut, key, day,
     reduce(n = 0, h IN split(left(apoc.util.md5(['Condition/' + key]), 13), '') |
       n * 16 + size(split('0123456789abcdef', h)[0])) AS cdmId
MERGE (oc:OMOPConditionOccurrence {conditionOccurrenceId: cdmId})
  ON CREATE SET oc.name                 = coalesce(c.display, c.name, key),
                  oc.conditionStartDate   = coalesce(day, ''),
                  oc.conditionSourceValue = c.code,
                  oc.conditionConceptId   = 0,
                  oc.personId             = op.personId
  ON MATCH SET  oc.conditionStartDate   = coalesce(day, ''),
                  oc.conditionSourceValue = c.code,
                  oc.personId             = op.personId
MERGE (c)-[:MAPPED_TO]->(oc)
MERGE (op)-[:HAS_CONDITION_OCCURRENCE]->(oc)
FOREACH (_o IN CASE WHEN optedOut THEN [1] ELSE [] END | SET oc:OptedOut)
RETURN count(oc) AS omop_conditions_mapped;

// Link OMOPConditionOccurrence → SnomedConcept (vocabulary bridge)
MATCH (c:Condition)-[:CODED_BY]->(sc:SnomedConcept)
MATCH (c)-[:MAPPED_TO]->(oc:OMOPConditionOccurrence)
MERGE (oc)-[:CODED_BY]->(sc)
RETURN count(sc) AS snomed_links_on_omop_conditions;

// ── 4. OMOPMeasurement from Observation ──────────────────────────────────

MATCH (p:Patient)-[:HAS_OBSERVATION]->(o:Observation)
MATCH (p)-[:MAPPED_TO]->(op:OMOPPerson)
WHERE o.omopExcluded IS NULL
  AND NOT EXISTS { MATCH (o)-[:MAPPED_TO]->(x:OMOPMeasurement) WHERE x.omopPath IS NULL }
  AND coalesce(o.category, '') IN ['laboratory', 'vital-signs', '']
  // A panel with components and no value of its own is measured per
  // component, in 4b (#1218).
  AND (size(coalesce(o.componentCodes, [])) = 0
       OR coalesce(o.value, o.valueQuantity) IS NOT NULL)
// A coded result (urine colour, smoking status: valueCodeableConcept) has no
// number. It was written as valueAsNumber 0.0 and its code was lost (#1432,
// scripts/fhir-omop/README.md). Its code is now value_source_value and its
// value_as_concept_id 0, "no standard concept", as measurementConceptId is
// until a vocabulary maps it; value_as_number stays empty, as it does for an
// Observation with no value at all.
WITH o, op, p:OptedOut AS optedOut, toString(coalesce(o.fhirId, o.id, o.resourceId)) AS key,
     left(toString(coalesce(o.dateTime, o.effectiveDate, o.date)), 10) AS day,
     toFloat(coalesce(o.value, o.valueQuantity)) AS value,
     coalesce(o.unit, o.valueUnit, '') AS unit,
     o.valueCode AS valueCode
WHERE key IS NOT NULL
WITH o, op, optedOut, key, day, value, unit, valueCode,
     CASE WHEN valueCode IS NULL THEN null ELSE 0 END AS valueConcept,
     reduce(n = 0, h IN split(left(apoc.util.md5(['Observation/' + key]), 13), '') |
       n * 16 + size(split('0123456789abcdef', h)[0])) AS cdmId
MERGE (om:OMOPMeasurement {measurementId: cdmId})
  ON CREATE SET om.name                   = coalesce(o.display, o.name, key),
                  om.measurementConceptId   = 0
SET om.measurementDate        = coalesce(day, ''),
    om.measurementSourceValue = o.code,
    om.valueAsNumber          = value,
    om.valueAsConceptId       = valueConcept,
    om.valueSourceValue       = valueCode,
    om.unit                   = unit,
    om.personId               = op.personId
MERGE (o)-[:MAPPED_TO]->(om)
MERGE (op)-[:HAS_MEASUREMENT]->(om)
FOREACH (_o IN CASE WHEN optedOut THEN [1] ELSE [] END | SET om:OptedOut)
RETURN count(om) AS omop_measurements_mapped;

// Rows written before the coded value was kept: step 4 skips an Observation
// it has mapped, so a row that holds 0.0 for a result with no number is
// corrected here, and gets the code once the loader has stored it.
MATCH (o:Observation)-[:MAPPED_TO]->(om:OMOPMeasurement)
WHERE om.omopPath IS NULL
  AND size(coalesce(o.componentCodes, [])) = 0
  AND coalesce(o.value, o.valueQuantity) IS NULL
  AND (om.valueAsNumber IS NOT NULL
       OR coalesce(om.valueSourceValue, '') <> coalesce(o.valueCode, ''))
SET om.valueAsNumber    = null,
    om.valueAsConceptId = CASE WHEN o.valueCode IS NULL THEN null ELSE 0 END,
    om.valueSourceValue = o.valueCode
RETURN count(om) AS omop_measurements_without_a_number_corrected;

// Link OMOPMeasurement → LoincCode (vocabulary bridge)
MATCH (o:Observation)-[:CODED_BY]->(lc:LoincCode)
MATCH (o)-[:MAPPED_TO]->(om:OMOPMeasurement)
MERGE (om)-[:CODED_BY]->(lc)
RETURN count(lc) AS loinc_links_on_omop_measurements;

// ── 4b. One OMOPMeasurement per component (#1218) ─────────────────────────
// A blood pressure panel holds its systolic and diastolic values as
// components (scripts/load_fhir_neo4j.py keeps them as aligned lists); OMOP
// has one row per value, so each component becomes its own measurement, keyed
// by the CDM id of "Observation/<id>/component/<LOINC>" and coded by its own
// LOINC code.
MATCH (p:Patient)-[:HAS_OBSERVATION]->(o:Observation)
MATCH (p)-[:MAPPED_TO]->(op:OMOPPerson)
WHERE o.omopExcluded IS NULL
  AND size(coalesce(o.componentCodes, [])) > 0
  AND coalesce(o.category, '') IN ['laboratory', 'vital-signs', '']
WITH o, op, p:OptedOut AS optedOut, toString(coalesce(o.fhirId, o.id, o.resourceId)) AS key,
     left(toString(coalesce(o.dateTime, o.effectiveDate, o.date)), 10) AS day
WHERE key IS NOT NULL
UNWIND range(0, size(o.componentCodes) - 1) AS i
WITH o, op, optedOut, key, day, o.componentCodes[i] AS code,
     toFloat(o.componentValues[i]) AS value,
     coalesce(o.componentUnits[i], '') AS unit,
     coalesce(o.componentDisplays[i], o.componentCodes[i]) AS name
WITH o, op, optedOut, day, code, value, unit, name,
     reduce(n = 0, h IN split(left(apoc.util.md5(['Observation/' + key + '/component/' + code]), 13), '') |
       n * 16 + size(split('0123456789abcdef', h)[0])) AS cdmId
MERGE (om:OMOPMeasurement {measurementId: cdmId})
  ON CREATE SET om.name                   = name,
                  om.measurementConceptId   = 0
SET om.measurementDate        = coalesce(day, ''),
    om.measurementSourceValue = code,
    om.valueAsNumber          = value,
    om.unit                   = unit,
    om.personId               = op.personId
MERGE (o)-[:MAPPED_TO]->(om)
MERGE (op)-[:HAS_MEASUREMENT]->(om)
FOREACH (_o IN CASE WHEN optedOut THEN [1] ELSE [] END | SET om:OptedOut)
WITH om, code
OPTIONAL MATCH (lc:LoincCode {loincNumber: code})
FOREACH (_ IN CASE WHEN lc IS NULL THEN [] ELSE [1] END | MERGE (om)-[:CODED_BY]->(lc))
RETURN count(om) AS omop_component_measurements_mapped;

// ── 5. OMOPDrugExposure from MedicationRequest ───────────────────────────
// No daysSupply: the CDM wants it empty unless the source states it, and no
// source of the hub does. It was 30 for every prescription (ADR-123).

MATCH (p:Patient)-[:HAS_MEDICATION|HAS_MEDICATION_REQUEST]->(m:MedicationRequest)
MATCH (p)-[:MAPPED_TO]->(op:OMOPPerson)
WHERE m.omopExcluded IS NULL
  AND NOT EXISTS { MATCH (m)-[:MAPPED_TO]->(x:OMOPDrugExposure) WHERE x.omopPath IS NULL }
WITH DISTINCT m, op, p:OptedOut AS optedOut, toString(coalesce(m.fhirId, m.id, m.resourceId)) AS key,
     left(toString(m.date), 10) AS day
WHERE key IS NOT NULL
WITH m, op, optedOut, key, day,
     reduce(n = 0, h IN split(left(apoc.util.md5(['MedicationRequest/' + key]), 13), '') |
       n * 16 + size(split('0123456789abcdef', h)[0])) AS cdmId
MERGE (od:OMOPDrugExposure {drugExposureId: cdmId})
  ON CREATE SET od.name              = coalesce(m.display, m.name, key),
                  od.drugExposureStart = coalesce(day, ''),
                  od.drugSourceValue   = coalesce(m.code, m.medicationCode),
                  od.drugConceptId     = 0,
                  od.personId          = op.personId
  ON MATCH SET  od.drugExposureStart = coalesce(day, ''),
                  od.drugSourceValue   = coalesce(m.code, m.medicationCode),
                  od.personId          = op.personId
MERGE (m)-[:MAPPED_TO]->(od)
MERGE (op)-[:HAS_DRUG_EXPOSURE]->(od)
FOREACH (_o IN CASE WHEN optedOut THEN [1] ELSE [] END | SET od:OptedOut)
RETURN count(od) AS omop_drug_exposures_mapped;

// Repair: rows written before carry the invented 30. A loader that starts to
// read a real supply has to restrict this step.
MATCH (:MedicationRequest)-[:MAPPED_TO]->(od:OMOPDrugExposure)
WHERE od.omopPath IS NULL AND od.daysSupply = 30
WITH DISTINCT od
REMOVE od.daysSupply
RETURN count(od) AS omop_invented_days_supply_removed;

// Link OMOPDrugExposure → RxNormConcept (vocabulary bridge)
MATCH (m:MedicationRequest)-[:CODED_BY]->(rxn:RxNormConcept)
MATCH (m)-[:MAPPED_TO]->(od:OMOPDrugExposure)
MERGE (od)-[:CODED_BY]->(rxn)
RETURN count(rxn) AS rxnorm_links_on_omop_drug_exposures;

// ── 6. OMOPProcedureOccurrence from Procedure ────────────────────────────

MATCH (p:Patient)-[:HAS_PROCEDURE]->(pr:Procedure)
MATCH (p)-[:MAPPED_TO]->(op:OMOPPerson)
WHERE pr.omopExcluded IS NULL
  AND NOT EXISTS { MATCH (pr)-[:MAPPED_TO]->(x:OMOPProcedureOccurrence) WHERE x.omopPath IS NULL }
WITH pr, op, p:OptedOut AS optedOut, toString(coalesce(pr.fhirId, pr.id, pr.resourceId)) AS key,
     left(toString(coalesce(pr.performedStart, pr.date)), 10) AS day
WHERE key IS NOT NULL
WITH pr, op, optedOut, key, day,
     reduce(n = 0, h IN split(left(apoc.util.md5(['Procedure/' + key]), 13), '') |
       n * 16 + size(split('0123456789abcdef', h)[0])) AS cdmId
MERGE (opo:OMOPProcedureOccurrence {procedureOccurrenceId: cdmId})
  ON CREATE SET opo.name                 = coalesce(pr.display, pr.name, key),
                  opo.procedureDate        = coalesce(day, ''),
                  opo.procedureSourceValue = pr.code,
                  opo.procedureConceptId   = 0,
                  opo.personId             = op.personId
  ON MATCH SET  opo.procedureDate        = coalesce(day, ''),
                  opo.procedureSourceValue = pr.code,
                  opo.personId             = op.personId
MERGE (pr)-[:MAPPED_TO]->(opo)
MERGE (op)-[:HAS_PROCEDURE_OCCURRENCE]->(opo)
FOREACH (_o IN CASE WHEN optedOut THEN [1] ELSE [] END | SET opo:OptedOut)
RETURN count(opo) AS omop_procedure_occurrences_mapped;

// Link OMOPProcedureOccurrence → SnomedConcept (vocabulary bridge)
MATCH (pr:Procedure)-[:CODED_BY]->(sc:SnomedConcept)
MATCH (pr)-[:MAPPED_TO]->(opo:OMOPProcedureOccurrence)
MERGE (opo)-[:CODED_BY]->(sc)
RETURN count(sc) AS snomed_links_on_omop_procedures;

// ── 7. Cleanup: Remove orphaned OMOPPerson (no clinical events) ─────────────
// An OMOPPerson with no downstream HAS_CONDITION_OCCURRENCE / HAS_DRUG_EXPOSURE /
// HAS_MEASUREMENT / HAS_PROCEDURE_OCCURRENCE has nothing to contribute to research
// analytics. Detach-delete keeps EHDS OMOP-4.7 passing (no orphan OMOP persons).
MATCH (op:OMOPPerson)
WHERE NOT (op)-[:HAS_CONDITION_OCCURRENCE]->()
  AND NOT (op)-[:HAS_DRUG_EXPOSURE]->()
  AND NOT (op)-[:HAS_MEASUREMENT]->()
  AND NOT (op)-[:HAS_PROCEDURE_OCCURRENCE]->()
WITH collect(op) AS orphans
FOREACH (op IN orphans | DETACH DELETE op)
RETURN size(orphans) AS orphan_omop_persons_removed;

// ── 8. Summary ───────────────────────────────────────────────────────────────

MATCH (n)
WHERE n:OMOPPerson
   OR n:OMOPVisitOccurrence
   OR n:OMOPConditionOccurrence
   OR n:OMOPMeasurement
   OR n:OMOPDrugExposure
   OR n:OMOPProcedureOccurrence
RETURN labels(n)[0] AS omopLayer, count(n) AS total
ORDER BY omopLayer;
