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
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { documentScope, fhirJson } from "@/lib/fhir-documents/access";
import { graphUnavailable } from "@/lib/graph-unavailable";
import { buildDischargeReportDocument } from "@/lib/fhir-documents/discharge-report";
import {
  loadDocumentPatient,
  loadHospitalStays,
} from "@/lib/fhir-documents/load";

export const dynamic = "force-dynamic";

/**
 * GET /api/patient/documents/discharge-report?patientId=<id>[&encounterId=<id>]
 *
 * One hospital stay as a FHIR R4 `document` Bundle (#1386), HL7 Europe
 * Hospital Discharge Report 1.0.0: Composition, the inpatient Encounter, the
 * diagnoses recorded and the procedures performed during it. Without
 * `encounterId`, the stay that ended last. `/api/patient/documents` lists the
 * stays. The clinician's free text is not in the graph, and the document says
 * so (ADR-138). EHDS Art. 14(1)(f).
 *
 * PATIENT (own record only, shown under their pseudonym) or EDC_ADMIN.
 */
export async function GET(req: Request) {
  const auth = await requireAuth(["PATIENT", "EDC_ADMIN"]);
  if (isAuthError(auth)) return auth;
  const url = new URL(req.url);
  const scope = await documentScope(auth.session.roles, url);
  if (scope instanceof NextResponse) return scope;
  const encounterId = url.searchParams.get("encounterId");
  try {
    const patient = await loadDocumentPatient(scope.patientId);
    if (!patient) {
      return NextResponse.json({ error: "Patient not found" }, { status: 404 });
    }
    const stays = await loadHospitalStays(scope.patientId);
    const stay = encounterId
      ? stays.find((s) => s.id === encounterId)
      : stays[0];
    if (!stay) {
      return NextResponse.json(
        { error: "Not found", reason: "no such finished hospital stay" },
        { status: 404 },
      );
    }
    return fhirJson(
      buildDischargeReportDocument(patient, stay, {
        timestamp: new Date().toISOString(),
        identity: scope.identity,
      }),
    );
  } catch (err) {
    return graphUnavailable(err, "GET /api/patient/documents/discharge-report");
  }
}
