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
import { getContext } from "@/lib/edc/participants";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { refuseNonPlainIds } from "@/lib/edc/path-id";
import { EXCHANGE_ROLES, refuseForeignContext } from "@/lib/edc/own-context";
import { connectorErrorSummary } from "@/lib/edc/caller-error";

export const dynamic = "force-dynamic";

interface VerifiableCredential {
  id?: string;
  type?: string[];
  issuer?: string;
  issuanceDate?: string;
  expirationDate?: string;
  credentialSubject?: Record<string, unknown>;
  credentialStatus?: { type: string; status: string };
}

/** Raw IH credential resource — the actual VC is nested deeper */
interface IHCredentialResource {
  id?: string;
  state?: number;
  verifiableCredential?: {
    credential?: {
      id?: string;
      type?: string[];
      issuer?: { id?: string };
      issuanceDate?: string;
      expirationDate?: string;
      credentialSubject?: Array<Record<string, unknown>>;
      credentialStatus?: Array<{ type?: string; statusPurpose?: string }>;
    };
  };
}

function toVC(r: IHCredentialResource): VerifiableCredential {
  const c = r.verifiableCredential?.credential;
  return {
    id: c?.id ?? r.id,
    type: c?.type,
    issuer: c?.issuer?.id,
    issuanceDate: c?.issuanceDate,
    expirationDate: c?.expirationDate,
    credentialSubject: c?.credentialSubject?.[0],
    credentialStatus: c?.credentialStatus?.[0]
      ? {
          type: c.credentialStatus[0].type ?? "",
          status: c.credentialStatus[0].statusPurpose ?? "",
        }
      : undefined,
  };
}

/**
 * GET /api/participants/[id]/credentials
 * Fetches the verifiable credentials IdentityHub holds for one participant.
 * The id is the control plane context id, which IdentityHub shares (ADR-078).
 * Answers a one-element list, the shape the settings page read when a CFM
 * tenant could have several participant profiles. A session reads its own
 * organisation's contexts, EDC_ADMIN any (ADR-129).
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(EXCHANGE_ROLES);
  if (isAuthError(auth)) return auth;

  const { id } = await params;
  // The id goes into a management and an IdentityHub path.
  const refused = refuseNonPlainIds({ id });
  if (refused) return refused;
  // The session's own context, or any for an operator (ADR-129).
  const foreign = await refuseForeignContext(auth.session, id);
  if (foreign) return foreign;

  try {
    const ctx = await getContext(id);
    const did = ctx.identity ? decodeURIComponent(ctx.identity) : undefined;
    const base = { profileId: id, participantContextId: id, did };

    try {
      const data = await edcClient.identity<IHCredentialResource[]>(
        `/v1/participants/${encodeURIComponent(id)}/credentials`,
      );
      const vcs = Array.isArray(data) ? data.map(toVC) : [];
      return NextResponse.json([{ ...base, credentials: vcs }]);
    } catch (err) {
      // The status for the page, the IdentityHub's own error in the log
      // (ADR-137).
      console.error("Failed to read credentials from the IdentityHub:", err);
      return NextResponse.json([
        { ...base, credentials: [], error: connectorErrorSummary(err) },
      ]);
    }
  } catch (err) {
    // The cause in a form a caller may read; the connector's own error, with
    // its path and body, stays in the log (ADR-137).
    console.error("Failed to get credentials:", err);
    return NextResponse.json(
      {
        error: "Failed to get credentials",
        detail: connectorErrorSummary(err),
      },
      { status: 502 },
    );
  }
}
