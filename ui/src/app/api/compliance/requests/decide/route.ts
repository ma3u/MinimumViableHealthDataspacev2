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
import { resolveOdrlScope, userToParticipantId } from "@/lib/odrl-engine";
import { PUBLISH_WORKING_DAYS, addWorkingDays } from "@/lib/permits";
import { REQUEST_FEE_EUR } from "@/lib/fees";
import { toStatisticalAnswer, type NlqAnswer } from "@/lib/statistics";
import { NEO4J_PROXY_URL, callerHeaders } from "@/lib/proxy";
import {
  auditRole,
  auditUnavailableResponse,
  recordAdminEvent,
  recordAdminEventAfter,
} from "@/lib/admin-audit";
import { isTimeout } from "@/lib/backend-error";

export const dynamic = "force-dynamic";

/**
 * POST /api/compliance/requests/decide: the access body decides on a health
 * data request (Regulation (EU) 2025/327, Art. 69(3) and (4)).
 *
 * On approval the question is run once, here, in the applicant's name
 * against the graph, and only the anonymised statistical result is kept on
 * the request. The applicant never receives the query, the records or any
 * count below the k-anonymity threshold (Art. 69(1)). The run is recorded by
 * the proxy as an access event under the request id. Issue #206, M5.
 */
export async function POST(req: NextRequest) {
  // The access body decides (Art. 69(3)); so does a trusted data holder for a
  // request on its own dataset, under the body's supervision (Art. 72).
  const auth = await requireAuth(["HDAB_AUTHORITY", "DATA_HOLDER"]);
  if (isAuthError(auth)) return auth;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const requestId =
    typeof body.requestId === "string" ? body.requestId.trim() : "";
  const decision = String(body.decision ?? "").toUpperCase();
  const justification =
    typeof body.justification === "string" ? body.justification.trim() : "";
  if (!requestId || !["APPROVED", "REJECTED"].includes(decision)) {
    return NextResponse.json(
      { error: "requestId and decision (APPROVED or REJECTED) are required" },
      { status: 400 },
    );
  }
  if (decision === "REJECTED" && !justification) {
    return NextResponse.json(
      { error: "A refusal needs a written justification (Art. 57(1)(j)(iii))" },
      { status: 400 },
    );
  }

  const { session } = auth;
  const decidedBy = userToParticipantId(
    session.user.email ?? session.user.name ?? session.user.id,
    session.roles,
  );
  const officer = session.user.name ?? session.user.email ?? session.user.id;
  const decidedAt = new Date();
  const publishBy = addWorkingDays(decidedAt, PUBLISH_WORKING_DAYS)
    .toISOString()
    .slice(0, 10);

  const isBody = session.roles.includes("HDAB_AUTHORITY");
  let decidedUnder = "Art. 69(3)";
  let status: string | null = null;
  if (!isBody) {
    // Art. 72: a trusted data holder answers requests on the datasets it
    // offers; anything else stays with the access body.
    const trusted = await runQuery<{
      trusted: boolean;
      own: boolean;
      status: string | null;
    }>(
      `MATCH (r:HealthDataRequest {requestId: $requestId})
       OPTIONAL MATCH (holder:Participant)
         WHERE coalesce(holder.participantId, holder.id) = $decidedBy
       OPTIONAL MATCH (holder)-[:OFFERS]->(:DataProduct)-[:DESCRIBED_BY]->(ds:HealthDataset)
         WHERE coalesce(ds.datasetId, ds.id) = r.datasetId
       RETURN coalesce(holder.trustedHolder, false) AS trusted,
              count(ds) > 0 AS own,
              r.status AS status
       LIMIT 1`,
      { requestId, decidedBy },
    );
    if (trusted.length === 0) {
      return NextResponse.json(
        { error: `Health data request ${requestId} is not in the graph` },
        { status: 404 },
      );
    }
    if (!trusted[0].trusted || !trusted[0].own) {
      return NextResponse.json(
        {
          error: trusted[0].trusted
            ? "A trusted data holder decides only on requests for the datasets it offers (Art. 72)"
            : "Only the health data access body, or a trusted data holder for its own datasets, decides (Art. 69(3), Art. 72)",
        },
        { status: 403 },
      );
    }
    decidedUnder = "Art. 72";
    status = trusted[0].status;
  }

  const actor = {
    actorId:
      auth.session.user.email ?? auth.session.user.name ?? auth.session.user.id,
    actorRole: auditRole(auth.session.roles),
  };
  // Only a decision that can take effect is recorded as one. For a trusted
  // holder the Art. 72 lookup above has found the request already.
  if (isBody) {
    const exists = await runQuery<{ requestId: string; status: string | null }>(
      `MATCH (r:HealthDataRequest {requestId: $requestId})
       RETURN r.requestId AS requestId, r.status AS status LIMIT 1`,
      { requestId },
    );
    if (exists.length === 0) return requestNotFound(requestId, actor);
    status = exists[0].status;
  }
  // One decision per request: a second one would replace the first and, on
  // approval, run the question again (#1074).
  if ((status || "PENDING").toUpperCase() !== "PENDING") {
    return alreadyDecided(requestId, actor);
  }

  // On the admin audit chain before it takes effect (#1236, draft Art. 16(3)(f)).
  try {
    await recordAdminEvent({
      event: "request-decision",
      outcome: "success",
      target: requestId,
      detail: decision,
      ...(justification ? { reason: String(justification) } : {}),
      ...actor,
    });
  } catch {
    return auditUnavailableResponse();
  }

  const found = await runQuery<{
    requestId: string;
    applicantId: string | null;
    question: string | null;
    purpose: string | null;
    datasetId: string | null;
  }>(
    // Writing any property takes the lock, so the status is read after it: of
    // two decisions sent at once only the first takes effect. Not on r.status
    // itself, which would be read before the lock.
    `MATCH (r:HealthDataRequest {requestId: $requestId})
     SET r.lock = true
     REMOVE r.lock
     WITH r WHERE toUpper(coalesce(r.status, 'PENDING')) IN ['PENDING', '']
     SET r.status        = $decision,
         r.decidedAt     = datetime($decidedAt),
         r.decidedBy     = $decidedBy,
         r.decidedUnder  = $decidedUnder,
         r.simplifiedProcedure = $decidedUnder = 'Art. 72',
         r.officer       = $officer,
         r.justification = $justification,
         r.feeEur        = CASE WHEN $decision = 'APPROVED' THEN $feeEur ELSE null END,
         r.publishBy     = date($publishBy)
     WITH r
     OPTIONAL MATCH (hdab:Participant)
       WHERE coalesce(hdab.participantId, hdab.id) = $decidedBy
     FOREACH (_ IN CASE WHEN hdab IS NOT NULL THEN [1] ELSE [] END |
       MERGE (hdab)-[:DECIDED]->(r))
     RETURN r.requestId AS requestId, r.applicantId AS applicantId,
            r.question AS question, r.purpose AS purpose, r.datasetId AS datasetId
     LIMIT 1`,
    {
      requestId,
      decision,
      decidedAt: decidedAt.toISOString(),
      decidedBy,
      decidedUnder,
      officer,
      justification,
      feeEur: REQUEST_FEE_EUR,
      publishBy,
    },
  );
  if (found.length === 0) return alreadyDecided(requestId, actor);
  const request = found[0];

  if (decision === "REJECTED") {
    return NextResponse.json({
      requestId,
      decision,
      decidedAt: decidedAt.toISOString(),
      decidedBy,
      decidedUnder,
      justification,
      publishBy,
      article:
        decidedUnder === "Art. 72"
          ? "Regulation (EU) 2025/327, Art. 72: request refused by the trusted data holder"
          : "Regulation (EU) 2025/327, Art. 69(3): request refused",
    });
  }

  // Approved: produce the statistic in the applicant's name, once, here.
  const applicantId = request.applicantId ?? "";
  let nlq: NlqAnswer;
  try {
    const odrlScope = await resolveOdrlScope(applicantId);
    const resp = await fetch(`${NEO4J_PROXY_URL}/nlq`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Participant": applicantId,
        ...callerHeaders(auth.session),
        "X-Request": requestId,
        "X-Purpose": request.purpose ?? "",
        ...(request.datasetId ? { "X-Dataset": request.datasetId } : {}),
      },
      body: JSON.stringify({ question: request.question, odrlScope }),
    });
    nlq = (await resp.json()) as NlqAnswer;
  } catch (err) {
    // What failed can name the proxy's address: it stays in the log, and the
    // request and the answer carry the hub's sentence (ADR-137).
    console.error("Deciding a request: no statistical answer:", err);
    const answerError = isTimeout(err)
      ? "The statistical service did not answer in time"
      : "The statistical service was unreachable";
    await runQuery(
      `MATCH (r:HealthDataRequest {requestId: $requestId})
       SET r.answerError = $answerError`,
      {
        requestId,
        answerError,
      },
    );
    return NextResponse.json({
      requestId,
      decision,
      decidedAt: decidedAt.toISOString(),
      decidedBy,
      publishBy,
      answered: false,
      answerError,
      article:
        "Regulation (EU) 2025/327, Art. 69(3): request approved, answer pending",
    });
  }

  const stat = toStatisticalAnswer(nlq);
  const answeredAt = new Date();
  await runQuery(
    `MATCH (r:HealthDataRequest {requestId: $requestId})
     SET r.status         = $status,
         r.answer         = $answer,
         r.answerTemplate = $answerTemplate,
         r.answerError    = $answerError,
         r.answeredAt     = CASE WHEN $answer IS NULL THEN null ELSE datetime($answeredAt) END,
         r.suppressedCells = $suppressedCells,
         r.kAnonymity     = $kAnonymity`,
    {
      requestId,
      status: stat.ok ? "ANSWERED" : "APPROVED",
      answer: stat.ok ? JSON.stringify(stat.rows) : null,
      answerTemplate: stat.templateName,
      answerError: stat.ok ? null : stat.reason,
      answeredAt: answeredAt.toISOString(),
      suppressedCells: stat.suppressedCells,
      kAnonymity: stat.kAnonymity,
    },
  );

  return NextResponse.json({
    requestId,
    decision,
    decidedAt: decidedAt.toISOString(),
    decidedBy,
    decidedUnder,
    feeEur: REQUEST_FEE_EUR,
    publishBy,
    answered: stat.ok,
    answer: stat.ok ? stat.rows : null,
    answerTemplate: stat.templateName,
    answerError: stat.ok ? null : stat.reason,
    suppressedCells: stat.suppressedCells,
    kAnonymity: stat.kAnonymity,
    article: stat.ok
      ? `Regulation (EU) 2025/327, Art. 69(1): answered in anonymised statistical format${
          decidedUnder === "Art. 72"
            ? " by the trusted data holder (Art. 72)"
            : ""
        }`
      : "Regulation (EU) 2025/327, Art. 69(1): approved, but the question yields no statistical answer",
  });
}

/** The request has its decision: recorded as a failure, answered 409. */
async function alreadyDecided(
  requestId: string,
  actor: { actorId: string; actorRole: string },
): Promise<NextResponse> {
  await recordAdminEventAfter({
    event: "request-decision",
    outcome: "failure",
    target: requestId,
    reason: "the request is already decided",
    ...actor,
  });
  return NextResponse.json(
    { error: `Health data request ${requestId} is already decided` },
    { status: 409 },
  );
}

/** The request is not in the graph: recorded as a failure, answered 404. */
async function requestNotFound(
  requestId: string,
  actor: { actorId: string; actorRole: string },
): Promise<NextResponse> {
  await recordAdminEventAfter({
    event: "request-decision",
    outcome: "failure",
    target: requestId,
    reason: "no health data request with this id",
    ...actor,
  });
  return NextResponse.json(
    { error: `Health data request ${requestId} is not in the graph` },
    { status: 404 },
  );
}
