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
import { userToParticipantId } from "@/lib/odrl-engine";
import { gateSecondaryUse } from "@/lib/permit-gate";
import { forRoles, secondaryUseView } from "@/lib/opt-out";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAuth();
  if (isAuthError(auth)) return auth;

  // The cohort statistics are secondary use; a data user sees them only
  // under a data permit (Art. 61(1), issue #206 M3). The response names the
  // permit it ran under so the page can show it.
  const { session } = auth;
  const participantId = userToParticipantId(
    session.user.email ?? session.user.name ?? session.user.id,
    session.roles,
  );
  const gate = await gateSecondaryUse({
    person: {
      email: session.user.email,
      username: session.user.name,
    },
    consumerDid: participantId,
    roles: session.roles,
    what: "analysis",
  });
  if (!gate.allowed) {
    return NextResponse.json(gate.body, { status: gate.status });
  }
  const permit = gate.check
    ? {
        permitId: gate.check.permitId,
        datasetId: gate.check.datasetId,
        purpose: gate.check.purpose,
        validUntil: gate.check.validUntil,
        article: gate.check.article,
      }
    : null;

  // Art. 71 (ADR-062): for a data user, an access body or a trust centre
  // the statistics leave out the persons who opted out of secondary use.
  // A patient may read them too (decided in #951, J313): aggregate counts of
  // the demo cohort, no person in them, and without the persons who opted
  // out, since for a patient these are other people's records, not their own.
  const patientOnly =
    session.roles.includes("PATIENT") &&
    !session.roles.some((r) => r === "EDC_ADMIN" || r === "DATA_HOLDER");
  const query = <T>(cypher: string) =>
    runQuery<T>(
      patientOnly ? secondaryUseView(cypher) : forRoles(cypher, session.roles),
    );

  try {
    const [
      summary,
      topConditions,
      topDrugs,
      topMeasurements,
      topProcedures,
      genderBreakdown,
    ] = await Promise.all([
      query<{
        persons: number;
        conditions: number;
        drugs: number;
        measurements: number;
        procedures: number;
        visits: number;
      }>(
        `MATCH (op:OMOPPerson)
         WITH count(op) AS persons
         MATCH (oc:OMOPConditionOccurrence)
         WITH persons, count(oc) AS conditions
         MATCH (od:OMOPDrugExposure)
         WITH persons, conditions, count(od) AS drugs
         MATCH (om:OMOPMeasurement)
         WITH persons, conditions, drugs, count(om) AS measurements
         OPTIONAL MATCH (opo:OMOPProcedureOccurrence)
         WITH persons, conditions, drugs, measurements, count(opo) AS procedures
         MATCH (ov:OMOPVisitOccurrence)
         RETURN persons, conditions, drugs, measurements, procedures, count(ov) AS visits`,
      ),

      query<{ label: string; count: number }>(
        `MATCH (oc:OMOPConditionOccurrence)
         RETURN oc.name AS label, count(oc) AS count
         ORDER BY count DESC LIMIT 15`,
      ),

      query<{ label: string; count: number }>(
        `MATCH (od:OMOPDrugExposure)
         RETURN od.name AS label, count(od) AS count
         ORDER BY count DESC LIMIT 15`,
      ),

      query<{ label: string; count: number }>(
        `MATCH (om:OMOPMeasurement)
         RETURN om.name AS label, count(om) AS count
         ORDER BY count DESC LIMIT 15`,
      ),

      query<{ label: string; count: number }>(
        `MATCH (opo:OMOPProcedureOccurrence)
         RETURN opo.name AS label, count(opo) AS count
         ORDER BY count DESC LIMIT 15`,
      ),

      query<{ gender: string; count: number }>(
        `MATCH (op:OMOPPerson)
         RETURN CASE op.genderConceptId
                  WHEN 8507 THEN 'Male'
                  WHEN 8532 THEN 'Female'
                  ELSE 'Unknown'
                END AS gender,
                count(op) AS count
         ORDER BY count DESC`,
      ),
    ]);

    return NextResponse.json({
      summary: summary[0] ?? {
        persons: 0,
        conditions: 0,
        drugs: 0,
        measurements: 0,
        procedures: 0,
        visits: 0,
      },
      topConditions,
      topDrugs,
      topMeasurements,
      topProcedures,
      genderBreakdown,
      permit,
    });
  } catch (err) {
    console.error("GET /api/analytics error:", err);
    return NextResponse.json({ error: "Neo4j unavailable" }, { status: 502 });
  }
}
