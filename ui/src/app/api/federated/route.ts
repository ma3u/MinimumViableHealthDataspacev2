/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { userToParticipantId } from "@/lib/odrl-engine";
import { activePermitHeaders } from "@/lib/permit-gate";
import { NEO4J_PROXY_URL, callerHeaders, loadTestHeaders } from "@/lib/proxy";
import { speColdStartGate } from "@/lib/spe-power";
import { serviceErrorSummary } from "@/lib/backend-error";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireAuth();
  if (isAuthError(auth)) return auth;

  // The statistics ask every SPE workspace. A stopped one is started (when
  // the caller may) and the caller is told to come back (ADR-072), rather
  // than waiting for a workspace that is not there.
  const coldStart = await speColdStartGate(auth.session.roles);
  if (coldStart) return coldStart;

  try {
    // The proxy records every request it serves as a TransferEvent, the
    // access log behind /admin/audit. Without this header the entry says
    // "unknown" instead of who asked (issue #205).
    const { session } = auth;
    const participantId = userToParticipantId(
      session.user.email ?? session.user.name ?? session.user.id,
      session.roles,
    );
    const permitHeaders = await activePermitHeaders(participantId);
    const resp = await fetch(`${NEO4J_PROXY_URL}/federated/stats`, {
      headers: {
        "X-Participant": participantId,
        ...permitHeaders,
        ...loadTestHeaders(request),
        ...callerHeaders(session),
      },
    });
    const data = await resp.json();
    // A 503 from the proxy (its audit could not record the query, so it was
    // not answered; ADR-100 decision 1) stays a 503.
    return NextResponse.json(data, { status: resp.status });
  } catch (err: unknown) {
    // The cause can name the proxy's address: it stays in the log (ADR-137).
    console.error("GET /api/federated:", err);
    return NextResponse.json(
      { error: serviceErrorSummary("the query service", err) },
      { status: 502 },
    );
  }
}
