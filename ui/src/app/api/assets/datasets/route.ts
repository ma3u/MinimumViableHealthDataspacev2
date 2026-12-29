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
import { publishedDatasets } from "@/lib/asset-dataset";
import { refuseNonPlainIds } from "@/lib/edc/path-id";
import {
  EXCHANGE_ROLES,
  organisationActingAs,
  refuseForeignContext,
} from "@/lib/edc/own-context";

export const dynamic = "force-dynamic";

/**
 * GET /api/assets/datasets?participantId=<ctx_id>: the datasets an asset
 * registered in this context can be linked to, which are those the context's
 * organisation publishes (ADR-130). Empty when it publishes none.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAuth(EXCHANGE_ROLES);
  if (isAuthError(auth)) return auth;

  const participantId = req.nextUrl.searchParams.get("participantId");
  if (!participantId) {
    return NextResponse.json(
      { error: "participantId is required" },
      { status: 400 },
    );
  }
  const refused = refuseNonPlainIds({ participantId });
  if (refused) return refused;
  const foreign = await refuseForeignContext(auth.session, participantId);
  if (foreign) return foreign;

  const organisation = await organisationActingAs(auth.session, participantId);
  if (!organisation) return NextResponse.json([]);
  try {
    return NextResponse.json(await publishedDatasets(organisation));
  } catch (err) {
    console.error("Failed to list the holder's datasets:", err);
    return NextResponse.json(
      { error: "The dataset catalogue could not be read" },
      { status: 503 },
    );
  }
}
