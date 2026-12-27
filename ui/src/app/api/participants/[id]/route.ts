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
import { updateContextProperties } from "@/lib/edc/participants";
import {
  removeParticipant,
  ParticipantNotFound,
  RemovalRefused,
} from "@/lib/edc/remove-participant";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { refuseNonPlainIds } from "@/lib/edc/path-id";
import { EXCHANGE_ROLES, refuseForeignContext } from "@/lib/edc/own-context";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/participants/[id]: update a participant's properties (display
 * name, contact details, etc.), kept on its control plane context (ADR-078).
 * A session changes its own organisation's contexts, EDC_ADMIN any (ADR-129).
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(EXCHANGE_ROLES);
  if (isAuthError(auth)) return auth;

  try {
    const { id } = await params;
    // The id goes into the context's management path, `.` and `..` included.
    const refused = refuseNonPlainIds({ id });
    if (refused) return refused;
    // The session's own context, or any for an operator (ADR-129).
    const foreign = await refuseForeignContext(auth.session, id);
    if (foreign) return foreign;
    const body = await req.json();
    const { properties } = body as { properties: Record<string, string> };

    if (!properties || typeof properties !== "object") {
      return NextResponse.json(
        { error: "Missing properties" },
        { status: 400 },
      );
    }

    await updateContextProperties(id, properties);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Failed to PATCH participant:", err);
    return NextResponse.json(
      { error: "Failed to update participant" },
      { status: 502 },
    );
  }
}

/**
 * DELETE /api/participants/[id] — Remove a participant registered through
 * /onboarding: issuer holder, siglet mapping, IdentityHub participant, control
 * plane context, and with CFM_TENANT_URL set its CFM tenant (ADR-085 step 3).
 * EDC_ADMIN only. A seeded participant is refused (409), nothing touched.
 */
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(["EDC_ADMIN"]);
  if (isAuthError(auth)) return auth;

  const { id } = await params;
  const refused = refuseNonPlainIds({ id });
  if (refused) return refused;
  try {
    const { contextId, did, steps } = await removeParticipant(id);
    const complete = steps.every((s) => s.ok);
    return NextResponse.json(
      { removed: contextId, did, complete, steps },
      { status: 200 },
    );
  } catch (err) {
    if (err instanceof ParticipantNotFound) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    if (err instanceof RemovalRefused) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    console.error("Failed to remove participant:", err);
    return NextResponse.json(
      {
        error: "Failed to remove participant",
        detail: err instanceof Error ? err.message.split("\n")[0] : String(err),
      },
      { status: 502 },
    );
  }
}
