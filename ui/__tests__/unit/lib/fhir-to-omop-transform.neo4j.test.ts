/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * neo4j/fhir-to-omop-transform.cypher against a real Neo4j, inside one
 * transaction that is rolled back, so the graph is left as it was.
 *
 * The FHIR layer reaches the transform in three shapes, and the test writes a
 * fictional record in each before running it:
 *
 * - the seeds under neo4j/: keyed by `resourceId` only, dates as Neo4j DATE
 *   and DATETIME values, `valueQuantity`, HAS_MEDICATION_REQUEST;
 * - scripts/load_fhir_neo4j.py: keyed by `id`, dates as strings;
 * - scripts/generate-graph-seed.py before ADR-098: OMOP rows already written,
 *   keyed by the FHIR id (`visitId`, `conditionId`), without a MAPPED_TO.
 *
 * and an OMOP person this transform wrote before ADR-098, keyed by
 * `id: 'omop-person-<FHIR id>'` with its visit on HAS_VISIT, which step 0
 * brings to the CDM keys.
 *
 * Skipped unless OMOP_TRANSFORM_IT_BOLT points at a Neo4j (an empty one will
 * do; a seeded one also exercises the rest of the graph):
 *
 *   OMOP_TRANSFORM_IT_BOLT=bolt://localhost:7687 npx vitest run __tests__/unit/lib/fhir-to-omop-transform.neo4j.test.ts
 *
 * With fhir-document-import.neo4j.test.ts in the same run, pass
 * --no-file-parallelism: both hold one long transaction over the same graph,
 * and Neo4j answers two of them in parallel with a deadlock.
 */
import { createHash } from "crypto";
import neo4j, { type Transaction } from "neo4j-driver";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { omopTransformStatements } from "../../fixtures/omop-transform";

const BOLT = process.env.OMOP_TRANSFORM_IT_BOLT;

/** ADR-098: 52 bits of the MD5 of the FHIR reference, as the transform derives it. */
const cdmId = (reference: string) =>
  parseInt(createHash("md5").update(reference).digest("hex").slice(0, 13), 16);

interface Changes {
  nodesCreated: number;
  nodesDeleted: number;
  relationshipsCreated: number;
  relationshipsDeleted: number;
}

const FIXTURES = `
MERGE (seed:Patient {resourceId: 'it-omop-seed'})
  ON CREATE SET seed.name = 'Testperson Seed', seed.gender = 'female',
                seed.birthDate = date('1971-05-02')
MERGE (enc:Encounter {resourceId: 'it-omop-seed-enc'})
  ON CREATE SET enc.class = 'AMB', enc.date = datetime('2024-03-04T09:30:00Z')
MERGE (seed)-[:HAS_ENCOUNTER]->(enc)
MERGE (cond:Condition {resourceId: 'it-omop-seed-cond'})
  ON CREATE SET cond.code = '44054006', cond.display = 'Type 2 diabetes mellitus',
                cond.onsetDate = date('2023-06-15')
MERGE (seed)-[:HAS_CONDITION]->(cond)
MERGE (obs:Observation {resourceId: 'it-omop-seed-obs'})
  ON CREATE SET obs.code = '4548-4', obs.display = 'HbA1c', obs.category = 'laboratory',
                obs.valueQuantity = 6.4, obs.valueUnit = '%',
                obs.effectiveDate = date('2024-09-12')
MERGE (seed)-[:HAS_OBSERVATION]->(obs)
MERGE (med:MedicationRequest {resourceId: 'it-omop-seed-med'})
  ON CREATE SET med.medicationCode = '860975', med.display = 'Metformin 500mg',
                med.date = datetime('2024-03-04T10:00:00Z')
MERGE (seed)-[:HAS_MEDICATION_REQUEST]->(med)
MERGE (proc:Procedure {resourceId: 'it-omop-seed-proc'})
  ON CREATE SET proc.code = '73761001', proc.display = 'Colonoscopy',
                proc.performedStart = localdatetime('2024-04-05T08:00:00')
MERGE (seed)-[:HAS_PROCEDURE]->(proc)

MERGE (loader:Patient {id: 'it-omop-loader'})
  ON CREATE SET loader.name = 'Testperson Loader', loader.gender = 'male',
                loader.birthDate = '1980-01-01'
MERGE (lobs:Observation {id: 'it-omop-loader-obs'})
  ON CREATE SET lobs.code = '2339-0', lobs.display = 'Glucose', lobs.category = '',
                lobs.value = '5.5', lobs.unit = 'mmol/L',
                lobs.dateTime = '2024-02-03T10:00:00Z'
MERGE (loader)-[:HAS_OBSERVATION]->(lobs)
MERGE (lmed:MedicationRequest {id: 'it-omop-loader-med'})
  ON CREATE SET lmed.code = '197361', lmed.display = 'Amlodipine 5mg',
                lmed.date = '2024-02-04T11:00:00Z'
MERGE (loader)-[:HAS_MEDICATION]->(lmed)

MERGE (bpp:Patient {id: 'it-omop-bp'})
  ON CREATE SET bpp.name = 'Testperson Blood Pressure', bpp.gender = 'female',
                bpp.birthDate = '1975-03-03'
MERGE (bpo:Observation {id: 'it-omop-bp-panel'})
  ON CREATE SET bpo.code = '85354-9', bpo.display = 'Blood pressure panel',
                bpo.category = 'vital-signs', bpo.dateTime = '2024-05-06T08:00:00+02:00',
                bpo.componentCodes = ['8462-4', '8480-6'],
                bpo.componentDisplays = ['Diastolic Blood Pressure', 'Systolic Blood Pressure'],
                bpo.componentValues = [82.0, 131.0],
                bpo.componentUnits = ['mm[Hg]', 'mm[Hg]'],
                bpo.componentUcumCodes = ['mm[Hg]', 'mm[Hg]'],
                bpo.componentAbsentCodes = []
MERGE (bpp)-[:HAS_OBSERVATION]->(bpo)

MERGE (cp:Patient {id: 'it-omop-coded'})
  ON CREATE SET cp.name = 'Testperson Coded', cp.gender = 'female',
                cp.birthDate = '1982-02-02'
MERGE (cobs:Observation {id: 'it-omop-coded-colour'})
  ON CREATE SET cobs.code = '5778-6', cobs.display = 'Color of Urine',
                cobs.category = 'laboratory', cobs.dateTime = '2024-06-07T09:00:00Z',
                cobs.valueCode = '371254008', cobs.valueCodeSystem = 'http://snomed.info/sct',
                cobs.valueDisplay = 'Brown color (qualifier value)'
MERGE (cp)-[:HAS_OBSERVATION]->(cobs)
MERGE (nobs:Observation {id: 'it-omop-coded-none'})
  ON CREATE SET nobs.code = '2339-0', nobs.display = 'Glucose',
                nobs.category = 'laboratory', nobs.dateTime = '2024-06-07T09:00:00Z'
MERGE (cp)-[:HAS_OBSERVATION]->(nobs)
MERGE (oldobs:Observation {id: 'it-omop-coded-written-before'})
  ON CREATE SET oldobs.code = '5767-9', oldobs.display = 'Appearance of Urine',
                oldobs.category = 'laboratory', oldobs.dateTime = '2024-06-07T09:00:00Z',
                oldobs.valueCode = '7766007'
MERGE (cp)-[:HAS_OBSERVATION]->(oldobs)
MERGE (oldm:OMOPMeasurement {measurementId: -990101})
  ON CREATE SET oldm.name = 'Appearance of Urine', oldm.valueAsNumber = 0.0,
                oldm.measurementSourceValue = '5767-9'
MERGE (oldobs)-[:MAPPED_TO]->(oldm)

MERGE (out:Patient:OptedOut {resourceId: 'it-omop-optedout'})
  ON CREATE SET out.name = 'Testperson Opted Out', out.gender = 'male',
                out.birthDate = date('1965-04-12')
MERGE (outc:Condition:OptedOut {resourceId: 'it-omop-optedout-cond'})
  ON CREATE SET outc.code = '195967001', outc.display = 'Asthma',
                outc.onsetDate = '2022-02-02'
MERGE (out)-[:HAS_CONDITION]->(outc)

MERGE (gen:Patient {id: 'it-omop-gen'})
  ON CREATE SET gen.name = 'Testperson Generator', gen.gender = 'female',
                gen.birthDate = '1990-07-22'
MERGE (gop:OMOPPerson {personId: -990001})
  ON CREATE SET gop.name = 'OMOP Person -990001', gop.yearOfBirth = 1990
MERGE (gen)-[:MAPPED_TO]->(gop)
MERGE (genc:Encounter {id: 'it-omop-gen-enc'})
  ON CREATE SET genc.class = 'ambulatory', genc.date = '2025-01-10'
MERGE (gen)-[:HAS_ENCOUNTER]->(genc)
MERGE (gvo:OMOPVisitOccurrence {visitId: 'it-omop-gen-enc'})
  ON CREATE SET gvo.name = 'Visit it-omop-gen-enc', gvo.visitConceptId = 9202
MERGE (gop)-[:HAS_VISIT_OCCURRENCE]->(gvo)
MERGE (gcond:Condition {id: 'it-omop-gen-cond'})
  ON CREATE SET gcond.code = '38341003', gcond.display = 'Hypertension',
                gcond.onsetDate = '2024-11-01'
MERGE (gen)-[:HAS_CONDITION]->(gcond)
MERGE (gco:OMOPConditionOccurrence {conditionId: 'it-omop-gen-cond'})
  ON CREATE SET gco.name = 'OMOP Hypertension', gco.conditionConceptId = 38341003
MERGE (gop)-[:HAS_CONDITION_OCCURRENCE]->(gco)

MERGE (old:Patient {id: 'it-omop-legacy'})
  ON CREATE SET old.name = 'Testperson Legacy', old.gender = 'female',
                old.birthDate = '1975-03-03'
MERGE (oldop:OMOPPerson {id: 'omop-person-it-omop-legacy'})
  ON CREATE SET oldop.name = 'OMOP person legacy', oldop.yearOfBirth = 1975
MERGE (old)-[:MAPPED_TO]->(oldop)
MERGE (olde:Encounter {id: 'it-omop-legacy-enc'})
  ON CREATE SET olde.class = 'AMB', olde.date = '2023-08-08'
MERGE (old)-[:HAS_ENCOUNTER]->(olde)
MERGE (oldv:OMOPVisitOccurrence {id: 'omop-visit-it-omop-legacy-enc'})
  ON CREATE SET oldv.name = 'Visit 2023-08-08', oldv.visitStartDate = '2023-08-08',
                oldv.personId = 'omop-person-it-omop-legacy'
MERGE (olde)-[:MAPPED_TO]->(oldv)
MERGE (oldop)-[:HAS_VISIT]->(oldv)
MERGE (oldc:Condition {id: 'it-omop-legacy-cond'})
  ON CREATE SET oldc.code = '73211009', oldc.display = 'Diabetes mellitus',
                oldc.onsetDate = '2023-08-08'
MERGE (old)-[:HAS_CONDITION]->(oldc)
MERGE (oldco:OMOPConditionOccurrence {id: 'omop-cond-it-omop-legacy-cond'})
  ON CREATE SET oldco.name = 'Diabetes mellitus', oldco.conditionStartDate = '2023-08-08',
                oldco.personId = 'omop-person-it-omop-legacy'
MERGE (oldc)-[:MAPPED_TO]->(oldco)
MERGE (oldop)-[:HAS_CONDITION_OCCURRENCE]->(oldco)

MERGE (nob:Patient {id: 'it-omop-nobirth'})
  ON CREATE SET nob.name = 'Testperson No Birth Date', nob.gender = 'female'
MERGE (nobm:MedicationRequest {id: 'it-omop-nobirth-med'})
  ON CREATE SET nobm.code = '197361', nobm.display = 'Amlodipine 5mg', nobm.date = '2024-02-04'
MERGE (nob)-[:HAS_MEDICATION]->(nobm)
FOREACH (c IN ['AMB', 'IMP', 'EMER', 'OBSENC', 'VR', 'HH', 'inpatient', 'it-omop-other'] |
  MERGE (ve:Encounter {id: 'it-omop-class-' + c})
    ON CREATE SET ve.class = c, ve.date = '2024-02-04'
  MERGE (nob)-[:HAS_ENCOUNTER]->(ve))

MERGE (inv:Patient {id: 'it-omop-invented'})
  ON CREATE SET inv.name = 'Testperson Invented', inv.gender = 'male'
MERGE (invop:OMOPPerson {personId: -990301})
  ON CREATE SET invop.name = 'OMOP person -990301', invop.yearOfBirth = 1900
MERGE (inv)-[:MAPPED_TO]->(invop)
MERGE (invm:MedicationRequest {id: 'it-omop-invented-med'})
  ON CREATE SET invm.code = '197361', invm.display = 'Amlodipine 5mg', invm.date = '2024-02-04'
MERGE (inv)-[:HAS_MEDICATION]->(invm)
MERGE (invd:OMOPDrugExposure {drugExposureId: -990302})
  ON CREATE SET invd.name = 'Amlodipine 5mg', invd.daysSupply = 30
MERGE (invm)-[:MAPPED_TO]->(invd)
MERGE (invop)-[:HAS_DRUG_EXPOSURE]->(invd)
MERGE (inve:Encounter {id: 'it-omop-invented-enc'})
  ON CREATE SET inve.class = 'HH', inve.date = '2024-02-04'
MERGE (inv)-[:HAS_ENCOUNTER]->(inve)
MERGE (invv:OMOPVisitOccurrence {visitOccurrenceId: -990303})
  ON CREATE SET invv.name = 'Visit 2024-02-04', invv.visitConceptId = 9202
MERGE (inve)-[:MAPPED_TO]->(invv)
MERGE (invop)-[:HAS_VISIT_OCCURRENCE]->(invv)

MERGE (cen:Patient {id: 'it-omop-born-1900'})
  ON CREATE SET cen.name = 'Testperson Born 1900', cen.gender = 'female',
                cen.birthDate = '1900-06-01'
MERGE (cenc:Condition {id: 'it-omop-born-1900-cond'})
  ON CREATE SET cenc.code = '38341003', cenc.display = 'Hypertension', cenc.onsetDate = '1960-01-01'
MERGE (cen)-[:HAS_CONDITION]->(cenc)

// ADR-124: an app account an older run mapped, with a row whose Observation
// the app has since replaced, and a demo patient a phone is connected to.
MERGE (acc:Patient {id: 'it-omop-account'})
  ON CREATE SET acc.sandbox = true, acc.appAccount = 'kb-it-omop'
MERGE (accobs:Observation {id: 'it-omop-account-obs'})
  ON CREATE SET accobs.code = '2339-0', accobs.category = 'laboratory', accobs.status = 'final',
                accobs.valueQuantity = 5.1, accobs.contributedBy = 'klarbefund-app'
MERGE (acc)-[:HAS_OBSERVATION]->(accobs)
MERGE (acccond:Condition {id: 'it-omop-account-cond'})
  ON CREATE SET acccond.code = '38341003'
MERGE (acc)-[:HAS_CONDITION]->(acccond)
MERGE (accop:OMOPPerson {personId: -990401})
MERGE (acc)-[:MAPPED_TO]->(accop)
MERGE (accrow:OMOPMeasurement {measurementId: -990402})
MERGE (accobs)-[:MAPPED_TO]->(accrow)
MERGE (accop)-[:HAS_MEASUREMENT]->(accrow)
MERGE (accgone:OMOPMeasurement {measurementId: -990403})
MERGE (accop)-[:HAS_MEASUREMENT]->(accgone)
MERGE (phone:Patient {id: 'it-omop-connected'})
  ON CREATE SET phone.gender = 'female', phone.birthDate = '1970-07-07'
MERGE (conn:AppConnection {deviceId: 'it-omop-device'})
MERGE (phone)-[:HAS_APP_CONNECTION]->(conn)
MERGE (phcond:Condition {id: 'it-omop-connected-cond'})
  ON CREATE SET phcond.code = '38341003', phcond.onsetDate = '2020-01-01'
MERGE (phone)-[:HAS_CONDITION]->(phcond)
MERGE (phobs:Observation {id: 'it-omop-connected-obs'})
  ON CREATE SET phobs.code = '2339-0', phobs.category = 'laboratory',
                phobs.valueQuantity = 5.2, phobs.contributedBy = 'klarbefund-app'
MERGE (phone)-[:HAS_OBSERVATION]->(phobs)
`;

/**
 * ADR-122: one record per status, `kept` when it describes a realised event.
 * `rel` is the relationship from the patient.
 */
const STATUS_CASES = (
  [
    [
      "Condition",
      "HAS_CONDITION",
      "verificationStatus",
      ["confirmed"],
      [
        "refuted",
        "entered-in-error",
        "unconfirmed",
        "provisional",
        "differential",
      ],
    ],
    [
      "Observation",
      "HAS_OBSERVATION",
      "status",
      ["final", "amended", "corrected"],
      ["registered", "preliminary", "cancelled", "entered-in-error", "unknown"],
    ],
    [
      "Procedure",
      "HAS_PROCEDURE",
      "status",
      ["completed"],
      [
        "preparation",
        "in-progress",
        "not-done",
        "on-hold",
        "stopped",
        "entered-in-error",
        "unknown",
      ],
    ],
    [
      "Encounter",
      "HAS_ENCOUNTER",
      "status",
      ["finished", "in-progress", "arrived", "triaged"],
      ["planned", "cancelled", "entered-in-error", "unknown"],
    ],
    [
      "MedicationRequest",
      "HAS_MEDICATION",
      "status",
      ["active", "completed", "stopped"],
      ["draft", "on-hold", "cancelled", "entered-in-error", "unknown"],
    ],
    [
      "MedicationRequest",
      "HAS_MEDICATION",
      "intent",
      ["order", "instance-order"],
      ["proposal", "plan", "option"],
    ],
  ] as [string, string, string, string[], string[]][]
).flatMap(([label, rel, field, kept, left]) =>
  [...kept, ...left].map((value) => ({
    label,
    rel,
    field,
    value,
    kept: kept.includes(value),
    id: `it-omop-status-${label}-${field}-${value}`,
  })),
);

/** Each OMOP label and its CDM key (ADR-098). */
const CDM_KEYS: [string, string][] = [
  ["OMOPPerson", "personId"],
  ["OMOPVisitOccurrence", "visitOccurrenceId"],
  ["OMOPConditionOccurrence", "conditionOccurrenceId"],
  ["OMOPMeasurement", "measurementId"],
  ["OMOPDrugExposure", "drugExposureId"],
  ["OMOPProcedureOccurrence", "procedureOccurrenceId"],
];

describe.skipIf(!BOLT)("neo4j/fhir-to-omop-transform.cypher on Neo4j", () => {
  const driver = neo4j.driver(
    BOLT ?? "bolt://localhost:7687",
    neo4j.auth.basic(
      process.env.NEO4J_USER ?? "neo4j",
      process.env.NEO4J_PASSWORD ?? "healthdataspace",
    ),
    { disableLosslessIntegers: true },
  );
  const session = driver.session();
  let tx: Transaction;
  let first: Changes;
  let second: Changes;

  const runTransform = async (): Promise<Changes> => {
    const sum: Changes = {
      nodesCreated: 0,
      nodesDeleted: 0,
      relationshipsCreated: 0,
      relationshipsDeleted: 0,
    };
    for (const statement of omopTransformStatements()) {
      const updates = (await tx.run(statement)).summary.counters.updates();
      for (const k of Object.keys(sum) as (keyof Changes)[]) {
        sum[k] += updates[k];
      }
    }
    return sum;
  };
  const one = async (q: string, p: Record<string, unknown> = {}) =>
    (await tx.run(q, p)).records[0]?.toObject();

  beforeAll(async () => {
    tx = session.beginTransaction();
    await tx.run(FIXTURES);
    await tx.run("CREATE (:Patient {id: 'it-omop-status', gender: 'female'})");
    for (const c of STATUS_CASES) {
      await tx.run(
        `MATCH (p:Patient {id: 'it-omop-status'})
         CREATE (r:${c.label} {id: $id, code: 'x', category: 'laboratory', ${c.field}: $value})
         CREATE (p)-[:${c.rel}]->(r)`,
        c,
      );
    }
    // A patient whose only record was entered in error, already mapped by a
    // run before ADR-122; and one of another path (ADR-119), which stays.
    await tx.run(
      `CREATE (p:Patient {id: 'it-omop-error'})-[:HAS_CONDITION]->
              (c:Condition {id: 'it-omop-error-cond', verificationStatus: 'refuted'})
       CREATE (p)-[:MAPPED_TO]->(op:OMOPPerson {personId: -990201})
       CREATE (op)-[:HAS_CONDITION_OCCURRENCE]->
              (oc:OMOPConditionOccurrence {conditionOccurrenceId: -990202})
       CREATE (c)-[:MAPPED_TO]->(oc)
       CREATE (c)-[:MAPPED_TO {path: 'eos'}]->
              (:OMOPConditionOccurrence {conditionOccurrenceId: -990203, omopPath: 'eos'})`,
    );
    first = await runTransform();
    second = await runTransform();
  });

  afterAll(async () => {
    await tx.rollback();
    await session.close();
    await driver.close();
  });

  it("maps a seeded patient keyed by resourceId only, never on a null id", async () => {
    const person = await one(
      `MATCH (:Patient {resourceId: 'it-omop-seed'})-[:MAPPED_TO]->(op:OMOPPerson)
       RETURN op.personId AS personId, op.id AS id, op.yearOfBirth AS yearOfBirth,
              op.genderConceptId AS gender, op.name AS name`,
    );
    const personId = cdmId("Patient/it-omop-seed");
    expect(person).toEqual({
      personId,
      id: null,
      yearOfBirth: 1971,
      gender: 8532,
      name: `OMOP person ${personId}`,
    });
  });

  it("keys every OMOP row by its CDM column, an integer (ADR-098)", async () => {
    for (const [label, key] of CDM_KEYS) {
      const rows = await one(
        `MATCH (n:${label})
         RETURN count(CASE WHEN valueType(n.${key}) <> 'INTEGER NOT NULL' THEN 1 END) AS unkeyed,
                count(n.id) AS withId`,
      );
      expect({ label, ...rows }).toEqual({ label, unkeyed: 0, withId: 0 });
    }
    const unlinked = await one(
      `MATCH (op:OMOPPerson)-[:HAS_VISIT_OCCURRENCE|HAS_CONDITION_OCCURRENCE|HAS_MEASUREMENT|HAS_DRUG_EXPOSURE|HAS_PROCEDURE_OCCURRENCE]->(x)
       WHERE x.personId <> op.personId OR x.personId IS NULL
       RETURN count(x) AS n`,
    );
    expect(unlinked).toEqual({ n: 0 });
  });

  it("reads Neo4j DATE, DATETIME and LOCALDATETIME values as YYYY-MM-DD", async () => {
    const dates = await one(
      `MATCH (op:OMOPPerson {personId: $personId})
       MATCH (op)-[:HAS_VISIT_OCCURRENCE]->(v:OMOPVisitOccurrence)
       MATCH (op)-[:HAS_CONDITION_OCCURRENCE]->(c:OMOPConditionOccurrence)
       MATCH (op)-[:HAS_MEASUREMENT]->(m:OMOPMeasurement)
       MATCH (op)-[:HAS_DRUG_EXPOSURE]->(d:OMOPDrugExposure)
       MATCH (op)-[:HAS_PROCEDURE_OCCURRENCE]->(pr:OMOPProcedureOccurrence)
       RETURN v.visitOccurrenceId AS visit, v.personId AS visitPerson,
              v.visitStartDate AS visitStart,
              c.conditionStartDate AS conditionStart,
              m.measurementDate AS measured, m.valueAsNumber AS value, m.unit AS unit,
              d.drugExposureStart AS drugStart, d.drugSourceValue AS drug,
              pr.procedureDate AS procedureDate`,
      { personId: cdmId("Patient/it-omop-seed") },
    );
    expect(dates).toEqual({
      visit: cdmId("Encounter/it-omop-seed-enc"),
      visitPerson: cdmId("Patient/it-omop-seed"),
      visitStart: "2024-03-04",
      conditionStart: "2023-06-15",
      measured: "2024-09-12",
      value: 6.4,
      unit: "%",
      drugStart: "2024-03-04",
      drug: "860975",
      procedureDate: "2024-04-05",
    });
  });

  it("maps the loader's shape, keyed by id with string dates", async () => {
    const loader = await one(
      `MATCH (:Patient {id: 'it-omop-loader'})-[:MAPPED_TO]->(op:OMOPPerson)
       MATCH (op)-[:HAS_MEASUREMENT]->(m:OMOPMeasurement)
       MATCH (op)-[:HAS_DRUG_EXPOSURE]->(d:OMOPDrugExposure)
       RETURN op.personId AS personId, op.yearOfBirth AS yearOfBirth,
              m.measurementId AS measurement, m.measurementDate AS measured,
              m.valueAsNumber AS value, d.drugExposureId AS drug,
              d.drugExposureStart AS drugStart`,
    );
    expect(loader).toEqual({
      personId: cdmId("Patient/it-omop-loader"),
      yearOfBirth: 1980,
      measurement: cdmId("Observation/it-omop-loader-obs"),
      measured: "2024-02-03",
      value: 5.5,
      drug: cdmId("MedicationRequest/it-omop-loader-med"),
      drugStart: "2024-02-04",
    });
  });

  it("measures a blood pressure panel once per component (#1218)", async () => {
    const rows = (
      await tx.run(
        `MATCH (:Patient {id: 'it-omop-bp'})-[:MAPPED_TO]->(op:OMOPPerson)
         MATCH (op)-[:HAS_MEASUREMENT]->(m:OMOPMeasurement)
         RETURN m.measurementId AS id, m.measurementSourceValue AS code,
                m.valueAsNumber AS value, m.unit AS unit,
                m.measurementDate AS measured
         ORDER BY code`,
      )
    ).records.map((r) => r.toObject());
    expect(rows).toEqual([
      {
        id: cdmId("Observation/it-omop-bp-panel/component/8462-4"),
        code: "8462-4",
        value: 82,
        unit: "mm[Hg]",
        measured: "2024-05-06",
      },
      {
        id: cdmId("Observation/it-omop-bp-panel/component/8480-6"),
        code: "8480-6",
        value: 131,
        unit: "mm[Hg]",
        measured: "2024-05-06",
      },
    ]);
  });

  it("keeps a coded result's code and writes no 0.0 for a result without a number (#1432)", async () => {
    const rows = (
      await tx.run(
        `MATCH (o:Observation)-[:MAPPED_TO]->(m:OMOPMeasurement)
         WHERE o.id STARTS WITH 'it-omop-coded-'
         RETURN o.id AS obs, m.valueAsNumber AS number,
                m.valueAsConceptId AS concept, m.valueSourceValue AS source
         ORDER BY obs`,
      )
    ).records.map((r) => r.toObject());
    expect(rows).toEqual([
      {
        obs: "it-omop-coded-colour",
        number: null,
        concept: 0,
        source: "371254008",
      },
      { obs: "it-omop-coded-none", number: null, concept: null, source: null },
      // Written as 0.0 before the code was kept, corrected without a new row.
      {
        obs: "it-omop-coded-written-before",
        number: null,
        concept: 0,
        source: "7766007",
      },
    ]);
  });

  it("adopts the rows the graph seed already wrote rather than writing them twice", async () => {
    const adopted = await one(
      `MATCH (:Encounter {id: 'it-omop-gen-enc'})-[:MAPPED_TO]->(v:OMOPVisitOccurrence)
       MATCH (:Condition {id: 'it-omop-gen-cond'})-[:MAPPED_TO]->(c:OMOPConditionOccurrence)
       RETURN collect(DISTINCT v.visitOccurrenceId) AS visits,
              collect(DISTINCT c.conditionOccurrenceId) AS conditions,
              collect(DISTINCT v.name) AS names,
              collect(DISTINCT [v.visitId, c.conditionId]) AS oldKeys,
              collect(DISTINCT [v.personId, c.personId]) AS persons`,
    );
    expect(adopted).toEqual({
      visits: [cdmId("Encounter/it-omop-gen-enc")],
      conditions: [cdmId("Condition/it-omop-gen-cond")],
      names: ["Visit it-omop-gen-enc"],
      oldKeys: [[null, null]],
      persons: [[-990001, -990001]],
    });
    const person = await one(
      `MATCH (:Patient {id: 'it-omop-gen'})-[:MAPPED_TO]->(op:OMOPPerson)
       RETURN collect(op.personId) AS persons`,
    );
    expect(person).toEqual({ persons: [-990001] });
  });

  it("brings a row this transform wrote before ADR-098 to the CDM keys", async () => {
    const legacy = await one(
      `MATCH (:Patient {id: 'it-omop-legacy'})-[:MAPPED_TO]->(op:OMOPPerson)
       OPTIONAL MATCH (op)-[:HAS_VISIT]->(oldEdge)
       MATCH (op)-[:HAS_VISIT_OCCURRENCE]->(v:OMOPVisitOccurrence)
       MATCH (op)-[:HAS_CONDITION_OCCURRENCE]->(c:OMOPConditionOccurrence)
       RETURN op.personId AS personId, op.id AS id, op.name AS name,
              count(oldEdge) AS hasVisitEdges,
              collect(DISTINCT v.visitOccurrenceId) AS visits,
              collect(DISTINCT c.conditionOccurrenceId) AS conditions,
              collect(DISTINCT [v.personId, c.personId]) AS persons,
              collect(DISTINCT [v.id, c.id]) AS oldIds`,
    );
    const personId = cdmId("Patient/it-omop-legacy");
    expect(legacy).toEqual({
      personId,
      id: null,
      name: `OMOP person ${personId}`,
      hasVisitEdges: 0,
      visits: [cdmId("Encounter/it-omop-legacy-enc")],
      conditions: [cdmId("Condition/it-omop-legacy-cond")],
      persons: [[personId, personId]],
      oldIds: [[null, null]],
    });
  });

  it("keeps an opted-out person's OMOP rows out of secondary use (Art. 71, ADR-062)", async () => {
    const rows = await one(
      `MATCH (:Patient {resourceId: 'it-omop-optedout'})-[:MAPPED_TO]->(op:OMOPPerson)
       MATCH (op)-[:HAS_CONDITION_OCCURRENCE]->(c:OMOPConditionOccurrence)
       RETURN op:OptedOut AS person, c:OptedOut AS condition`,
    );
    expect(rows).toEqual({ person: true, condition: true });
  });

  it("maps only records of realised events, and says why it left one out (ADR-122)", async () => {
    const rows = (
      await tx.run(
        `MATCH (r) WHERE r.id STARTS WITH 'it-omop-status-'
         RETURN r.id AS id, EXISTS { (r)-[:MAPPED_TO]->() } AS mapped,
                r.omopExcluded AS reason, r:NotRealised AS marked`,
      )
    ).records.map((r) => r.toObject());
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const c of STATUS_CASES) {
      expect(byId.get(c.id)).toEqual({
        id: c.id,
        mapped: c.kept,
        reason: c.kept ? null : `${c.field}: ${c.value}`,
        marked: !c.kept,
      });
    }
  });

  it("removes the row an earlier run wrote for a refuted diagnosis, and no other path's", async () => {
    const left = await one(
      `MATCH (c:Condition {id: 'it-omop-error-cond'})
       RETURN [(c)-[:MAPPED_TO]->(x) | x.conditionOccurrenceId] AS rows,
              COUNT { (:OMOPPerson {personId: -990201}) } AS persons`,
    );
    expect(left).toEqual({ rows: [-990203], persons: 0 });
  });

  it("maps a record again once its status is corrected", async () => {
    await tx.run(
      `MATCH (c:Condition {id: 'it-omop-error-cond'}) SET c.verificationStatus = 'confirmed'`,
    );
    await runTransform();
    const row = await one(
      `MATCH (c:Condition {id: 'it-omop-error-cond'})-[:MAPPED_TO]->(x)
       WHERE x.omopPath IS NULL
       RETURN c.omopExcluded AS reason, c:NotRealised AS marked,
              x.conditionOccurrenceId AS id`,
    );
    expect(row).toEqual({
      reason: null,
      marked: false,
      id: cdmId("Condition/it-omop-error-cond"),
    });
  });

  it("leaves the birth year and the days' supply empty when nothing states them (ADR-123)", async () => {
    for (const id of ["it-omop-nobirth", "it-omop-invented"]) {
      const row = await one(
        `MATCH (:Patient {id: $id})-[:MAPPED_TO]->(op:OMOPPerson)-[:HAS_DRUG_EXPOSURE]->(od)
         RETURN op.yearOfBirth AS yearOfBirth, od.daysSupply AS daysSupply`,
        { id },
      );
      expect(row).toEqual({ yearOfBirth: null, daysSupply: null });
    }
    const born = await one(
      `MATCH (:Patient {id: 'it-omop-born-1900'})-[:MAPPED_TO]->(op) RETURN op.yearOfBirth AS y`,
    );
    expect(born).toEqual({ y: 1900 });
  });

  it("fills the gender of a person another writer left without one", async () => {
    const rows = await one(
      `MATCH (:Patient {id: 'it-omop-invented'})-[:MAPPED_TO]->(m)
       MATCH (:Patient {id: 'it-omop-gen'})-[:MAPPED_TO]->(f)
       RETURN m.genderConceptId AS male, f.genderConceptId AS female`,
    );
    expect(rows).toEqual({ male: 8507, female: 8532 });
  });

  it("keeps an app account out of OMOP and leaves its own record as it is (ADR-124)", async () => {
    const account = await one(
      `MATCH (p:Patient {id: 'it-omop-account'})
       RETURN COUNT { (p)-[:MAPPED_TO]->() } AS persons,
              COUNT { MATCH (x) WHERE x.personId = -990401
                        OR x.measurementId IN [-990402, -990403] } AS rows,
              COLLECT { MATCH (p)-->(r) RETURN r.omopExcluded ORDER BY r.id } AS reasons`,
    );
    expect(account).toEqual({
      persons: 0,
      rows: 0,
      reasons: ["app account", "app account"],
    });
  });

  it("maps a connected demo patient's own record, not what the phone sent (ADR-124)", async () => {
    const rows = await one(
      `MATCH (p:Patient {id: 'it-omop-connected'})
       RETURN COUNT { (p)-[:HAS_CONDITION]->()-[:MAPPED_TO]->() } AS conditions,
              COUNT { (p)-[:HAS_OBSERVATION]->()-[:MAPPED_TO]->() } AS observations`,
    );
    expect(rows).toEqual({ conditions: 1, observations: 0 });
  });

  it("gives a person the birth year once the record has one", async () => {
    await tx.run(
      `MATCH (p:Patient {id: 'it-omop-nobirth'}) SET p.birthDate = '1988-08-08'`,
    );
    await runTransform();
    const row = await one(
      `MATCH (:Patient {id: 'it-omop-nobirth'})-[:MAPPED_TO]->(op) RETURN op.yearOfBirth AS y`,
    );
    expect(row).toEqual({ y: 1988 });
  });

  it("types a visit by the IG's table, and by 0 when the class is unknown (ADR-123)", async () => {
    const rows = (
      await tx.run(
        `MATCH (:Patient {id: 'it-omop-nobirth'})-[:HAS_ENCOUNTER]->()-[:MAPPED_TO]->(v)
         RETURN v.visitSourceValue AS class, v.visitConceptId AS concept`,
      )
    ).records.map((r) => [r.get("class"), Number(r.get("concept"))]);
    expect(Object.fromEntries(rows)).toEqual({
      AMB: 9202,
      IMP: 9201,
      EMER: 9203,
      OBSENC: 262,
      VR: 722455,
      HH: 581476,
      inpatient: 9201,
      "it-omop-other": 0,
    });
    const before = await one(
      `MATCH (:Encounter {id: 'it-omop-invented-enc'})-[:MAPPED_TO]->(v)
       RETURN v.visitConceptId AS concept, v.visitSourceValue AS class`,
    );
    expect(before).toEqual({ concept: 581476, class: "HH" });
  });

  it("is idempotent: a second run creates and deletes nothing", () => {
    // Eleven for the fixtures, more on a seeded graph never transformed.
    expect(first.nodesCreated).toBeGreaterThanOrEqual(11);
    expect(first.relationshipsDeleted).toBeGreaterThanOrEqual(1);
    expect(second).toEqual({
      nodesCreated: 0,
      nodesDeleted: 0,
      relationshipsCreated: 0,
      relationshipsDeleted: 0,
    });
  });
});
