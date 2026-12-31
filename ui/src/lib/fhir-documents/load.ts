/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { runQuery } from "@/lib/neo4j";
import type { DocumentPatient, Run } from "./shared";
import {
  groupLabReports,
  type LabObservationRow,
  type LabReportInput,
} from "./lab-report";
import { INPATIENT_CLASSES, type HospitalStay } from "./discharge-report";
import type {
  AllergyRow,
  ConditionRow,
  ImmunizationRow,
  MedicationRow,
  PatientSummaryInput,
  ProcedureRow,
} from "./patient-summary";

/**
 * The graph reads behind the three documents (#1171, #1386). Primary use only: a
 * person's own record, read for that person or for the holder treating them.
 * Nothing here runs in a secondary-use session; research reads go through
 * the proxy, which drops Art. 71 opt-outs (ADR-062).
 *
 * The seeds disagree on property names (`id` or `resourceId`, `status` or
 * `clinicalStatus`, `date` or `effectiveDate`); each query coalesces them, as
 * `loadObservationBundle` does.
 */

const PATIENT_MATCH = `MATCH (p:Patient)
       WHERE coalesce(p.id, p.resourceId, elementId(p)) = $patientId`;

/** An Observation `o` that is a laboratory result with a number. */
const IS_LAB_RESULT = `o.code IS NOT NULL
       AND (
         (o.valueQuantity IS NOT NULL AND coalesce(o.category, 'laboratory') = 'laboratory')
         OR (o.valueQuantity IS NULL AND o.value IS NOT NULL AND o.category = 'laboratory')
       )`;

export async function loadDocumentPatient(
  patientId: string,
  run: Run = runQuery,
): Promise<DocumentPatient | null> {
  const rows = await run<DocumentPatient>(
    `${PATIENT_MATCH}
     RETURN coalesce(p.id, p.resourceId, elementId(p)) AS id,
            p.name AS name,
            p.gender AS gender,
            toString(p.birthDate) AS birthDate
     LIMIT 1`,
    { patientId },
  );
  return rows[0] ?? null;
}

/** Every laboratory report of the record, newest first. */
export async function loadLabReports(
  patientId: string,
  run: Run = runQuery,
): Promise<LabReportInput[]> {
  const rows = await run<LabObservationRow>(
    `${PATIENT_MATCH}
     MATCH (p)-[:HAS_OBSERVATION]->(o:Observation)
     WHERE ${IS_LAB_RESULT}
     OPTIONAL MATCH (d:DiagnosticReport)-[:HAS_RESULT]->(o)
       WHERE d.category IN ['LAB', 'laboratory']
     WITH o, head(collect(d)) AS d
     RETURN coalesce(o.resourceId, o.id, elementId(o)) AS id,
            o.code AS code,
            coalesce(o.display, o.name, o.code) AS display,
            toFloat(coalesce(o.valueQuantity, o.value)) AS value,
            coalesce(o.unit, o.valueUnit, '1') AS unit,
            toFloat(o.referenceLow) AS low,
            toFloat(o.referenceHigh) AS high,
            o.referenceText AS rangeText,
            coalesce(o.dateTime, toString(o.effectiveDate), o.date, '') AS effective,
            o.status AS status,
            o.performer AS performer,
            o.sourceKind AS sourceKind,
            o.sourceLine AS sourceLine,
            o.sourceRegion AS sourceRegion,
            o.sourceReport AS sourceReport,
            coalesce(d.resourceId, d.id) AS reportNodeId,
            coalesce(d.name, d.display) AS reportTitle,
            d.issued AS reportIssued,
            d.conclusion AS reportConclusion
     ORDER BY effective, code
     LIMIT 2000`,
    { patientId },
  );
  return groupLabReports(
    rows.filter((r) => r.effective && Number.isFinite(r.value)),
    patientId,
  );
}

/**
 * The record's finished inpatient stays with a day of discharge, newest
 * first, each with the diagnoses, procedures, laboratory results and discharge
 * prescriptions linked to it, and the patient's allergies. A stay whose end the graph does not know yields no discharge report.
 */
export async function loadHospitalStays(
  patientId: string,
  run: Run = runQuery,
): Promise<HospitalStay[]> {
  const rows = await run<Omit<HospitalStay, "allergies">>(
    `${PATIENT_MATCH}
     MATCH (p)-[:HAS_ENCOUNTER]->(e:Encounter)
     WHERE toUpper(e.class) IN $classes AND e.status = 'finished'
       AND coalesce(e.endDate, '') <> ''
     OPTIONAL MATCH (e)-[:SERVICE_PROVIDER]->(o:CareOrganization)
     WITH p, e, head(collect(o.name)) AS hospital
     RETURN coalesce(e.resourceId, e.id, elementId(e)) AS id,
            e.class AS class,
            coalesce(e.type, e.display) AS type,
            toString(e.date) AS start,
            toString(e.endDate) AS end,
            e.reasonCode AS reasonCode,
            e.reasonSystem AS reasonSystem,
            e.reasonDisplay AS reason,
            e.admitSource AS admitSource,
            e.admitSourceSystem AS admitSourceSystem,
            e.admitSourceDisplay AS admitSourceDisplay,
            e.dischargeDisposition AS dischargeDisposition,
            e.dischargeDispositionSystem AS dischargeDispositionSystem,
            e.dischargeDispositionDisplay AS dischargeDispositionDisplay,
            coalesce(hospital, e.serviceProvider) AS hospital,
            [(p)-[:HAS_CONDITION]->(c:Condition)-[:RECORDED_DURING]->(e) | {
              id: coalesce(c.resourceId, c.id, elementId(c)),
              code: c.code,
              system: coalesce(c.codeSystem, c.system),
              display: coalesce(c.display, c.name, c.code, 'Condition'),
              clinicalStatus: coalesce(c.clinicalStatus, c.status),
              onset: toString(c.onsetDate)
            }] AS conditions,
            [(p)-[:HAS_PROCEDURE]->(x:Procedure)-[:PERFORMED_DURING]->(e) | {
              id: coalesce(x.resourceId, x.id, elementId(x)),
              code: x.code,
              system: coalesce(x.codeSystem, x.system),
              display: coalesce(x.display, x.name, x.code, 'Procedure'),
              status: x.status,
              performed: toString(coalesce(x.performedStart, x.performedDate, x.date))
            }] AS procedures,
            [(p)-[:HAS_OBSERVATION]->(o:Observation)-[:PART_OF]->(e) WHERE ${IS_LAB_RESULT} | {
              id: coalesce(o.resourceId, o.id, elementId(o)),
              code: o.code,
              display: coalesce(o.display, o.name, o.code),
              value: toFloat(coalesce(o.valueQuantity, o.value)),
              unit: coalesce(o.unit, o.valueUnit, '1'),
              low: toFloat(o.referenceLow),
              high: toFloat(o.referenceHigh),
              rangeText: o.referenceText,
              effective: coalesce(o.dateTime, toString(o.effectiveDate), o.date, ''),
              status: o.status,
              performer: o.performer,
              sourceKind: o.sourceKind,
              sourceLine: o.sourceLine,
              sourceRegion: o.sourceRegion
            }] AS results,
            [(p)-[:HAS_MEDICATION_REQUEST|HAS_MEDICATION]->(m:MedicationRequest)-[:PRESCRIBED_DURING]->(e)
              WHERE m.category = 'discharge' | {
              id: coalesce(m.resourceId, m.id, elementId(m)),
              kind: 'request',
              code: coalesce(m.medicationCode, m.code),
              system: coalesce(m.codeSystem, m.system),
              display: coalesce(m.display, m.name, 'Medication'),
              status: m.status,
              date: toString(m.date),
              dosage: null,
              reason: null
            }] AS medications
     ORDER BY end DESC, id
     LIMIT 200`,
    { patientId, classes: INPATIENT_CLASSES },
  );
  const allergies = rows.length ? await loadAllergies(patientId, run) : [];
  const byId = (a: { id: string }, b: { id: string }) =>
    a.id.localeCompare(b.id);
  return rows.map((stay) => ({
    ...stay,
    type: stay.type || null,
    conditions: [...stay.conditions].sort(byId),
    procedures: [...stay.procedures].sort(byId),
    results: stay.results
      .filter((r) => r.effective && Number.isFinite(r.value))
      .sort((a, b) => a.effective.localeCompare(b.effective) || byId(a, b)),
    // A row a combination path matches twice (both HAS_ relationships) counts once.
    medications: [
      ...new Map(stay.medications.map((m) => [m.id, m])).values(),
    ].sort(byId),
    allergies,
  }));
}

/** The patient's allergies, for the summary and the discharge report. */
function loadAllergies(patientId: string, run: Run): Promise<AllergyRow[]> {
  return run<AllergyRow>(
    `${PATIENT_MATCH}
         MATCH (p)-[:HAS_ALLERGY_INTOLERANCE]->(a:AllergyIntolerance)
         RETURN coalesce(a.resourceId, a.id, elementId(a)) AS id,
                a.code AS code,
                coalesce(a.codeSystem, a.system) AS system,
                coalesce(a.display, a.name, a.code, 'Allergy') AS display,
                a.clinicalStatus AS clinicalStatus,
                a.verificationStatus AS verificationStatus,
                a.type AS type,
                a.category AS category,
                a.criticality AS criticality,
                toString(a.onsetDate) AS onset
         ORDER BY onset, id
         LIMIT 500`,
    { patientId },
  );
}

export async function loadPatientSummaryInput(
  patientId: string,
  run: Run = runQuery,
): Promise<PatientSummaryInput> {
  const [
    conditions,
    requests,
    statements,
    immunizations,
    procedures,
    allergies,
  ] = await Promise.all([
    run<ConditionRow>(
      `${PATIENT_MATCH}
         MATCH (p)-[:HAS_CONDITION]->(c:Condition)
         RETURN coalesce(c.resourceId, c.id, elementId(c)) AS id,
                c.code AS code,
                coalesce(c.codeSystem, c.system) AS system,
                coalesce(c.display, c.name, c.code, 'Condition') AS display,
                coalesce(c.clinicalStatus, c.status) AS clinicalStatus,
                toString(c.onsetDate) AS onset
         ORDER BY onset, id
         LIMIT 500`,
      { patientId },
    ),
    run<Omit<MedicationRow, "kind" | "dosage" | "reason">>(
      `${PATIENT_MATCH}
         MATCH (p)-[:HAS_MEDICATION_REQUEST|HAS_MEDICATION]->(m:MedicationRequest)
         WITH DISTINCT m
         RETURN coalesce(m.resourceId, m.id, elementId(m)) AS id,
                coalesce(m.medicationCode, m.code) AS code,
                coalesce(m.codeSystem, m.system) AS system,
                coalesce(m.display, m.name, 'Medication') AS display,
                m.status AS status,
                toString(m.date) AS date
         ORDER BY date, id
         LIMIT 500`,
      { patientId },
    ),
    run<Omit<MedicationRow, "kind">>(
      `${PATIENT_MATCH}
         MATCH (p)-[:HAS_MEDICATION_STATEMENT]->(m:MedicationStatement)
         RETURN coalesce(m.resourceId, m.id, elementId(m)) AS id,
                m.medicationCode AS code,
                m.codeSystem AS system,
                coalesce(m.display, m.name, 'Medication') AS display,
                m.status AS status,
                toString(m.effectiveStart) AS date,
                m.dosageText AS dosage,
                m.reason AS reason
         ORDER BY date, id
         LIMIT 500`,
      { patientId },
    ),
    run<ImmunizationRow>(
      `${PATIENT_MATCH}
         MATCH (p)-[:HAS_IMMUNIZATION]->(i:Immunization)
         WHERE i.vaccineCode IS NOT NULL
         RETURN coalesce(i.resourceId, i.id, elementId(i)) AS id,
                i.vaccineCode AS code,
                i.codeSystem AS system,
                coalesce(i.display, i.name, 'Vaccination') AS display,
                i.status AS status,
                toString(i.occurrenceDate) AS occurrence,
                i.lotNumber AS lot,
                i.performer AS performer
         ORDER BY occurrence, id
         LIMIT 500`,
      { patientId },
    ),
    run<ProcedureRow>(
      `${PATIENT_MATCH}
         MATCH (p)-[:HAS_PROCEDURE]->(x:Procedure)
         RETURN coalesce(x.resourceId, x.id, elementId(x)) AS id,
                x.code AS code,
                coalesce(x.codeSystem, x.system) AS system,
                coalesce(x.display, x.name, x.code, 'Procedure') AS display,
                x.status AS status,
                toString(coalesce(x.performedStart, x.performedDate, x.date)) AS performed
         ORDER BY performed, id
         LIMIT 500`,
      { patientId },
    ),
    loadAllergies(patientId, run),
  ]);
  return {
    conditions,
    allergies,
    medications: [
      ...statements.map((m) => ({ ...m, kind: "statement" as const })),
      ...requests.map((m) => ({
        ...m,
        kind: "request" as const,
        dosage: null,
        reason: null,
      })),
    ],
    immunizations: immunizations.filter((i) => i.occurrence),
    procedures,
  };
}
