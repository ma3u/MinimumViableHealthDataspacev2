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
import { runQuery } from "@/lib/neo4j";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import {
  auditRole,
  auditUnavailableResponse,
  recordAdminEvent,
} from "@/lib/admin-audit";

export const dynamic = "force-dynamic";

/**
 * DELETE /api/credentials/[id]: revoke a Verifiable Credential in the
 * register.
 *
 * A credential is revoked by its status, never deleted: the node stays with
 * status `revoked`, when and by whom, so what a verifier relied on can still
 * be traced (ADR-137). EDC_ADMIN only, and on the admin audit chain before it
 * takes effect: if the event cannot be written, nothing changes (fail
 * closed). Revoking a revoked credential changes nothing and records
 * nothing.
 */
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(["EDC_ADMIN"]);
  if (isAuthError(auth)) return auth;

  const { id } = await params;

  if (!id) {
    return NextResponse.json(
      { error: "Credential ID is required" },
      { status: 400 },
    );
  }

  const found = await runQuery<{ status: string | null }>(
    `MATCH (vc:VerifiableCredential { credentialId: $id })
     RETURN vc.status AS status
     LIMIT 1`,
    { id },
  );
  if (found.length === 0) {
    return NextResponse.json(
      { error: "Credential not found", id },
      { status: 404 },
    );
  }
  if (/^revoked$/i.test(found[0].status ?? "")) {
    return NextResponse.json({ status: "revoked", id });
  }

  const { session } = auth;
  const actorId = session.user.email ?? session.user.name ?? session.user.id;
  try {
    await recordAdminEvent({
      event: "credential-revoke",
      outcome: "success",
      target: id,
      actorId,
      actorRole: auditRole(session.roles),
    });
  } catch {
    return auditUnavailableResponse();
  }

  const revokedAt = new Date().toISOString();
  await runQuery(
    `MATCH (vc:VerifiableCredential { credentialId: $id })
     SET vc.status = 'revoked',
         vc.revokedAt = $revokedAt,
         vc.revokedBy = $actorId
     RETURN count(vc) AS revoked`,
    { id, revokedAt, actorId },
  );

  return NextResponse.json({ status: "revoked", id, revokedAt });
}
