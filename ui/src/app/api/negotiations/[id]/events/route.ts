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
import { NEO4J_PROXY_URL } from "@/lib/proxy";

export const dynamic = "force-dynamic";

/**
 * GET /api/negotiations/[id]/events?participantId=<id>: the negotiation's
 * state changes as server-sent events, the moment the connector reports them
 * (#1430, ADR-111).
 *
 * The connector already calls the proxy back on every state of a negotiation
 * the hub started (the audit callback, ADR-045). The proxy hands each one to
 * this stream as `event: state` with {process, processId, event, at}; the
 * negotiate page then re-reads the negotiation through GET /api/negotiations,
 * so the stream itself carries nothing a person could not read there. It ends
 * after the final state or two minutes, and the page keeps its 3 s poll as
 * the fallback.
 *
 * Before it opens, the negotiation is looked up as GET /api/negotiations/[id]
 * looks it up: 404 when the participant context has no such negotiation, so
 * nobody can listen to a process id they guessed. A negotiation that is
 * already FINALIZED or TERMINATED gets its state as the one event at once,
 * without the proxy: nothing more will happen to it.
 */

const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
};
const FINAL = new Set(["FINALIZED", "TERMINATED"]);

function stateOf(negotiation: unknown): string {
  const n = (negotiation ?? {}) as Record<string, unknown>;
  const v = n.state ?? n["edc:state"];
  return typeof v === "string" ? v.toUpperCase() : "";
}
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
  // encodeURIComponent below leaves `.` and `..` as they are: check first.
  const refused = refuseNonPlainIds({ participantId, id });
  if (refused) return refused;
  // The session's own context, or any for an operator (ADR-129).
  const foreign = await refuseForeignContext(auth.session, participantId);
  if (foreign) return foreign;

  let negotiation: unknown;
  try {
    negotiation = await edcClient.management(
      `/v5/participants/${encodeURIComponent(
        participantId,
      )}/contractnegotiations/${encodeURIComponent(id)}`,
    );
  } catch (err) {
    if (isEdcNotFound(err)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    console.error(`Failed to get negotiation ${id}:`, err);
    return NextResponse.json(
      { error: "Failed to get negotiation" },
      { status: 502 },
    );
  }

  const state = stateOf(negotiation);
  if (FINAL.has(state)) {
    const signal = {
      process: "contract-negotiation",
      processId: id,
      event: state.toLowerCase(),
    };
    return new Response(`event: state\ndata: ${JSON.stringify(signal)}\n\n`, {
      status: 200,
      headers: SSE_HEADERS,
    });
  }

  const token = process.env.AUDIT_CALLBACK_TOKEN;
  let upstream: Response;
  try {
    upstream = await fetch(
      `${NEO4J_PROXY_URL}/audit/dsp/stream/${encodeURIComponent(id)}`,
      {
        headers: {
          Accept: "text/event-stream",
          ...(token ? { "x-audit-token": token } : {}),
        },
        cache: "no-store",
        // The person closed the page: the proxy closes its side too.
        signal: req.signal,
      },
    );
  } catch (err) {
    console.error(`No state stream for negotiation ${id}:`, err);
    return NextResponse.json(
      { error: "No state stream; the page polls instead" },
      { status: 502 },
    );
  }
  if (!upstream.ok || !upstream.body) {
    return NextResponse.json(
      { error: "No state stream; the page polls instead" },
      { status: 502 },
    );
  }

  return new Response(upstream.body, { status: 200, headers: SSE_HEADERS });
}
