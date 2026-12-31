// The patients the question set asks about (question-set.neo4j.test.ts, #1581).
//
// Fourteen made-up patients, small enough to count by hand. Twelve may be
// counted. P13 opted out (Art. 71) and P14 is an app account (ADR-133); both
// have every condition and medication, so an answer that includes either is
// one too high. The other traps:
//
//   Stress                3 records per patient     records are not patients
//   Rheumatoid arthritis  3 patients, 6 records     masked, though 6 records
//   Digoxin               2 patients, 20 records    masked, though 20 records
//   Prediabetes           6 patients                is not diabetes
//   Diabetes of P06       held through an encounter
//   Lisinopril of P11     the older relationship and property names
//   A prescription        with an empty name and its id as the name
//   Records that did not happen (ADR-135): refuted diabetes of P07, gout of
//   P01 to P06, stress of P12 entered in error, a cancelled lisinopril of P12,
//   drafts of digoxin for P03 to P06, a planned encounter of P07. The status
//   that does count: 'stopped', 'resolved', 'confirmed' and none at all.
//
// Changing a patient here changes the expected numbers in question-set.json.

UNWIND range(1, 14) AS i
CREATE (p:Patient {
  id: 'P' + right('0' + i, 2),
  name: 'Question Set ' + i,
  gender: CASE WHEN i <= 7 OR i > 12 THEN 'female' ELSE 'male' END,
  birthDate: toString(date() - duration({years: CASE WHEN i <= 6 THEN 40 ELSE 70 END, months: 6}))
})
FOREACH (_ IN CASE WHEN i = 13 THEN [1] ELSE [] END | SET p:OptedOut)
FOREACH (_ IN CASE WHEN i = 14 THEN [1] ELSE [] END | SET p:OwnUseOnly);

// name, first and last patient, records per patient
UNWIND [
  ['Diabetes mellitus type 2 (disorder)', 1, 5, 1],
  ['Prediabetes (finding)', 7, 12, 1],
  ['Stress (finding)', 1, 8, 3],
  ['Rheumatoid arthritis (disorder)', 1, 3, 2],
  ['Essential hypertension (disorder)', 3, 12, 1],
  ['Cough (finding)', 3, 8, 1]
] AS row
MATCH (p:Patient)
WITH row, p, toInteger(right(p.id, 2)) AS i
WHERE row[1] <= i <= row[2] OR i > 12
UNWIND range(1, row[3]) AS n
CREATE (p)-[:HAS_CONDITION]->(:Condition {id: p.id + '-' + row[0] + '-' + n, display: row[0]});

MATCH (p:Patient)
WITH p, toInteger(right(p.id, 2)) AS i
WHERE i <= 6 OR i > 12
CREATE (p)-[:HAS_ENCOUNTER]->(e:Encounter {id: p.id + '-e', class: 'AMB'})
FOREACH (_ IN CASE WHEN i = 6 THEN [1] ELSE [] END |
  CREATE (e)-[:HAS_CONDITION]->(:Condition {id: p.id + '-e-c', display: 'Diabetes mellitus type 2 (disorder)'}));

UNWIND [
  ['lisinopril 10 MG Oral Tablet', 3, 10, 3],
  ['Metformin hydrochloride 500 MG Oral Tablet', 1, 5, 1],
  ['Digoxin 0.125 MG Oral Tablet', 1, 2, 10],
  ['', 1, 6, 1]
] AS row
MATCH (p:Patient)
WITH row, p, toInteger(right(p.id, 2)) AS i
WHERE row[1] <= i <= row[2] OR i > 12
UNWIND range(1, row[3]) AS n
CREATE (p)-[:HAS_MEDICATION]->(:MedicationRequest {
  id: p.id + '-' + row[0] + '-' + n, display: row[0], name: randomUUID()});

MATCH (p:Patient {id: 'P11'})
CREATE (p)-[:HAS_MEDICATION_REQUEST]->(:MedicationRequest {
  id: 'P11-m', display: 'lisinopril 10 MG Oral Tablet', medicationCode: '314076'});

// Records of events that did not happen. The test marks them with the OMOP
// transform's own rules, so none of them may change an answer.
UNWIND [
  ['Diabetes mellitus type 2 (disorder)', 7, 7, 'refuted'],
  ['Gout (disorder)', 1, 6, 'provisional'],
  ['Stress (finding)', 12, 12, 'entered-in-error']
] AS row
MATCH (p:Patient)
WITH row, p, toInteger(right(p.id, 2)) AS i
WHERE row[1] <= i <= row[2]
CREATE (p)-[:HAS_CONDITION]->(:Condition {
  id: p.id + '-' + row[0] + '-not', display: row[0], verificationStatus: row[3]});

UNWIND [
  ['lisinopril 10 MG Oral Tablet', 12, 12, 'cancelled'],
  ['Digoxin 0.125 MG Oral Tablet', 3, 6, 'draft']
] AS row
MATCH (p:Patient)
WITH row, p, toInteger(right(p.id, 2)) AS i
WHERE row[1] <= i <= row[2]
CREATE (p)-[:HAS_MEDICATION]->(:MedicationRequest {
  id: p.id + '-' + row[0] + '-not', display: row[0], intent: 'order', status: row[3]});

MATCH (p:Patient {id: 'P07'})
CREATE (p)-[:HAS_ENCOUNTER]->(:Encounter {id: 'P07-e', class: 'AMB', status: 'planned'});

// A status that counts, on records the answers already contain.
MATCH (:Patient {id: 'P05'})-[:HAS_CONDITION]->(c:Condition)
WHERE c.verificationStatus IS NULL SET c.status = 'resolved', c.verificationStatus = 'confirmed';
MATCH (:Patient {id: 'P05'})-[:HAS_MEDICATION]->(m:MedicationRequest)
WHERE m.status IS NULL SET m.status = 'stopped', m.intent = 'order';

// How recent and how coded the diagnoses are, for the basis of an answer. P01
// to P04 are the latest, in November; the fifth person makes it October. P13
// and P14, one refuted record and one date still to come must not count.
MATCH (p:Patient)-[:HAS_CONDITION]->(c:Condition)
WITH c, toInteger(right(p.id, 2)) AS i
SET c.importedAt = datetime('2026-12-29T06:00:00Z'),
    c.lastImportedAt = CASE WHEN i <= 4 THEN datetime('2026-12-30T06:00:00Z') END,
    c.onsetDate = CASE WHEN i <= 4 THEN '2026-11-0' + i WHEN i <= 12 THEN '2026-10-15' ELSE '2026-12-01' END,
    c.code = CASE WHEN c.display IN ['Cough (finding)', 'Essential hypertension (disorder)'] THEN 'X' ELSE '' END;
MATCH (c:Condition {id: 'P07-Diabetes mellitus type 2 (disorder)-not'}) SET c.onsetDate = '2026-12-01';
MATCH (c:Condition {id: 'P12-Prediabetes (finding)-1'}) SET c.onsetDate = '2999-01-01';

// What P13 and P14 hold carries their marker, as in the hub.
MATCH (p:OptedOut)-[*1..2]->(n) SET n:OptedOut;
MATCH (p:OwnUseOnly)-[*1..2]->(n) SET n:OwnUseOnly;

// For the questions no template answers.
CREATE FULLTEXT INDEX clinical_search IF NOT EXISTS
FOR (n:Condition|Observation|MedicationRequest|Procedure) ON EACH [n.display];
CALL db.awaitIndexes(60);

// Datasets, and glossary terms: "cystic fibrosis" is not one. A diabetes
// dataset is found by its own code, the code of a kind of diabetes, or its
// title alone.
UNWIND [
  ['diabetes', '73211009'], ['type 2 diabetes', '44054006'], ['t2dm', '44054006'],
  ['type 1 diabetes', '46635009'], ['cancer', '363346000'], ['oncology', '363346000'],
  ['uti', '68566005']
] AS row
MERGE (:NlqGlossary {kind: 'concept', term: row[0], code: row[1]});
MERGE (:NlqGlossary {kind: 'country', term: 'german', code: 'DE'});
UNWIND [
  ['ds-diabetes', 'Diabetes registry', '73211009', 'AlphaKlinik Berlin', 'DE'],
  ['ds-cf', 'Cystic fibrosis lung function', '190905008', 'Limburg Medical Centre', 'NL'],
  ['ds-t2-code', 'Metformin cohort', '44054006', 'Limburg Medical Centre', 'NL'],
  ['ds-t2-title', 'Journeys with Type 2 Diabetes', 'none', 'AlphaKlinik Berlin', 'DE'],
  ['ds-t1-title', 'Type 1 diabetes in schools', 'none', 'Limburg Medical Centre', 'NL'],
  ['ds-lung', 'Lung Cancer Screening', 'none', 'Limburg Medical Centre', 'NL'],
  ['ds-use', 'Hospital utilisation', 'none', 'Limburg Medical Centre', 'NL'],
  ['ds-asthma', 'Asthma inhaler use', '195967001', 'AlphaKlinik Berlin', 'DE']
] AS row
MERGE (p:Participant {name: row[3], country: row[4]})
CREATE (p)<-[:PUBLISHED_BY]-(:HealthDataset {datasetId: row[0], title: row[1]})
       -[:HAS_THEME]->(:EEHRxFCategory {code: row[2]});

// Last, so a load that stopped halfway is not taken for a complete one.
CREATE (:QuestionSetFixture {loadedAt: datetime()});
