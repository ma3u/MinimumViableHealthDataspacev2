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
import { randomUUID } from "node:crypto";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { runQuery } from "@/lib/neo4j";
import { edcClient } from "@/lib/edc";
import { isPlainId } from "@/lib/edc/path-id";
import {
  auditRole,
  auditUnavailableResponse,
  recordAdminEvent,
  recordAdminEventAfter,
} from "@/lib/admin-audit";
import {
  ACTION_ASSIGNEE,
  invalidAction,
  type CredentialAction,
  type CredentialActionRecord,
} from "@/lib/credential-actions";
import { connectorErrorSummary } from "@/lib/edc/caller-error";

export const dynamic = "force-dynamic";

const ISSUER_DID =
  process.env.EDC_ISSUER_DID || "did:web:issuerservice%3A10016:issuer";
const ISSUER_CTX = process.env.EDC_ISSUER_CTX || "issuer";

const EVENT: Record<
  CredentialAction,
  | "credential-reassess"
  | "credential-flag-permit"
  | "credential-renew"
  | "credential-snooze"
> = {
  reassess: "credential-reassess",
  "flag-permit": "credential-flag-permit",
  renew: "credential-renew",
  snooze: "credential-snooze",
};

/** A renewal the hub refuses itself: its message is written for the person. */
class RenewalRefused extends Error {}

/** The participant context a credential's subject DID names (its last segment). */
function holderContext(subjectDid: string): string {
  return decodeURIComponent(subjectDid).split(":").pop() ?? "";
}

// ---------------------------------------------------------------------------
// GET /api/credentials/actions: every action on a credential, newest first
// ---------------------------------------------------------------------------

export async function GET(): Promise<NextResponse> {
  const auth = await requireAuth(["EDC_ADMIN", "HDAB_AUTHORITY"]);
  if (isAuthError(auth)) {
    return auth;
  }
  try {
    const actions = await runQuery<CredentialActionRecord>(
      `MATCH (a:CredentialAction)
       RETURN a.actionId AS actionId, a.credentialId AS credentialId,
              a.credentialType AS credentialType, a.action AS action,
              a.status AS status, a.reason AS reason,
              a.requestedBy AS requestedBy, a.requestedAt AS requestedAt,
              a.until AS until, a.permitIds AS permitIds,
              a.assigneeRole AS assigneeRole, a.closedBy AS closedBy,
              a.closedAt AS closedAt, a.resolution AS resolution
       ORDER BY a.requestedAt DESC LIMIT 500`,
    );
    return NextResponse.json({ actions });
  } catch (err) {
    console.error("GET /api/credentials/actions:", err);
    return NextResponse.json({ error: "Neo4j unavailable" }, { status: 502 });
  }
}

// ---------------------------------------------------------------------------
// POST /api/credentials/actions: the operator acts on one credential
// ---------------------------------------------------------------------------

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await requireAuth(["EDC_ADMIN"]);
  if (isAuthError(auth)) {
    return auth;
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const credentialId =
    typeof body.credentialId === "string" ? body.credentialId.trim() : "";
  const action = typeof body.action === "string" ? body.action : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const until = typeof body.until === "string" ? body.until : null;
  if (!credentialId) {
    return NextResponse.json(
      { error: "credentialId is required" },
      { status: 400 },
    );
  }

  const found = await runQuery<{
    credentialType: string;
    subjectDid: string | null;
  }>(
    `MATCH (vc:VerifiableCredential {credentialId: $credentialId})
     RETURN vc.credentialType AS credentialType, vc.subjectDid AS subjectDid
     LIMIT 1`,
    { credentialId },
  );
  if (found.length === 0) {
    return NextResponse.json(
      { error: `No credential ${credentialId}` },
      { status: 404 },
    );
  }
  const { credentialType, subjectDid } = found[0];
  const now = new Date();
  const invalid = invalidAction({ credentialType, action, reason, until }, now);
  if (invalid) {
    return NextResponse.json({ error: invalid }, { status: 400 });
  }
  const act = action as CredentialAction;

  const { session } = auth;
  const actor = {
    actorId: session.user.email ?? session.user.name ?? session.user.id,
    actorRole: auditRole(session.roles),
  };

  // The holder's approved permits, for the access body to look at.
  let permitIds: string[] = [];
  if (act === "flag-permit") {
    const permits = await runQuery<{ permitId: string }>(
      `MATCH (p:Participant)-[:HOLDS_CREDENTIAL]->(:VerifiableCredential {credentialId: $credentialId})
       MATCH (p)-[:SUBMITTED]->(:AccessApplication)<-[:APPROVES]-(permit:HDABApproval)
       WHERE toUpper(coalesce(permit.status, '')) = 'APPROVED'
       RETURN DISTINCT permit.approvalId AS permitId`,
      { credentialId },
    );
    permitIds = permits.map((p) => p.permitId).filter(Boolean);
  }

  // On the admin audit chain before anything happens (fail closed).
  try {
    await recordAdminEvent({
      event: EVENT[act],
      outcome: "success",
      target: credentialId,
      detail: act === "snooze" ? `until ${until}` : credentialType,
      reason,
      ...actor,
    });
  } catch {
    return auditUnavailableResponse();
  }

  let status: CredentialActionRecord["status"] =
    ACTION_ASSIGNEE[act] === "EDC_ADMIN" ? "done" : "open";
  let failure: string | null = null;

  if (act === "renew") {
    // The holder asks the issuer again, as provisioning does (DCP): the
    // issuer delivers to the holder's IdentityHub asynchronously.
    try {
      // The context goes into an IdentityHub path the hub's service token
      // opens. It comes from the graph, not the caller, and is checked all
      // the same; a malformed DID fails here rather than as a 500.
      const context = holderContext(subjectDid ?? "");
      if (!isPlainId(context)) {
        throw new RenewalRefused(
          "the credential's subject DID names no plain participant context",
        );
      }
      const defs = await edcClient.issuer<
        { id?: string; credentialType?: string; format?: string }[]
      >(
        `/v1/participants/${ISSUER_CTX}/credentialdefinitions/query`,
        "POST",
        {},
      );
      const def = (Array.isArray(defs) ? defs : []).find(
        (d) => d.credentialType === credentialType,
      );
      if (!def?.id) {
        throw new RenewalRefused(
          `the issuer has no ${credentialType} definition`,
        );
      }
      await edcClient.identity(
        `/v1/participants/${context}/credentials/request`,
        "POST",
        {
          issuerDid: ISSUER_DID,
          credentials: [
            {
              id: def.id,
              type: credentialType,
              format: def.format || "VC1_0_JWT",
            },
          ],
        },
      );
    } catch (err) {
      status = "failed";
      // What the issuer or the identity hub said goes to the log and the
      // audit trail; the record and the answer get the hub's summary
      // (ADR-137).
      const said = err instanceof Error ? err.message : String(err);
      console.error("Credential renewal failed:", said);
      failure =
        err instanceof RenewalRefused
          ? err.message
          : connectorErrorSummary(err);
      await recordAdminEventAfter({
        event: "credential-renew",
        outcome: "failure",
        target: credentialId,
        detail: said.slice(0, 120),
        ...actor,
      });
    }
  }

  const record: CredentialActionRecord = {
    actionId: randomUUID(),
    credentialId,
    credentialType,
    action: act,
    status,
    reason,
    requestedBy: actor.actorId,
    requestedAt: now.toISOString(),
    until: act === "snooze" ? until : null,
    permitIds,
    assigneeRole: ACTION_ASSIGNEE[act],
    closedBy: status === "done" ? actor.actorId : null,
    closedAt: status === "done" ? now.toISOString() : null,
    resolution: failure,
  };
  await runQuery(
    `MATCH (vc:VerifiableCredential {credentialId: $credentialId})
     MERGE (a:CredentialAction {actionId: $r.actionId})
       ON CREATE SET a += $r
     MERGE (a)-[:CONCERNS]->(vc)`,
    { credentialId, r: record },
  );

  if (status === "failed") {
    return NextResponse.json(
      { error: `Renewal failed: ${failure}`, action: record },
      { status: 502 },
    );
  }
  return NextResponse.json({ action: record }, { status: 201 });
}
