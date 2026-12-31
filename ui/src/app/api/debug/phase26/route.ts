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
import { serviceErrorSummary } from "@/lib/backend-error";

export const dynamic = "force-dynamic";

/**
 * Phase 26 diagnostic proxy — an operator's read-only summary of whether the
 * federated-discovery plumbing applied correctly: crawler target count,
 * federated dataset count, glossary row count.
 *
 * Gated to EDC_ADMIN (#377). It used to be open, on the reasoning that it
 * carries no PII and no per-dataset payload, so an operator could verify a
 * deploy from a curl. That reasoning was about disclosure, and it missed the
 * other half: the API collection files this route under `05 Dataspace
 * Operator`, so the code and the persona model disagreed about who it is
 * for. That disagreement is the same defect #357 was, and this is the last
 * instance the anonymous sweep found. An operator verifying a deploy has a
 * session; anyone who does not is not an operator.
 *
 * @see .claude/rules/api-conventions.md — the role matrix this now matches
 */
export async function GET() {
  const auth = await requireAuth(["EDC_ADMIN"]);
  if (isAuthError(auth)) return auth;

  try {
    const resp = await fetch(`${NEO4J_PROXY_URL}/debug/phase26`, {
      headers: callerHeaders(auth.session),
      cache: "no-store",
    });
    const data = await resp.json();
    if (resp.status >= 500) {
      // The proxy's error quotes the graph driver: it stays in the log, and
      // the caller gets the proxy's status (ADR-137).
      console.error(
        "GET /api/debug/phase26: the neo4j-proxy answered %s:",
        resp.status,
        data,
      );
      return NextResponse.json(
        {
          error: "The neo4j-proxy could not run the counts",
          detail: `the neo4j-proxy answered ${resp.status}`,
        },
        { status: resp.status },
      );
    }
    return NextResponse.json(data, { status: resp.status });
  } catch (err: unknown) {
    // The cause can name the proxy's address: it stays in the log (ADR-137).
    console.error("GET /api/debug/phase26:", err);
    return NextResponse.json(
      { error: serviceErrorSummary("the neo4j-proxy", err) },
      { status: 502 },
    );
  }
}
