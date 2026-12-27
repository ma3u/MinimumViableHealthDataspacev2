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
import { edcClient } from "@/lib/edc";
import { isEdcNotFound } from "@/lib/edc/client";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { refuseNonPlainIds } from "@/lib/edc/path-id";
import { EXCHANGE_ROLES, refuseForeignContext } from "@/lib/edc/own-context";

export const dynamic = "force-dynamic";

/**
 * GET /api/transfers/[id]?participantId=<id> — Get transfer by ID.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(EXCHANGE_ROLES);
  if (isAuthError(auth)) return auth;

  const { id } = await params;
  const participantId = req.nextUrl.searchParams.get("participantId");

  if (!participantId) {
    return NextResponse.json(
      { error: "participantId query parameter is required" },
      { status: 400 },
    );
  }
  // Both go into a management path the hub's service token opens.
  const refused = refuseNonPlainIds({ participantId, id });
  if (refused) return refused;
  // The session's own context, or any for an operator (ADR-129).
  const foreign = await refuseForeignContext(auth.session, participantId);
  if (foreign) return foreign;

  try {
    const transfer = await edcClient.management(
      `/v5/participants/${participantId}/transferprocesses/${id}`,
    );
    return NextResponse.json(transfer);
  } catch (err) {
    // The connector answered, and it has no such transfer: that is a 404 of
    // ours too, not a bad gateway (the spec has promised 404 all along).
    if (isEdcNotFound(err)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    console.error(`Failed to get transfer ${id}:`, err);
    return NextResponse.json(
      { error: "Failed to get transfer" },
      { status: 502 },
    );
  }
}
