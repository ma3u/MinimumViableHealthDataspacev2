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
import { requireAuth, isAuthError, type AuthSession } from "@/lib/auth-guard";
import { edcClient, EDC_CONTEXT } from "@/lib/edc";
import { identityOfContext } from "@/lib/edc/context-lookup";
import { listDemo } from "@/lib/demo-records";
import { userToParticipantId } from "@/lib/odrl-engine";
import { checkPermit, didFromCounterParty } from "@/lib/permit-gate";
import { isPlainId } from "@/lib/edc/path-id";
import {
  candidateFromAgreement,
  judgeAgreement,
  toDeclined,
  toReusable,
  type DeclinedAgreement,
  type PermitAnswer,
  type ReusableAgreement,
  type ReuseAnswer,
  type ReuseCandidate,
} from "@/lib/agreement-reuse";

export const dynamic = "force-dynamic";

/** The newest agreements looked at; an older one is negotiated anew. */
const CANDIDATES = 10;
/** Negotiation look-ups per request, one per candidate that passed the rules. */
const NEGOTIATION_LOOKUPS = 3;

const DID = /^did:[a-z0-9]+:[A-Za-z0-9._:%~/-]{1,500}$/;
const FINGERPRINT = /^[0-9a-f]{16}$/;

function bad(error: string): NextResponse {
  return NextResponse.json({ error }, { status: 400 });
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The participant the agreement serves, whose data permit counts: the same
 * one POST /api/transfers checks. A data user acts for itself; otherwise a
 * connector agreement serves the participant context that holds it, and a
 * demo record the signed-in caller.
 */
async function consumerFor(
  session: AuthSession,
  participantId: string,
  source: ReuseCandidate["source"],
): Promise<string | null> {
  const roles = session.roles ?? [];
  const user = session.user;
  const callerDid = user
    ? userToParticipantId(user.email ?? user.name ?? user.id, roles)
    : null;
  if (roles.includes("DATA_USER") && callerDid) return callerDid;
  if (source === "controlplane") {
    try {
      const identity = await identityOfContext(participantId);
      if (identity) {
        const slug = decodeURIComponent(identity).split(":").pop() ?? "";
        const did = didFromCounterParty(slug) ?? didFromCounterParty(identity);
        if (did) return did;
      }
    } catch {
      // The connector did not answer; the caller's own DID is all there is.
    }
  }
  return callerDid && !callerDid.startsWith("did:web:unknown:")
    ? callerDid
    : null;
}

async function permitFor(
  consumerDid: string | null,
  assetId: string,
): Promise<PermitAnswer> {
  try {
    const check = await checkPermit({ consumerDid, assetId });
    if (!check.allowed || !check.permitId) {
      return { state: "refused", reason: check.reason };
    }
    return {
      state: "allowed",
      permit: {
        permitId: check.permitId,
        purpose: check.purpose,
        validUntil: check.validUntil,
        issuedAt: check.issuedAt ?? null,
        datasetId: check.datasetId,
        datasetMatched: check.datasetMatched,
      },
    };
  } catch (err) {
    return { state: "unreachable", reason: message(err) };
  }
}

function criterion(operandLeft: string, operandRight: string) {
  return { "@type": "Criterion", operandLeft, operator: "=", operandRight };
}

/** The connector's agreements for this asset from this provider, newest first. */
async function connectorCandidates(
  participantId: string,
  assetId: string,
  providerDid: string,
): Promise<ReuseCandidate[]> {
  const rows = await edcClient.management<unknown>(
    `/v5/participants/${participantId}/contractagreements/request`,
    "POST",
    {
      "@context": [EDC_CONTEXT],
      "@type": "QuerySpec",
      // EDC 1.0 refuses a criterion without its @type (400, ValidationFailure).
      filterExpression: [
        criterion("assetId", assetId),
        criterion("providerId", providerDid),
      ],
      sortField: "contractSigningDate",
      sortOrder: "DESC",
      limit: CANDIDATES,
      offset: 0,
    },
  );
  return (Array.isArray(rows) ? rows : [])
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map(candidateFromAgreement)
    .filter(
      // Its own agreements as provider are not the consumer's to use.
      (c) =>
        c.agreementId &&
        c.assetId === assetId &&
        c.providerId === providerDid &&
        c.consumerId !== c.providerId,
    );
}

/** The negotiations this demonstrator recorded without a connector. */
async function demoCandidates(
  participantId: string,
  assetId: string,
  providers: string[],
): Promise<ReuseCandidate[]> {
  return (await listDemo("negotiation", participantId))
    .filter(
      (n) =>
        n.state === "FINALIZED" &&
        n.assetId === assetId &&
        typeof n.contractAgreementId === "string" &&
        providers.includes(String(n.counterPartyId ?? "")),
    )
    .map((n) => ({
      agreementId: String(n.contractAgreementId),
      negotiationId: n["@id"],
      assetId,
      providerId: providers[0],
      consumerId: "",
      counterPartyAddress: String(n.counterPartyAddress ?? ""),
      signedAtMs: Number(n.createdAt ?? 0),
      policy:
        n.policy && typeof n.policy === "object" && !Array.isArray(n.policy)
          ? (n.policy as Record<string, unknown>)
          : null,
      retired: false,
      source: "demo" as const,
    }));
}

/**
 * The negotiation that produced a connector agreement: FINALIZED, or the
 * agreement is not used. Its id and the provider's address are what the
 * transfer needs.
 */
async function finalizedNegotiation(
  participantId: string,
  agreementId: string,
): Promise<{ id: string; address: string } | null> {
  // The provider names the agreement in the negotiation (DSP), so its id is
  // checked like a caller's before it goes into the management path.
  if (!isPlainId(agreementId)) return null;
  try {
    const n = await edcClient.management<Record<string, unknown>>(
      `/v5/participants/${participantId}/contractagreements/${encodeURIComponent(
        agreementId,
      )}/negotiation`,
    );
    const state = String(n?.state ?? n?.["edc:state"] ?? "");
    if (state !== "FINALIZED") return null;
    return {
      id: String(n["@id"] ?? ""),
      address: String(n.counterPartyAddress ?? ""),
    };
  } catch {
    return null;
  }
}

/**
 * GET /api/agreements/reusable?participantId=&assetId=&providerDid=
 *   [&providerId=<provider context id>][&offerTerms=<termsFingerprint>]
 *
 * The agreement this consumer context may use for the offer instead of
 * negotiating again, or why its newest one may not (lib/agreement-reuse.ts).
 * Never an error for "none": `{ reusable: null, declined: null }`, and the
 * page negotiates as before. The permit gate still runs on the transfer.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await requireAuth();
  if (isAuthError(auth)) return auth;

  const q = req.nextUrl.searchParams;
  const participantId = q.get("participantId") ?? "";
  const assetId = q.get("assetId") ?? "";
  const providerDid = q.get("providerDid") ?? "";
  const providerId = q.get("providerId") ?? "";
  const offerTerms = q.get("offerTerms");

  if (!participantId || !assetId || !providerDid) {
    return bad("participantId, assetId and providerDid are required");
  }
  if (!isPlainId(participantId) || !isPlainId(assetId)) {
    return bad("participantId and assetId must be plain ids");
  }
  if (!DID.test(providerDid)) return bad("providerDid must be a DID");
  if (providerId && !isPlainId(providerId)) {
    return bad("providerId must be a plain id");
  }
  if (offerTerms !== null && !FINGERPRINT.test(offerTerms)) {
    return bad("offerTerms must be the 16 hex digits termsFingerprint() gives");
  }

  let upstreamError: string | undefined;
  let candidates: ReuseCandidate[] = [];
  try {
    candidates = await connectorCandidates(participantId, assetId, providerDid);
  } catch (err) {
    upstreamError = message(err);
  }
  candidates = candidates.concat(
    await demoCandidates(
      participantId,
      assetId,
      [providerDid, providerId].filter(Boolean),
    ),
  );

  const now = Date.now();
  const permits = new Map<string, Promise<PermitAnswer>>();
  const permitOf = async (c: ReuseCandidate) => {
    const consumer = await consumerFor(auth.session, participantId, c.source);
    const key = consumer ?? "";
    if (!permits.has(key)) permits.set(key, permitFor(consumer, assetId));
    return permits.get(key) as Promise<PermitAnswer>;
  };

  let reusable: ReusableAgreement | null = null;
  let declined: DeclinedAgreement | null = null;
  let lookups = 0;
  for (const c of candidates) {
    const permit = await permitOf(c);
    const verdict = judgeAgreement(c, { now, offerTerms, permit });
    if (!verdict.ok) {
      declined ??= toDeclined(c, verdict);
      continue;
    }
    if (c.source === "controlplane") {
      if (lookups >= NEGOTIATION_LOOKUPS) break;
      lookups += 1;
      const negotiation = await finalizedNegotiation(
        participantId,
        c.agreementId,
      );
      if (!negotiation) {
        declined ??= toDeclined(c, {
          ok: false,
          code: "not-finalized",
          reason:
            "The negotiation that produced this agreement is not FINALIZED, or the connector did not say.",
        });
        continue;
      }
      c.negotiationId = negotiation.id;
      c.counterPartyAddress = negotiation.address;
    }
    if (permit.state === "allowed") reusable = toReusable(c, permit.permit);
    break;
  }

  const answer: ReuseAnswer = {
    reusable,
    declined: reusable ? null : declined,
    ...(upstreamError ? { upstreamError } : {}),
  };
  return NextResponse.json(answer);
}
