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
 * GET /api/catalog/jsonld?id=<datasetId>
 *
 * A dataset's description in HealthDCAT-AP Release 9 JSON-LD (#700), or the
 * whole catalogue without `id`. The proxy writes it (services/neo4j-proxy/src/
 * healthdcat-ap.ts) and CI validates that output with the official SHACL, so
 * the UI passes it through rather than writing its own.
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
    ? `${NEO4J_PROXY_URL}/catalog/datasets/${encodeURIComponent(id)}`
    : `${NEO4J_PROXY_URL}/catalog/datasets`;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/ld+json", ...loadTestHeaders(req) },
      cache: "no-store",
    });
    if (res.status === 404) {
      return NextResponse.json(
        { error: `Dataset ${id} not found` },
        { status: 404 },
      );
    }
    if (!res.ok) {
      return NextResponse.json(
        { error: `Catalogue unavailable (${res.status})` },
        { status: 502 },
      );
    }
    return NextResponse.json(await res.json(), {
      headers: { "Content-Type": "application/ld+json" },
    });
  } catch (err) {
    // The cause can name the proxy's address: it stays in the log (ADR-137).
    console.error("GET /api/catalog/jsonld:", err);
    return NextResponse.json(
      {
        error: "Catalogue unavailable",
        detail: serviceErrorSummary("the catalogue service", err),
      },
      { status: 502 },
    );
  }
}
