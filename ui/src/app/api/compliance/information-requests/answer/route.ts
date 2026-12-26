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
import { userToParticipantId } from "@/lib/odrl-engine";

export const dynamic = "force-dynamic";

/**
 * POST /api/compliance/information-requests/answer: the party answers the
 * access body's request for information (Regulation (EU) 2025/327, Art.
 * 63(1)). Only that party, and once: the answer is on record, a second one
 * is a 409. Issues #206, M4, and #1074.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAuth();
  if (isAuthError(auth)) return auth;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const requestId =
    typeof body.requestId === "string" ? body.requestId.trim() : "";
  const answer = typeof body.answer === "string" ? body.answer.trim() : "";
  if (!requestId || !answer) {
    return NextResponse.json(
      { error: "requestId and an answer are required" },
      { status: 400 },
    );
  }
  const { session } = auth;
  const callerDid = userToParticipantId(
    session.user.email ?? session.user.name ?? session.user.id,
    session.roles,
  );
  const found = await runQuery<{ partyId: string | null; status: string }>(
    `MATCH (i:InformationRequest {requestId: $requestId})
     RETURN i.partyId AS partyId, toUpper(coalesce(i.status, '')) AS status
     LIMIT 1`,
    { requestId },
  );
  if (found.length === 0) {
    return NextResponse.json(
      { error: `Information request ${requestId} is not in the graph` },
      { status: 404 },
    );
  }
  if (found[0].partyId !== callerDid && !session.roles.includes("EDC_ADMIN")) {
    return NextResponse.json(
      { error: "Only the party asked answers" },
      { status: 403 },
    );
  }
  if (found[0].status === "ANSWERED") return alreadyAnswered();
  const answeredAt = new Date();
  // Writing any property takes the lock, so the status is read after it: of
  // two answers sent at once only the first is recorded. Not on i.status
  // itself, which would be read before the lock.
  const written = await runQuery<{ requestId: string }>(
    `MATCH (i:InformationRequest {requestId: $requestId})
     SET i.lock = true
     REMOVE i.lock
     WITH i WHERE toUpper(coalesce(i.status, '')) <> 'ANSWERED'
     SET i.answer     = $answer,
         i.answeredAt = datetime($answeredAt),
         i.status     = 'ANSWERED'
     RETURN i.requestId AS requestId`,
    { requestId, answer, answeredAt: answeredAt.toISOString() },
  );
  if (written.length === 0) return alreadyAnswered();
  return NextResponse.json({
    requestId,
    status: "ANSWERED",
    answeredAt: answeredAt.toISOString(),
    article: "Regulation (EU) 2025/327, Art. 63(1): answer on record",
  });
}

function alreadyAnswered(): NextResponse {
  return NextResponse.json(
    { error: "The information request is answered; the answer is on record" },
    { status: 409 },
  );
}
