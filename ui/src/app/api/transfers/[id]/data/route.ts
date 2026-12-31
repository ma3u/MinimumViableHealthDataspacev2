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
import { EXCHANGE_ROLES, refuseForeignContext } from "@/lib/edc/own-context";
import { seesPatientIdentity } from "@/lib/patient-identity";
import { connectorErrorSummary } from "@/lib/edc/caller-error";
import {
  isPlainId,
  pseudonymiseFhir,
  pullTransferData,
  TransferDataError,
} from "@/lib/transfer-data";
import { refuseWithoutPermit } from "@/lib/transfer-permit";

export const dynamic = "force-dynamic";

/**
 * GET /api/transfers/[id]/data?participantId=<consumer ctx> — the data a
 * STARTED HttpData-PULL transfer gives access to (#876).
 *
 * A transfer stays STARTED while its access is open; nothing on the transfer
 * page read the data, so every real transfer showed "in progress" for good.
 * This asks the consumer's siglet for the flow's token and calls the
 * provider's data plane with it (lib/transfer-data.ts). The token stays on the
 * server. Patient resources come back pseudonymised for roles that do not see
 * identity (#475). The data permit the transfer runs under is checked again
 * first, every time (lib/transfer-permit.ts, ADR-137).
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(EXCHANGE_ROLES);
  if (isAuthError(auth)) return auth;

  const { id } = await params;
  const participantId = req.nextUrl.searchParams.get("participantId") || "";
  if (!isPlainId(participantId) || !isPlainId(id)) {
    return NextResponse.json(
      { error: "participantId and a transfer id are required" },
      { status: 400 },
    );
  }
  // The session's own context, or any for an operator (ADR-129).
  const foreign = await refuseForeignContext(auth.session, participantId);
  if (foreign) return foreign;

  let transfer: Record<string, unknown>;
  try {
    transfer = await edcClient.management<Record<string, unknown>>(
      `/v5/participants/${participantId}/transferprocesses/${id}`,
    );
  } catch (err) {
    console.error(`Transfer ${id} not readable:`, err);
    return NextResponse.json(
      { error: "Not found", detail: "The connector has no such transfer" },
      { status: 404 },
    );
  }

  const state = String(transfer.state ?? "");
  if (state !== "STARTED") {
    return NextResponse.json(
      {
        error: `The transfer is ${state || "in no known state"}, not STARTED`,
        state,
      },
      { status: 409 },
    );
  }

  // The permit still covers this transfer, for whom the session acts for.
  const noPermit = await refuseWithoutPermit({
    req,
    session: auth.session,
    participantId,
    transferId: id,
    transfer,
  });
  if (noPermit) return noPermit;

  try {
    const pulled = await pullTransferData(participantId, id, transfer);
    const data = seesPatientIdentity(auth.session.roles)
      ? pulled.data
      : pseudonymiseFhir(pulled.data);
    return NextResponse.json({
      transferId: id,
      assetId: transfer.assetId ?? "",
      contractId: transfer.contractId ?? "",
      contentType: pulled.contentType,
      bytes: pulled.bytes,
      truncated: pulled.truncated,
      fetchedAt: new Date().toISOString(),
      data,
    });
  } catch (err) {
    const step = err instanceof TransferDataError ? err.step : "data";
    const expired = err instanceof TransferDataError && err.expired;
    // The full error names internal hosts; it goes to the log only.
    const detail = connectorErrorSummary(err);
    console.error(`Pulling the data of transfer ${id} failed at ${step}:`, err);
    return NextResponse.json(
      { error: "Failed to fetch the transfer's data", step, detail, expired },
      { status: 502 },
    );
  }
}
