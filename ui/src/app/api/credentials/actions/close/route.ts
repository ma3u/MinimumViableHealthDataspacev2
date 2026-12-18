/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { runQuery } from "@/lib/neo4j";
import {
  auditRole,
  auditUnavailableResponse,
  recordAdminEvent,
} from "@/lib/admin-audit";

export const dynamic = "force-dynamic";

/**
 * POST /api/credentials/actions/close: the access body finishes a request
 * the operator passed on (a reassessment, a permit to look at), with what it
 * decided. Only an open request for the access body can be closed.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await requireAuth(["HDAB_AUTHORITY"]);
  if (isAuthError(auth)) {
    return auth;
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const actionId = typeof body.actionId === "string" ? body.actionId : "";
  const resolution =
    typeof body.resolution === "string" ? body.resolution.trim() : "";
  if (!actionId || resolution.length < 5) {
    return NextResponse.json(
      {
        error:
          "actionId and a resolution of at least 5 characters are required: it goes on the audit trail",
      },
      { status: 400 },
    );
  }

  const open = await runQuery<{ credentialId: string }>(
    `MATCH (a:CredentialAction {actionId: $actionId})
     WHERE a.status = 'open' AND a.assigneeRole = 'HDAB_AUTHORITY'
     RETURN a.credentialId AS credentialId LIMIT 1`,
    { actionId },
  );
  if (open.length === 0) {
    return NextResponse.json(
      { error: `No open request ${actionId} for the access body` },
      { status: 409 },
    );
  }

  const { session } = auth;
  const actorId = session.user.email ?? session.user.name ?? session.user.id;
  try {
    await recordAdminEvent({
      event: "credential-request-close",
      outcome: "success",
      target: open[0].credentialId,
      detail: actionId,
      reason: resolution,
      actorId,
      actorRole: auditRole(session.roles),
    });
  } catch {
    return auditUnavailableResponse();
  }

  const closedAt = new Date().toISOString();
  await runQuery(
    `MATCH (a:CredentialAction {actionId: $actionId})
     SET a.status = 'done', a.closedBy = $actorId, a.closedAt = $closedAt,
         a.resolution = $resolution`,
    { actionId, actorId, closedAt, resolution },
  );
  return NextResponse.json({ actionId, status: "done", closedAt });
}
