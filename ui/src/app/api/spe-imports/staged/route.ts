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
import { NEO4J_PROXY_URL, callerHeaders } from "@/lib/proxy";
import { IMPORT_REVIEW_ROLES } from "@/lib/spe-import";
import { serviceErrorSummary } from "@/lib/backend-error";

export const dynamic = "force-dynamic";

/**
 * GET /api/spe-imports/staged
 *
 * The imports that wait in a workspace's staging area for the health data
 * access body (#1236, draft SPE implementing act Art. 4): what, from whom,
 * how many records of which type, never the data. For the access body and
 * the operator. {staged: [...], unreachable: [speIds]}.
 */
export async function GET() {
  const auth = await requireAuth(IMPORT_REVIEW_ROLES);
  if (isAuthError(auth)) return auth;
  try {
    const res = await fetch(`${NEO4J_PROXY_URL}/spe/staged`, {
      headers: callerHeaders(auth.session),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      return NextResponse.json(
        { error: `The workspaces answered ${res.status}` },
        { status: 502 },
      );
    }
    return NextResponse.json(await res.json());
  } catch (err) {
    // The cause can name the proxy's address: it stays in the log (ADR-137).
    console.error("GET /api/spe-imports/staged:", err);
    return NextResponse.json(
      {
        error: "The workspaces did not answer",
        detail: serviceErrorSummary("the workspaces", err),
      },
      { status: 502 },
    );
  }
}
