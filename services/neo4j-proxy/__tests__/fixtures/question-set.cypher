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

// What P13 and P14 hold carries their marker, as in the hub.
MATCH (p:OptedOut)-[*1..2]->(n) SET n:OptedOut;
MATCH (p:OwnUseOnly)-[*1..2]->(n) SET n:OwnUseOnly;

// Last, so a load that stopped halfway is not taken for a complete one.
CREATE (:QuestionSetFixture {loadedAt: datetime()});
