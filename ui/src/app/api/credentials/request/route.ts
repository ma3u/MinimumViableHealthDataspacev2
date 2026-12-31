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
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { refuseNonPlainIds } from "@/lib/edc/path-id";
import { EXCHANGE_ROLES, refuseForeignContext } from "@/lib/edc/own-context";
import { connectorErrorSummary } from "@/lib/edc/caller-error";
import { SELF_REQUESTED } from "@/lib/credential-actions";

export const dynamic = "force-dynamic";

const ISSUER_DID =
  process.env.EDC_ISSUER_DID || "did:web:issuerservice%3A10016:issuer";
const ISSUER_CTX = process.env.EDC_ISSUER_CTX || "issuer";

interface CredentialDefinition {
  id?: string;
  credentialType?: string;
  type?: string;
  format?: string;
}

/**
 * POST /api/credentials/request — Request issuance of a Verifiable Credential.
 *
 * Body: { participantContextId, credentialType }
 *
 * The participant's IdentityHub asks the issuer for the credential over DCP,
 * as provisioning does for the MembershipCredential (lib/edc/provision.ts);
 * the issuer delivers it to that IdentityHub a few seconds later. The context
 * is the session's own, or any for an operator (ADR-129), and only the
 * credentials in SELF_REQUESTED are requested (ADR-137). The issuer's credential
 * definitions are registered under its own participant context.
 *
 * @see https://eclipse-edc.github.io/IdentityHub/openapi/issuer-admin-api/1.3.0/issuer-admin-api.yaml
 */
export async function POST(req: NextRequest) {
  const auth = await requireAuth(EXCHANGE_ROLES);
  if (isAuthError(auth)) return auth;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const { participantContextId, credentialType } = body ?? {};

  if (!participantContextId || !credentialType) {
    return NextResponse.json(
      {
        error: "participantContextId and credentialType are required",
      },
      { status: 400 },
    );
  }
  if (
    typeof credentialType !== "string" ||
    !SELF_REQUESTED.includes(credentialType)
  ) {
    return NextResponse.json(
      {
        error: `A participant requests only ${SELF_REQUESTED.join(
          " or ",
        )}; other credentials are issued after an assessment`,
      },
      { status: 400 },
    );
  }
  // The context goes into an IdentityHub path the hub's service token opens.
  const context = participantContextId as string;
  const refused = refuseNonPlainIds({ participantContextId: context });
  if (refused) return refused;
  // The session's own context, or any for an operator (ADR-129).
  const foreign = await refuseForeignContext(auth.session, context);
  if (foreign) return foreign;

  try {
    const credDefs = await edcClient.issuer<CredentialDefinition[]>(
      `/v1/participants/${ISSUER_CTX}/credentialdefinitions/query`,
      "POST",
      {}, // empty QuerySpec → return all
    );
    const defs = Array.isArray(credDefs) ? credDefs : [];
    const matchingDef = defs.find(
      (d) => d.credentialType === credentialType || d.type === credentialType,
    );

    if (!matchingDef?.id) {
      return NextResponse.json(
        {
          error: `No credential definition found for type: ${credentialType}`,
          availableTypes: defs.map((d) => d.credentialType || d.type),
        },
        { status: 404 },
      );
    }

    try {
      await edcClient.identity(
        `/v1/participants/${context}/credentials/request`,
        "POST",
        {
          issuerDid: ISSUER_DID,
          credentials: [
            {
              id: matchingDef.id,
              type: credentialType,
              format: matchingDef.format || "VC1_0_JWT",
            },
          ],
        },
      );
    } catch (err) {
      // A 2xx whose body is the bare holderPid, not JSON, is a success.
      if (!(err instanceof SyntaxError)) throw err;
    }

    return NextResponse.json({
      status: "credential_request_submitted",
      credentialType,
      participantContextId: context,
      definitionId: matchingDef.id,
      message:
        "The participant's IdentityHub asked the issuer for the credential. The issuer delivers it over DCP within a few seconds.",
    });
  } catch (err) {
    console.error("Failed to request credential:", err);
    return NextResponse.json(
      {
        error: "Failed to request credential issuance",
        detail: connectorErrorSummary(err),
      },
      { status: 502 },
    );
  }
}
