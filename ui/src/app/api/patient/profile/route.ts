/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { NextResponse } from "next/server";
import { runQuery } from "@/lib/neo4j";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import {
  isPatientOnly,
  ownRecordId,
  refuseForeignRecord,
} from "@/lib/patient/own-record";
import { HEALTH_INTERESTS } from "@/lib/patient/interests";
import { ownRecordView } from "@/lib/patient-identity";
import { recordOrImportSource } from "@/lib/record-source";

export const dynamic = "force-dynamic";

/**
 * GET /api/patient/profile?patientId=<id>
 *
 * GDPR Art. 15 / EHDS Art. 3 — Patient right to access own health data.
 * Returns patient demographics, conditions, medications, and computed
 * risk scores derived from FHIR clinical events.
 * Requires PATIENT or EDC_ADMIN role (BSI C5 IAM-01 / GDPR Art. 25).
 */
export async function GET(req: Request) {
  const auth = await requireAuth(["PATIENT", "EDC_ADMIN"]);
  if (isAuthError(auth)) return auth;
  const { searchParams } = new URL(req.url);
  const patientId = searchParams.get("patientId");
  // A patient lists and opens their own record, nobody else's (#475).
  const patientOnly = isPatientOnly(auth.session.roles);
  const own = patientOnly ? await ownRecordId() : null;

  if (!patientId) {
    // List mode: every patient for the operator, the one with the most
    // conditions first; a patient's own record only. No limit: the page's
    // selector offers this list only.
    const patients = await runQuery<{
      id: string;
      name: string;
      gender: string;
      birthDate: string;
      conditionCount: number;
    }>(
      `MATCH (p:Patient)
       WITH p WHERE $own IS NULL
                OR coalesce(p.id, p.resourceId, elementId(p)) = $own
       OPTIONAL MATCH (p)-[:HAS_CONDITION]->(c:Condition)
       RETURN coalesce(p.id, p.resourceId, elementId(p)) AS id,
              // A Klarbefund record by its account (kb-...), as its owner
              // signs in; otherwise every one is "Klarbefund sandbox".
              coalesce(p.appAccount, p.name, 'Anonymous') AS name,
              coalesce(p.gender, 'unknown') AS gender,
              coalesce(p.birthDate, '') AS birthDate,
              count(c) AS conditionCount
       ORDER BY conditionCount DESC, name, id`,
      { own: patientOnly ? own ?? "__no_record__" : null },
    );
    // A patient sees their own record under its pseudonym, with an age (#475).
    return NextResponse.json({
      patients: patientOnly ? patients.map(ownRecordView) : patients,
    });
  }

  const foreign = await refuseForeignRecord(auth.session.roles, patientId);
  if (foreign) return foreign;

  // Profile mode — full health profile for one patient
  const [
    patientRows,
    conditionRows,
    medicationRows,
    observationRows,
    totalCountRows,
  ] = await Promise.all([
    runQuery<{
      id: string;
      name: string;
      gender: string;
      birthDate: string;
      chosenInterests: string[] | null;
    }>(
      `MATCH (p:Patient)
         WHERE coalesce(p.id, p.resourceId, elementId(p)) = $patientId
         RETURN coalesce(p.id, p.resourceId, elementId(p)) AS id,
                coalesce(p.appAccount, p.name, 'Anonymous') AS name,
                coalesce(p.gender, 'unknown') AS gender,
                coalesce(p.birthDate, '') AS birthDate,
                p.interests AS chosenInterests
         LIMIT 1`,
      { patientId },
    ),
    runQuery<{
      code: string;
      display: string;
      onsetDate: string;
      sourceSystem: string | null;
      compositionUid: string | null;
      templateId: string | null;
      importCompositionUid: string | null;
      importTemplateId: string | null;
    }>(
      `MATCH (p:Patient)-[:HAS_CONDITION]->(c:Condition)
         WHERE coalesce(p.id, p.resourceId, elementId(p)) = $patientId
         OPTIONAL MATCH (pv:Provenance {activity: 'openehr-import'})-[:TARGET]->(c)
         WITH c, pv ORDER BY pv.recorded DESC
         WITH c, collect(pv)[0] AS pv
         RETURN coalesce(c.code, '') AS code,
                coalesce(c.display, c.code, 'Unknown') AS display,
                coalesce(c.onsetDate, c.date, '') AS onsetDate,
                c.sourceSystem AS sourceSystem,
                c.compositionUid AS compositionUid,
                c.templateId AS templateId,
                pv.compositionUid AS importCompositionUid,
                pv.templateId AS importTemplateId
         ORDER BY c.onsetDate DESC
         LIMIT 20`,
      { patientId },
    ),
    runQuery<{ code: string; display: string }>(
      `MATCH (p:Patient)-[:HAS_MEDICATION_REQUEST]->(m:MedicationRequest)
         WHERE coalesce(p.id, p.resourceId, elementId(p)) = $patientId
         // The FHIR loader writes code and display, the demo seeds
         // medicationCode and display. A prescription that only refers to its
         // Medication was loaded with both empty.
         RETURN coalesce(m.medicationCode, m.code, '') AS code,
                coalesce([x IN [m.display, m.medicationCode, m.code]
                          WHERE x <> ''][0], 'Unknown') AS display
         LIMIT 10`,
      { patientId },
    ),
    runQuery<{ code: string; display: string; value: string; unit: string }>(
      `MATCH (p:Patient)-[:HAS_OBSERVATION]->(o:Observation)
         WHERE coalesce(p.id, p.resourceId, elementId(p)) = $patientId
           AND o.category = 'laboratory'
         RETURN coalesce(o.code, '') AS code,
                coalesce(o.display, o.code, 'Unknown') AS display,
                coalesce(toString(o.valueQuantity), '') AS value,
                coalesce(o.unit, '') AS unit
         LIMIT 10`,
      { patientId },
    ),
    runQuery<{ total: number }>(
      `MATCH (p:Patient)-[:HAS_CONDITION]->(c:Condition)
         WHERE coalesce(p.id, p.resourceId, elementId(p)) = $patientId
         RETURN count(c) AS total`,
      { patientId },
    ),
  ]);

  if (patientRows.length === 0) {
    return NextResponse.json({ error: "Patient not found" }, { status: 404 });
  }

  const { chosenInterests, ...patientRow } = patientRows[0];
  // A patient sees their own record under its pseudonym, with an age (#475).
  const patient = patientOnly ? ownRecordView(patientRow) : patientRow;

  // Compute risk scores: ICD codes + SNOMED codes + social determinants of health
  const conditionCodes = conditionRows.map((c) => c.code.toLowerCase());
  const conditionDisplays = conditionRows.map((c) => c.display.toLowerCase());
  const totalConditionCount = totalCountRows[0]?.total ?? conditionRows.length;

  const has = (codes: string[], terms: string[]) =>
    codes.some((c) => terms.some((t) => c.includes(t))) ||
    conditionDisplays.some((d) => terms.some((t) => d.includes(t)));

  const hasCardioCondition = has(conditionCodes, [
    "i21",
    "i10",
    "410.",
    "414.",
    "z82.49",
    "38341003",
    "53741008",
    "44054006",
  ]);
  const hasDiabetes = has(conditionCodes, [
    "e11",
    "250.",
    "73211009",
    "44054006",
  ]);
  const hasHypertension = has(conditionCodes, [
    "i10",
    "38341003",
    "hypertension",
    "blood pressure",
  ]);
  const hasObesity = has(conditionCodes, [
    "e66",
    "obesity",
    "overweight",
    "bmi",
  ]);
  const hasAtrial = has(conditionCodes, ["i48", "atrial", "fibrillation"]);
  const hasSmoking = has(conditionCodes, [
    "tobacco",
    "smoke",
    "nicotine",
    "f17",
  ]);
  // Social determinants — clinically validated cardiovascular risk amplifiers
  const hasStress = has(conditionCodes, [
    "73595000",
    "stress",
    "anxiety",
    "f41",
  ]);
  const hasSocialIsolation = has(conditionCodes, [
    "423315002",
    "social contact",
    "isolation",
    "lonely",
  ]);
  const hasAdverseEvents = has(conditionCodes, [
    "706893006",
    "abuse",
    "violence",
    "trauma",
    "victim",
  ]);
  const hasUnemployment = has(conditionCodes, [
    "73438004",
    "unemployed",
    "employment",
  ]);
  const hasDepression = has(conditionCodes, [
    "f32",
    "f33",
    "depression",
    "depressive",
  ]);

  // SDOH risk contribution (evidence-based: each adds 10-15% CVD risk)
  const sdohScore =
    (hasStress ? 0.15 : 0) +
    (hasSocialIsolation ? 0.1 : 0) +
    (hasAdverseEvents ? 0.12 : 0) +
    (hasUnemployment ? 0.08 : 0) +
    (hasDepression ? 0.1 : 0);

  // Condition burden: high count signals multimorbidity
  const burdenScore =
    totalConditionCount >= 20
      ? 0.2
      : totalConditionCount >= 10
        ? 0.15
        : totalConditionCount >= 5
          ? 0.1
          : 0.05;

  const cardiovascularScore = Math.min(
    1,
    (hasCardioCondition ? 0.4 : 0) +
      (hasDiabetes ? 0.2 : 0) +
      (hasHypertension ? 0.2 : 0) +
      (hasAtrial ? 0.2 : 0) +
      (hasObesity ? 0.1 : 0) +
      (hasSmoking ? 0.15 : 0) +
      sdohScore +
      burdenScore,
  );

  const diabetesScore = Math.min(
    1,
    (hasDiabetes ? 0.6 : 0) +
      (hasObesity ? 0.2 : 0) +
      (hasSmoking ? 0.1 : 0) +
      burdenScore,
  );

  const riskLevel = (score: number) =>
    score >= 0.5 ? "high" : score >= 0.25 ? "moderate" : "low";

  // Interests derived from conditions
  const interests: string[] = ["preventive-care"];
  if (hasCardioCondition || hasHypertension) interests.push("cardiology");
  if (hasDiabetes) interests.push("endocrinology");
  if (totalConditionCount > 5) interests.push("chronic-disease-management");
  if (hasStress || hasDepression) interests.push("mental-health");
  interests.push("longevity");

  return NextResponse.json({
    patient,
    // A diagnosis an openEHR CDR recorded or confirmed says so (#1386 A8,
    // ADR-116); a confirmed one is known by its import Provenance (ADR-104).
    conditions: conditionRows.map(
      ({
        sourceSystem,
        compositionUid,
        templateId,
        importCompositionUid,
        importTemplateId,
        ...c
      }) => {
        const source = recordOrImportSource(
          { sourceSystem, compositionUid, templateId },
          importCompositionUid
            ? {
                compositionUid: importCompositionUid,
                templateId: importTemplateId,
              }
            : null,
        );
        return source ? { ...c, source } : c;
      },
    ),
    medications: medicationRows,
    observations: observationRows,
    totalConditionCount,
    riskScores: {
      cardiovascular: {
        score: Math.round(cardiovascularScore * 100) / 100,
        level: riskLevel(cardiovascularScore),
        factors: [
          hasCardioCondition && "cardiovascular disease history",
          hasDiabetes && "diabetes",
          hasHypertension && "hypertension",
          hasAtrial && "atrial fibrillation",
          hasObesity && "obesity",
          hasSmoking && "smoking",
          hasStress && "chronic stress (SDOH)",
          hasSocialIsolation && "social isolation (SDOH)",
          hasAdverseEvents && "adverse life events (SDOH)",
          hasUnemployment && "unemployment (SDOH)",
          hasDepression && "depression",
        ].filter(Boolean),
      },
      diabetes: {
        score: Math.round(diabetesScore * 100) / 100,
        level: riskLevel(diabetesScore),
        factors: [
          hasDiabetes && "diabetes mellitus diagnosis",
          hasObesity && "obesity",
          hasSmoking && "smoking",
        ].filter(Boolean),
      },
    },
    // The patient's own choice when they made one, else what the record
    // suggests (PUT /api/patient/profile/interests).
    interests: chosenInterests ?? interests,
    interestsChosen: Array.isArray(chosenInterests),
    suggestedInterests: HEALTH_INTERESTS,
    gdprRights: {
      rightToAccess: "GDPR Art. 15",
      rightToPortability: "GDPR Art. 20",
      rightToRectification: "GDPR Art. 16",
      ehdsAccess: "EHDS Art. 3",
    },
  });
}
