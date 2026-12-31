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
import { NEO4J_PROXY_URL, loadTestHeaders } from "@/lib/proxy";
import { serviceErrorSummary } from "@/lib/backend-error";

export const dynamic = "force-dynamic";

/**
 * GET /api/catalog/quality[?id=<datasetId>]
 *
 * The metadata quality score the EU Dataset Catalogue gives each dataset
 * (HealthData@EU Release 9, ADR-118). The proxy asks DG SANTE's evaluator,
 * hdeu-mqa-evaluator, and the UI passes its answer through. Without `id`,
 * every dataset with its three most valuable improvements; with `id`, one
 * dataset with all of them. `available: false` when no evaluator runs.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await requireAuth();
  if (isAuthError(auth)) return auth;

  const id = req.nextUrl.searchParams.get("id");
  // `.` and `..` survive encodeURIComponent, and fetch resolves them as path
  // segments: the request would leave the dataset's path (ADR-137).
  if (id === "." || id === "..") {
    return NextResponse.json(
      { error: "id must name a dataset" },
      { status: 400 },
    );
  }
  const url = id
    ? `${NEO4J_PROXY_URL}/catalog/datasets/${encodeURIComponent(id)}/quality`
    : `${NEO4J_PROXY_URL}/catalog/quality`;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", ...loadTestHeaders(req) },
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
    const body = await res.json().catch(() => null);
    if (res.status === 404) {
      return NextResponse.json(
        { error: `Dataset ${id} not found` },
        { status: 404 },
      );
    }
    if (!res.ok || body === null) {
      return NextResponse.json(
        {
          error:
            (body as { error?: string } | null)?.error ??
            `Quality score unavailable (${res.status})`,
        },
        { status: 502 },
      );
    }
    return NextResponse.json(body);
  } catch (err) {
    // The cause can name the proxy's address: it stays in the log (ADR-137).
    console.error("GET /api/catalog/quality:", err);
    return NextResponse.json(
      {
        error: "Quality score unavailable",
        detail: serviceErrorSummary("the catalogue service", err),
      },
      { status: 502 },
    );
  }
}
