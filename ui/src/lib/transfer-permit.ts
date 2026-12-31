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
import type { AuthSession } from "@/lib/auth-guard";
import { recordDspEventAfter } from "@/lib/dsp-audit";
import { edcClient } from "@/lib/edc";
import { organisationActingAs } from "@/lib/edc/own-context";
import { isPlainId } from "@/lib/edc/path-id";
import { runQuery } from "@/lib/neo4j";
import {
  PERMIT_ARTICLE,
  checkPermit,
  datasetsOfAsset,
  findPermits,
  type PermitCheck,
} from "@/lib/permit-gate";
import { parseGraphTime } from "@/lib/permits";
import { loadTestId } from "@/lib/proxy";

/**
 * The data permit of a transfer, checked again before its data leaves
 * (ADR-137).
 *
 * POST /api/transfers checks the permit when a transfer starts (Regulation
 * (EU) 2025/327, Art. 61(1)). A STARTED pull transfer then gives access for as
 * long as the provider keeps it open, while the access body may revoke the
 * permit (Art. 63(3)) or let it run out. So GET /api/transfers/[id]/data and
 * POST /api/transfers/[id]/import ask again, every time, before any data
 * leaves:
 *
 * - The start recorded which permit the transfer runs under and for which
 *   consumer (`recordPermittedTransfer()`, a DataTransfer node). That permit
 *   must still be approved and unexpired, and the consumer the session acts
 *   for must be the one it was recorded for. Another valid permit the consumer
 *   holds does not stand in for it.
 * - A transfer the hub did not start, or whose record was lost, gets the
 *   check the start would have made, for the consumer the session acts for.
 *   As at the start, a dataset link a holder made counts only for that
 *   holder's offers, and a seeded one only for the organisations it names
 *   (ADR-130, `linkCountsFor()`), so the provider the transfer's agreement
 *   names is read when the asset has such a link.
 */

interface TransferRecord {
  consumerDid: string | null;
  permitId: string | null;
}

/** What the start recorded for this transfer, or null when nothing names a permit. */
async function recordedTransfer(
  transferId: string,
): Promise<TransferRecord | null> {
  const rows = await runQuery<TransferRecord>(
    `MATCH (t:DataTransfer {id: $transferId})
     RETURN t.consumerDid AS consumerDid, t.permitId AS permitId
     LIMIT 1`,
    { transferId },
  );
  const row = rows[0];
  return row?.permitId ? row : null;
}

const day = (value: string | null | undefined) => (value ?? "").slice(0, 10);

/**
 * Whether the permit a transfer runs under still covers it, for this
 * consumer. Throws when the permit register cannot be read, so the caller
 * refuses rather than lets data leave unchecked.
 */
export async function recheckTransferPermit(input: {
  transferId: string;
  consumerDid: string | null;
  assetId: string;
  /**
   * Who provides the asset, as the transfer's agreement names it. Asked only
   * for a transfer the hub has no record of, and only when one of the asset's
   * links counts for some providers and not for others.
   */
  provider?: () => Promise<string | null>;
  now?: Date;
}): Promise<PermitCheck> {
  const base: Omit<PermitCheck, "allowed" | "reason"> = {
    consumerDid: input.consumerDid,
    permitId: null,
    datasetId: null,
    datasetMatched: false,
    validUntil: null,
    purpose: null,
    article: PERMIT_ARTICLE,
  };
  if (!input.consumerDid) {
    return {
      ...base,
      allowed: false,
      reason:
        "The consumer of this transfer could not be identified, so no data permit can be verified.",
    };
  }
  const recorded = await recordedTransfer(input.transferId);
  if (!recorded) {
    // A link that names neither a holder nor the organisations it is for
    // counts for any provider, so the agreement is read only when one does.
    const providerMatters =
      input.provider !== undefined &&
      (await datasetsOfAsset(input.assetId)).some(
        (link) => link.linkedBy || link.providedBy?.length,
      );
    return checkPermit({
      consumerDid: input.consumerDid,
      assetId: input.assetId,
      provider:
        providerMatters && input.provider ? await input.provider() : null,
      now: input.now,
    });
  }
  const permitId = recorded.permitId as string;
  if (recorded.consumerDid !== input.consumerDid) {
    return {
      ...base,
      allowed: false,
      permitId,
      reason: `This transfer was started under data permit ${permitId} for another consumer.`,
    };
  }
  const permit = (await findPermits(input.consumerDid)).find(
    (r) => r.permitId === permitId,
  );
  if (!permit) {
    return {
      ...base,
      allowed: false,
      permitId,
      reason: `Data permit ${permitId}, under which this transfer was started, is not one ${input.consumerDid} holds.`,
    };
  }
  if (permit.status !== "APPROVED") {
    return {
      ...base,
      allowed: false,
      permitId,
      reason:
        permit.status === "REVOKED"
          ? `Data permit ${permitId} was revoked on ${day(
              permit.revokedAt,
            )} (Art. 63(3))${
              permit.revocationReason ? `: ${permit.revocationReason}` : ""
            }. The transfer ran under it.`
          : `Data permit ${permitId}, under which this transfer was started, is no longer approved.`,
    };
  }
  const until = parseGraphTime(permit.validUntil);
  if (until !== null && until < (input.now ?? new Date()).getTime()) {
    return {
      ...base,
      allowed: false,
      permitId,
      validUntil: permit.validUntil,
      reason: `Data permit ${permitId} expired on ${day(permit.validUntil)}.`,
    };
  }
  return {
    ...base,
    allowed: true,
    permitId,
    datasetId: permit.datasetId,
    validUntil: permit.validUntil,
    purpose: permit.purpose,
    issuedAt: permit.issuedAt ?? null,
    namedPersons: permit.namedPersons ?? null,
    reason: `Still covered by data permit ${permitId}.`,
  };
}

/**
 * Who provides a transfer's asset. An EDC 1.0 transfer process names no
 * counterparty; its agreement does, as POST /api/transfers reads it. Null when
 * neither can be read: then the links count as for an agreement that names
 * no provider.
 */
async function providerOfTransfer(
  participantId: string,
  transfer: Record<string, unknown>,
): Promise<string | null> {
  const named = transfer.counterPartyId;
  if (typeof named === "string" && named) return named;
  const agreementId = transfer.contractId;
  // Both go into a connector path: the context from the caller, the
  // agreement id from the connector's answer.
  if (!isPlainId(participantId) || !isPlainId(agreementId)) return null;
  try {
    const agreement = await edcClient.management<Record<string, unknown>>(
      `/v5/participants/${participantId}/contractagreements/${agreementId}`,
    );
    const provider = agreement?.providerId ?? agreement?.["edc:providerId"];
    return typeof provider === "string" && provider ? provider : null;
  } catch (err) {
    console.error("The transfer's agreement could not be read:", err);
    return null;
  }
}

/**
 * The answer that stops a transfer's data from leaving, or null when its
 * permit still holds for the organisation the session acts for in this
 * context. A refusal goes on the DSP audit trail, as a refused start does.
 */
export async function refuseWithoutPermit(input: {
  req: Request;
  session: AuthSession;
  participantId: string;
  transferId: string;
  transfer: Record<string, unknown>;
}): Promise<NextResponse | null> {
  const assetId = String(input.transfer.assetId ?? "");
  const audited = {
    process: "transfer-process" as const,
    event: "refused",
    outcome: "refused" as const,
    loadTest: loadTestId(input.req),
    processId: input.transferId,
    agreementId: String(input.transfer.contractId ?? "") || undefined,
    assetId: assetId || undefined,
    participantContext: input.participantId,
  };
  let check: PermitCheck;
  try {
    check = await recheckTransferPermit({
      transferId: input.transferId,
      consumerDid: await organisationActingAs(
        input.session,
        input.participantId,
      ),
      assetId,
      provider: () => providerOfTransfer(input.participantId, input.transfer),
    });
  } catch (err) {
    console.error("The permit register could not be read:", err);
    await recordDspEventAfter({
      ...audited,
      reason: "data permit register unreachable",
    });
    return NextResponse.json(
      {
        error:
          "The data permit register is unreachable; no data leaves a transfer without it",
        article: PERMIT_ARTICLE,
      },
      { status: 503 },
    );
  }
  if (check.allowed) return null;
  await recordDspEventAfter({
    ...audited,
    consumerId: check.consumerDid ?? undefined,
    permitId: check.permitId ?? undefined,
    reason: check.reason,
  });
  return NextResponse.json(
    {
      error: "No data permit covers this transfer any more",
      reason: check.reason,
      article: check.article,
      permitId: check.permitId,
    },
    { status: 403 },
  );
}
