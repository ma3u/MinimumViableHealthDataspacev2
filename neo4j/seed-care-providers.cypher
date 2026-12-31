// Copyright (c) 2026 Sopra Steria SE and others
//
// This program and the accompanying materials are made available under the
// terms of the Apache License, Version 2.0 which is available at
// https://www.apache.org/licenses/LICENSE-2.0.
//
// SPDX-License-Identifier: Apache-2.0

// ==============================================================================
// Who and what produced a record: Practitioner, PractitionerRole,
// CareOrganization and Device as nodes (#1217, ADR-104)
//
// The draft EEHRxF implementing act (Ares(2026)10884928) defines
// EHDSHealthProfessional, EHDSOrganisation and EHDSDevice in Annex X, and an
// ePrescription needs a health professional as its author, 1..* (annex lines
// 770 to 771). The seeds kept the performer as text on the record
// (`performer: 'AlphaKlinik Berlin, Zentrallabor (fictional)'`) and no
// prescriber at all. This file gives each a node and links the records:
//
//   (:Observation|DiagnosticReport|Immunization)-[:PERFORMED_BY]->(:CareOrganization|PractitionerRole)
//   (:Observation)-[:MEASURED_BY]->(:Device)
//   (:MedicationRequest)-[:PRESCRIBED_BY]->(:PractitionerRole)
//   (:Encounter)-[:SERVICE_PROVIDER]->(:CareOrganization)
//   (:PractitionerRole)-[:PRACTITIONER]->(:Practitioner)
//   (:PractitionerRole)-[:AT_ORGANIZATION]->(:CareOrganization)-[:PART_OF]->(:CareOrganization)
//   (:Patient)-[:HAS_DEVICE]->(:Device), (:Device)-[:OWNED_BY]->(:CareOrganization)
//
// The `performer` text stays on the records for the readers that show it.
// Every organisation and person here is fictional. Profession codes are
// ISCO-08 (ILO, annex line 2821), device types EMDN (annex line 2485); a
// consumer fitness tracker is no medical device under Regulation (EU)
// 2017/745 and has no EMDN code, so it says so instead.
//
// Every MATCH seeks a literal label on an indexed key (init-schema.cypher:
// the resourceId constraints and the performer indexes), never a scan: the
// Azure graph holds Synthea's records beside these (#1288). Idempotent.
//
// neo4j/seed.sh runs it after neo4j/seed-study-results.cypher and
// neo4j/seed-persona-overview.cypher, which write the records it links. By hand:
//
//   docker exec -i health-dataspace-neo4j \
//     cypher-shell -u neo4j -p healthdataspace < neo4j/seed-care-providers.cypher
// ==============================================================================

// ── 1. Care organisations: the providers and the departments that perform ─────
// type: HL7 organization-type, `prov` a healthcare provider, `dept` a department.
UNWIND [
  {id: 'org-alphaklinik-berlin', name: 'AlphaKlinik Berlin (fictional)', type: 'prov', typeDisplay: 'Healthcare Provider', city: 'Berlin', country: 'DE', partOf: null},
  {id: 'org-alphaklinik-zentrallabor', name: 'AlphaKlinik Berlin, Zentrallabor (fictional)', type: 'dept', typeDisplay: 'Hospital Department', city: 'Berlin', country: 'DE', partOf: 'org-alphaklinik-berlin'},
  {id: 'org-alphaklinik-kardiologie', name: 'AlphaKlinik Berlin, Kardiologie (fictional)', type: 'dept', typeDisplay: 'Hospital Department', city: 'Berlin', country: 'DE', partOf: 'org-alphaklinik-berlin'},
  {id: 'org-alphaklinik-radiologie', name: 'AlphaKlinik Berlin, Radiologie (fictional)', type: 'dept', typeDisplay: 'Hospital Department', city: 'Berlin', country: 'DE', partOf: 'org-alphaklinik-berlin'},
  {id: 'org-lmc', name: 'Limburg Medical Centre (fictional)', type: 'prov', typeDisplay: 'Healthcare Provider', city: 'Maastricht', country: 'NL', partOf: null},
  {id: 'org-lmc-klinisch-laboratorium', name: 'Limburg Medical Centre, Klinisch Laboratorium (fictional)', type: 'dept', typeDisplay: 'Hospital Department', city: 'Maastricht', country: 'NL', partOf: 'org-lmc'},
  {id: 'org-lmc-radiology', name: 'Limburg Medical Centre, Radiology (fictional)', type: 'dept', typeDisplay: 'Hospital Department', city: 'Maastricht', country: 'NL', partOf: 'org-lmc'},
  {id: 'org-hausarztpraxis-musterstadt', name: 'Hausarztpraxis Musterstadt (fictional)', type: 'prov', typeDisplay: 'Healthcare Provider', city: 'Berlin', country: 'DE', partOf: null},
  {id: 'org-huisartsenpraktijk-maasdal', name: 'Huisartsenpraktijk Maasdal (fictional)', type: 'prov', typeDisplay: 'Healthcare Provider', city: 'Maastricht', country: 'NL', partOf: null}
] AS m
MERGE (co:CareOrganization {resourceId: m.id})
SET co.name = m.name, co.typeCode = m.type, co.typeDisplay = m.typeDisplay,
    co.city = m.city, co.country = m.country, co.fictional = true,
    co.identifier = 'https://ehds.mabu.red/fhir/sid/care-organization|' + m.id
WITH co, m WHERE m.partOf IS NOT NULL
MATCH (parent:CareOrganization {resourceId: m.partOf})
MERGE (co)-[:PART_OF]->(parent);

// ── 2. Health professionals and the roles they act in ──────────────────────────
// ISCO-08 unit groups: 2211 Generalist medical practitioners,
// 2212 Specialist medical practitioners.
UNWIND [
  {id: 'prac-jana-keller', prefix: 'Dr. med.', given: 'Jana', family: 'Keller', gender: 'female',
   role: 'role-jana-keller-musterstadt', org: 'org-hausarztpraxis-musterstadt', isco: '2211', iscoDisplay: 'Generalist medical practitioners'},
  {id: 'prac-sanne-dekker', prefix: null, given: 'Sanne', family: 'Dekker', gender: 'female',
   role: 'role-sanne-dekker-maasdal', org: 'org-huisartsenpraktijk-maasdal', isco: '2211', iscoDisplay: 'Generalist medical practitioners'},
  {id: 'prac-malte-brandt', prefix: 'Dr. med.', given: 'Malte', family: 'Brandt', gender: 'male',
   role: 'role-malte-brandt-kardiologie', org: 'org-alphaklinik-kardiologie', isco: '2212', iscoDisplay: 'Specialist medical practitioners'}
] AS m
MERGE (pr:Practitioner {resourceId: m.id})
SET pr.prefix = m.prefix, pr.given = m.given, pr.family = m.family,
    pr.name = trim(coalesce(m.prefix + ' ', '') + m.given + ' ' + m.family),
    pr.gender = m.gender, pr.fictional = true,
    pr.identifier = 'https://ehds.mabu.red/fhir/sid/practitioner|' + m.id
MERGE (role:PractitionerRole {resourceId: m.role})
SET role.iscoCode = m.isco, role.iscoDisplay = m.iscoDisplay, role.active = true,
    role.fictional = true
MERGE (role)-[:PRACTITIONER]->(pr)
WITH role, m
MATCH (co:CareOrganization {resourceId: m.org})
MERGE (role)-[:AT_ORGANIZATION]->(co);

// ── 3. Devices ─────────────────────────────────────────────────────────────────
// The department's electrocardiograph has an EMDN code; a patient's fitness
// tracker or ring is a consumer product, so emdnCode stays empty and
// medicalDevice false.
UNWIND [
  {id: 'dev-alphaklinik-kardiologie-ecg', name: 'Resting ECG recorder, Kardiologie (fictional)', emdn: 'Z12050301', emdnDisplay: 'GENERAL PURPOSE ELECTROCARDIOGRAPHS', medical: true, owner: 'org-alphaklinik-kardiologie', patient: null},
  {id: 'dev-P1-fitness-tracker', name: 'Fictional fitness tracker', emdn: null, emdnDisplay: null, medical: false, owner: null, patient: 'P1'},
  {id: 'dev-P2-fitness-ring', name: 'Fictional fitness ring', emdn: null, emdnDisplay: null, medical: false, owner: null, patient: 'P2'}
] AS m
MERGE (d:Device {resourceId: m.id})
SET d.deviceName = m.name, d.emdnCode = m.emdn, d.emdnDisplay = m.emdnDisplay,
    d.medicalDevice = m.medical, d.fictional = true,
    d.typeText = CASE WHEN m.medical THEN m.emdnDisplay ELSE 'Consumer wearable, not a medical device' END
WITH d, m
CALL (d, m) {
  MATCH (co:CareOrganization {resourceId: m.owner})
  MERGE (d)-[:OWNED_BY]->(co)
}
CALL (d, m) {
  MATCH (p:Patient {resourceId: m.patient})
  MERGE (p)-[:HAS_DEVICE]->(d)
};

// ── 4. Records to the organisation that performed them ────────────────────────
UNWIND [
  {text: 'AlphaKlinik Berlin, Zentrallabor (fictional)', org: 'org-alphaklinik-zentrallabor'},
  {text: 'AlphaKlinik Berlin, Kardiologie (fictional)', org: 'org-alphaklinik-kardiologie'},
  {text: 'Limburg Medical Centre, Klinisch Laboratorium (fictional)', org: 'org-lmc-klinisch-laboratorium'}
] AS m
MATCH (co:CareOrganization {resourceId: m.org})
MATCH (o:Observation {performer: m.text})
MERGE (o)-[:PERFORMED_BY]->(co);

UNWIND [
  {text: 'AlphaKlinik Berlin, Kardiologie (fictional)', org: 'org-alphaklinik-kardiologie'},
  {text: 'AlphaKlinik Berlin, Radiologie (fictional)', org: 'org-alphaklinik-radiologie'},
  {text: 'Limburg Medical Centre, Radiology (fictional)', org: 'org-lmc-radiology'}
] AS m
MATCH (co:CareOrganization {resourceId: m.org})
MATCH (dr:DiagnosticReport {performer: m.text})
MERGE (dr)-[:PERFORMED_BY]->(co);

// The cardiologist signs the Kardiologie's reports beside the department.
MATCH (role:PractitionerRole {resourceId: 'role-malte-brandt-kardiologie'})
MATCH (dr:DiagnosticReport {performer: 'AlphaKlinik Berlin, Kardiologie (fictional)'})
MERGE (dr)-[:PERFORMED_BY]->(role);

MATCH (co:CareOrganization {resourceId: 'org-hausarztpraxis-musterstadt'})
MATCH (im:Immunization {performer: 'Hausarztpraxis Musterstadt (fictional)'})
MERGE (im)-[:PERFORMED_BY]->(co);

// ── 5. Values to the device that measured them ────────────────────────────────
// The resting ECGs (dr-ecg-*) on the department's recorder; the weekly means
// on the patient's own wearable.
MATCH (d:Device {resourceId: 'dev-alphaklinik-kardiologie-ecg'})
MATCH (o:Observation {performer: 'AlphaKlinik Berlin, Kardiologie (fictional)'})
WHERE o.resourceId STARTS WITH 'dr-ecg-'
MERGE (o)-[:MEASURED_BY]->(d);

UNWIND [
  {patient: 'P1', text: 'Fictional fitness tracker', device: 'dev-P1-fitness-tracker'},
  {patient: 'P2', text: 'Fictional fitness ring', device: 'dev-P2-fitness-ring'}
] AS m
MATCH (d:Device {resourceId: m.device})
MATCH (o:Observation {performer: m.text})
WHERE EXISTS { (:Patient {resourceId: m.patient})-[:HAS_OBSERVATION]->(o) }
MERGE (o)-[:MEASURED_BY]->(d);

// ── 6. Prescriptions to the professional who wrote them ────────────────────────
// An ePrescription needs its prescriber (annex lines 770 to 771): P1's
// prescriptions are her GP's in Berlin, P2's his huisarts's in Maastricht.
UNWIND [
  {patient: 'P1', role: 'role-jana-keller-musterstadt'},
  {patient: 'P2', role: 'role-sanne-dekker-maasdal'}
] AS m
MATCH (role:PractitionerRole {resourceId: m.role})
MATCH (p:Patient {resourceId: m.patient})-[:HAS_MEDICATION_REQUEST|HAS_MEDICATION]->(mr:MedicationRequest)
MERGE (mr)-[:PRESCRIBED_BY]->(role);

// ── 7. The hospital a stay was in (ADR-138) ────────────────────────────────────
UNWIND [
  {stay: 'enc-p1-stay-2021-03-08', org: 'org-alphaklinik-berlin'},
  {stay: 'enc-1005-stay-2026-06-15', org: 'org-lmc'}
] AS m
MATCH (co:CareOrganization {resourceId: m.org})
MATCH (enc:Encounter {resourceId: m.stay})
MERGE (enc)-[:SERVICE_PROVIDER]->(co);
