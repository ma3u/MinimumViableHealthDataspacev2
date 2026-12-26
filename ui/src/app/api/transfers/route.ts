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
import { DSP_PROTOCOL } from "@/lib/dsp-protocol";
import { edcClient, EDC_CONTEXT, newestFirstQuery } from "@/lib/edc";
import { requireAuth, isAuthError, type AuthSession } from "@/lib/auth-guard";
import { refuseNonPlainIds } from "@/lib/edc/path-id";
import { recordDemo, listDemo, DemoRecord } from "@/lib/demo-records";
import {
  auditCallbackAddresses,
  auditUnavailableResponse,
  recordDspEvent,
  recordDspEventAfter,
} from "@/lib/dsp-audit";
import { userToParticipantId } from "@/lib/odrl-engine";
import { loadTestId } from "@/lib/proxy";
import { pageFrom } from "@/lib/list-page";
import { identityOfContext } from "@/lib/edc/context-lookup";
import { forgetTransferPages, keptTransferPage } from "@/lib/edc/kept-reads";
import { tagRows } from "@/lib/row-provenance";
import {
  PERMIT_ARTICLE,
  checkPermit,
  didFromCounterParty,
  recordPermittedTransfer,
  type PermitCheck,
} from "@/lib/permit-gate";
import { promises as fs } from "fs";
import path from "path";

export const dynamic = "force-dynamic";

/** Load demo transfers from the bundled mock JSON file. */
async function loadMockTransfers(): Promise<unknown[]> {
  try {
    const mockPath = path.join(
      process.cwd(),
      "public",
      "mock",
      "transfers.json",
    );
    const raw = await fs.readFile(mockPath, "utf-8");
    return JSON.parse(raw) as unknown[];
  } catch {
    return [];
  }
}

/**
 * Load the bundled demo negotiations, whose agreements the transfer page offers.
 */
async function loadMockNegotiations(): Promise<unknown[]> {
  try {
    const raw = await fs.readFile(
      path.join(process.cwd(), "public", "mock", "negotiations.json"),
      "utf-8",
    );
    return JSON.parse(raw) as unknown[];
  } catch {
    return [];
  }
}

/**
 * GET /api/transfers?participantId=<id>[&limit=<n>&offset=<n>]: one page of
 * the participant's transfers, newest first; `limit` 50 unless asked, at
 * most 200 (lib/list-page.ts). The control plane's rows are merged with the
 * demo and mock rows, which only the first page (offset 0) carries. The
 * control plane's page is kept for a few seconds per participant and page
 * (lib/edc/kept-reads.ts); the demo and mock rows are read on every call.
 * POST /api/transfers: initiate a data transfer. Once the control plane has
 * been asked, the participant's kept pages are dropped, the task list's
 * included, so the list the transfer page reads right after it shows the
 * new transfer.
 */

export async function GET(req: NextRequest) {
  const auth = await requireAuth();
  if (isAuthError(auth)) return auth;

  const participantId = req.nextUrl.searchParams.get("participantId");

  if (!participantId) {
    return NextResponse.json(
      { error: "participantId query parameter is required" },
      { status: 400 },
    );
  }
  // The id goes into a management path the hub's service token opens.
  const refused = refuseNonPlainIds({ participantId });
  if (refused) return refused;

  // The page that has just started a transfer asks for a list that shows it.
  // The replica that answers may keep an older one from before (ADR-126).
  if (req.nextUrl.searchParams.get("fresh") === "1") {
    forgetTransferPages(participantId);
  }

  const page = pageFrom(req.nextUrl.searchParams);
  if ("error" in page) {
    return NextResponse.json({ error: page.error }, { status: 400 });
  }

  let realTransfers: unknown[] = [];
  try {
    realTransfers = await keptTransferPage(participantId, page, async () => {
      const rows = await edcClient.management<unknown[]>(
        `/v5/participants/${participantId}/transferprocesses/request`,
        "POST",
        newestFirstQuery(page.limit, page.offset),
      );
      return Array.isArray(rows) ? rows : [];
    });
  } catch (err) {
    console.warn(
      "Controlplane transfer list unavailable, using demo data:",
      err,
    );
  }

  // Transfers the hub recorded because the connector could not take them
  // (see lib/demo-records.ts). They come first: the page refetches this list
  // right after starting a transfer, and a row that vanishes on the refetch
  // looks like a failure.
  // Only the first page carries them, so a later page does not repeat them.
  const firstPage = page.offset === 0;
  const demoTransfers = firstPage
    ? await listDemo("transfer", participantId)
    : [];

  // Merge with demo transfers so the FHIR viewer is always demonstrable
  const mockTransfers = firstPage ? await loadMockTransfers() : [];
  const realIds = new Set(
    realTransfers.map((t) => (t as Record<string, unknown>)["@id"]),
  );
  const taken = new Set([...realIds, ...demoTransfers.map((d) => d["@id"])]);
  const deduped = mockTransfers.filter(
    (m) => !taken.has((m as Record<string, unknown>)["@id"]),
  );
  // See #358 and lib/row-provenance.ts: the list merges three sources, the
  // detail route asks only the control plane, so every row says which it is.
  const merged = [
    ...tagRows(demoTransfers, "demo"),
    ...tagRows(realTransfers, "controlplane"),
    ...tagRows(deduped, "mock"),
  ];

  return NextResponse.json(merged);
}

/** Mock agreement IDs follow pattern: agreement-fhir-<type>-<NNN> */
const MOCK_AGREEMENT_RE = /^agreement-fhir-[\w-]+-\d{3}$/;

/**
 * True for a contract id the demonstrator minted itself, which therefore cannot
 * exist in any connector: the synthetic agreements of the bundled fixtures, and
 * the `demo-agreement:` ids that `POST /api/negotiations` records when the offer
 * came from the demo catalogue rather than from a live DSP request (issue #25).
 */
function isInventedContractId(contractId: string): boolean {
  return (
    contractId.startsWith("demo-agreement:") ||
    MOCK_AGREEMENT_RE.test(contractId)
  );
}

/**
 * True for an agreement that is only known from `public/mock/negotiations.json`.
 *
 * Two of those agreements are plain UUIDs left over from a seeded run, so their
 * shape tells us nothing, and they are the first two rows the transfer page
 * shows. "Start Transfer" on either of them sent a contract the connector has
 * never heard of and printed the raw 502, which is the same dead end one step
 * further down the walkthrough. Checked only after the connector has refused
 * the transfer, so a genuinely live agreement is never diverted.
 */
async function isFixtureAgreement(contractId: string): Promise<boolean> {
  return Boolean(await fixtureNegotiation(contractId));
}

/** The bundled demo negotiation that ended in this agreement, if one did. */
async function fixtureNegotiation(
  contractId: string,
): Promise<Record<string, unknown> | undefined> {
  return ((await loadMockNegotiations()) as Record<string, unknown>[]).find(
    (r) =>
      r.contractAgreementId === contractId ||
      r["edc:contractAgreementId"] === contractId,
  );
}

/**
 * The asset a connector agreement releases, which decides the data permit the
 * transfer needs (ADR-129). The connector transfers what the agreement names,
 * whatever asset the request does, so the caller's word is not taken for it.
 * For an agreement only the fixtures know, the asset they name. Throws when
 * neither knows it: a transfer whose data is unknown is not started.
 */
async function assetOfAgreement(
  participantId: string,
  contractId: string,
): Promise<string> {
  try {
    const agreement = await edcClient.management<Record<string, unknown>>(
      `/v5/participants/${participantId}/contractagreements/${contractId}`,
    );
    const asset = agreement?.assetId ?? agreement?.["edc:assetId"];
    if (typeof asset === "string" && asset) return asset;
    throw new Error("The contract agreement names no asset");
  } catch (err) {
    const asset = (await fixtureNegotiation(contractId))?.assetId;
    if (typeof asset === "string" && asset) return asset;
    throw err;
  }
}

/**
 * The graph DID of a participant context, from the identity the connector
 * holds for it ("did:web:identityhub%3A7083:pharmaco" is PharmaCo's). Null
 * when the connector does not answer, has no such context, or names a
 * participant the graph does not know.
 */
async function participantContextDid(
  participantId: string,
): Promise<string | null> {
  try {
    // The kept list (lib/edc/context-lookup.ts): a context's identity does
    // not change between transfers, and this ran on every live one.
    const identity = await identityOfContext(participantId);
    if (!identity) return null;
    // The host differs per deployment; the slug at the end names the
    // participant on all of them.
    const slug = decodeURIComponent(identity).split(":").pop() ?? "";
    return didFromCounterParty(slug) ?? didFromCounterParty(identity);
  } catch {
    return null;
  }
}

/**
 * The consumer a transfer serves, whose data permit the gate checks. A data
 * user transfers for itself. A data holder transfers for the counterparty of
 * the agreement, which the demo records and the fixtures name. On a connector
 * agreement the participant context that starts the transfer is the consumer,
 * whoever is signed in: an operator acting as PharmaCo transfers under
 * PharmaCo's permit, not under the one its login maps to. A caller may also
 * name the consumer outright. Null when none of that resolves, and the gate
 * then refuses, because a permit cannot be verified for nobody.
 */
async function consumerForTransfer(
  session: AuthSession | undefined,
  body: Record<string, unknown>,
  participantId: string,
  contractId: string,
): Promise<string | null> {
  if (typeof body.consumerDid === "string" && body.consumerDid.trim()) {
    return body.consumerDid.trim();
  }
  const roles = session?.roles ?? [];
  const user = session?.user;
  const callerDid = user
    ? userToParticipantId(user.email ?? user.name ?? user.id, roles)
    : null;
  if (roles.includes("DATA_USER") && callerDid) return callerDid;

  const recorded = (await listDemo("negotiation", participantId)).find(
    (n) => n.contractAgreementId === contractId,
  );
  const agreement = recorded ?? (await fixtureNegotiation(contractId));
  if (agreement) {
    // A negotiation the caller ran as consumer, or one this demonstrator
    // recorded for the caller (always the consumer side), names the caller.
    if (
      (agreement.type === "CONSUMER" || agreement.demo === true) &&
      callerDid
    ) {
      return callerDid;
    }
    const did = didFromCounterParty(
      agreement.counterPartyId as string | undefined,
    );
    if (did) return did;
  } else if (!isInventedContractId(contractId)) {
    // A minted contract never reached a connector, so it is not asked.
    const did = await participantContextDid(participantId);
    if (did) return did;
  }
  // A test session's did:web:ci.test:<persona> is kept: the transfer then
  // says it was a test, where an unknown login names nobody.
  return callerDid && !callerDid.startsWith("did:web:unknown:")
    ? callerDid
    : null;
}

/** The transfer process recorded for a contract no connector can act on. */
function buildDemoTransfer(
  contractId: string,
  assetId: string,
  transferType: string,
  counterPartyAddress: string,
  demoReason: string,
  upstreamError?: string,
): DemoRecord {
  return {
    "@type": "TransferProcess",
    // One id per contract, so starting the same transfer twice replaces the row
    // instead of stacking duplicates. The contract's own demo- prefix is dropped
    // rather than nested, which would read as demo-transfer:demo-agreement:x.
    "@id": `demo-transfer:${contractId.replace(/^demo-agreement:/, "")}`,
    state: "STARTED",
    stateTimestamp: Date.now(),
    type: "CONSUMER",
    contractId,
    assetId,
    transferType,
    counterPartyAddress,
    demo: true,
    demoReason,
    ...(upstreamError ? { upstreamError } : {}),
  };
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth();
  if (isAuthError(auth)) return auth;

  try {
    const body = await req.json();
    const {
      participantId,
      contractId,
      counterPartyAddress,
      assetId,
      transferType,
    } = body;

    if (!participantId || !contractId || !counterPartyAddress) {
      return NextResponse.json(
        {
          error:
            "participantId, contractId, and counterPartyAddress are required",
        },
        { status: 400 },
      );
    }
    const refused = refuseNonPlainIds({ participantId });
    if (refused) return refused;

    const resolvedType = transferType || "HttpData-PULL";

    // What the transfer releases. A contract the demonstrator minted is in no
    // connector, and its transfer serves the asset named here.
    let asset = typeof assetId === "string" ? assetId : "";
    if (!isInventedContractId(contractId)) {
      const notPlain = refuseNonPlainIds({ contractId });
      if (notPlain) return notPlain;
      try {
        asset = await assetOfAgreement(participantId, contractId);
      } catch (err) {
        await recordDspEventAfter({
          process: "transfer-process",
          event: "failed",
          outcome: "failure",
          loadTest: loadTestId(req),
          agreementId: contractId,
          assetId: asset || undefined,
          participantContext: participantId,
          reason: `contract agreement not readable: ${
            err instanceof Error ? err.message : String(err)
          }`,
        });
        throw err;
      }
    }

    // The data permit gate (Regulation (EU) 2025/327, Art. 61(1)): a data user
    // may access data for secondary use only under a permit the access body
    // issued (Art. 68). Whichever path below would carry the transfer, none
    // starts without one. This is what makes step 4b of the journey a gate
    // rather than a status word. Issue #206, M3.
    let permit: PermitCheck;
    try {
      const consumerDid = await consumerForTransfer(
        auth.session,
        body as Record<string, unknown>,
        participantId,
        contractId,
      );
      permit = await checkPermit({
        consumerDid,
        datasetId: typeof body.datasetId === "string" ? body.datasetId : null,
        assetId: asset,
      });
    } catch (err) {
      await recordDspEventAfter({
        process: "transfer-process",
        event: "refused",
        outcome: "refused",
        loadTest: loadTestId(req),
        agreementId: contractId,
        assetId: asset || undefined,
        participantContext: participantId,
        reason: "data permit register unreachable",
      });
      return NextResponse.json(
        {
          error:
            "The data permit register is unreachable; a transfer is not allowed without it",
          detail: err instanceof Error ? err.message : String(err),
          article: PERMIT_ARTICLE,
        },
        { status: 503 },
      );
    }
    if (!permit.allowed) {
      // A refused access is on the trail too: the access body has to be able
      // to show what was asked for without a permit, not only what flowed.
      await recordDspEventAfter({
        process: "transfer-process",
        event: "refused",
        outcome: "refused",
        loadTest: loadTestId(req),
        agreementId: contractId,
        assetId: asset || undefined,
        consumerId: permit.consumerDid ?? undefined,
        permitId: permit.permitId ?? undefined,
        participantContext: participantId,
        reason: permit.reason,
      });
      return NextResponse.json(
        {
          error: "No data permit covers this transfer",
          reason: permit.reason,
          article: permit.article,
          consumerDid: permit.consumerDid,
          permitId: permit.permitId,
        },
        { status: 403 },
      );
    }
    const permitStamp = {
      permitId: permit.permitId,
      permitDataset: permit.datasetId,
      permitDatasetMatched: permit.datasetMatched,
      permitValidUntil: permit.validUntil,
      permitArticle: permit.article,
    };
    // On the audit trail before anything is sent, or not at all (ADR-045).
    const audited = {
      process: "transfer-process" as const,
      loadTest: loadTestId(req),
      agreementId: contractId,
      assetId: asset || undefined,
      datasetId: permit.datasetId ?? undefined,
      permitId: permit.permitId ?? undefined,
      consumerId: permit.consumerDid ?? undefined,
      participantContext: participantId,
    };
    try {
      await recordDspEvent({
        ...audited,
        event: "requested",
        outcome: "success",
      });
    } catch (err) {
      return auditUnavailableResponse(err);
    }

    const audit = (transferId: string, demo: boolean) =>
      void recordPermittedTransfer({
        transferId,
        contractId,
        assetId: asset,
        consumerDid: permit.consumerDid as string,
        permitId: permit.permitId as string,
        datasetId: permit.datasetId,
        demo,
      });

    // Demo-mode: a contract this demonstrator minted itself cannot exist in any
    // connector, so there is nothing to ask. Record the transfer and label it.
    if (isInventedContractId(contractId)) {
      const demo = {
        ...buildDemoTransfer(
          contractId,
          asset,
          resolvedType,
          counterPartyAddress,
          "This contract was recorded by the demonstrator rather than agreed over DSP, " +
            "so the transfer was recorded here too instead of being sent to the " +
            "connector, which has never seen the contract. The FHIR payload below is " +
            "the demonstrator's own. Tracked in issue #25.",
        ),
        ...permitStamp,
      };
      await recordDemo("transfer", participantId, demo);
      audit(demo["@id"], true);
      await recordDspEventAfter({
        ...audited,
        event: "started",
        outcome: "success",
        processId: demo["@id"],
        demo: true,
      });
      return NextResponse.json(demo, { status: 201 });
    }

    const transferPayload = {
      "@context": [EDC_CONTEXT],
      "@type": "TransferRequest",
      counterPartyAddress,
      protocol: DSP_PROTOCOL,
      contractId,
      assetId: asset,
      transferType: resolvedType,
      dataDestination: {
        "@type": "DataAddress",
        type: "HttpProxy",
      },
      // Every state of this transfer reaches the audit trail (ADR-045, #418).
      ...(auditCallbackAddresses("transfer.process").length > 0
        ? { callbackAddresses: auditCallbackAddresses("transfer.process") }
        : {}),
    };

    try {
      let result: Record<string, unknown>;
      try {
        result = await edcClient.management<Record<string, unknown>>(
          `/v5/participants/${participantId}/transferprocesses`,
          "POST",
          transferPayload,
        );
      } finally {
        // Whatever the answer (a timeout may still have created the
        // process), the list read next must not be one kept before it.
        forgetTransferPages(participantId);
      }
      const id =
        result && typeof result["@id"] === "string"
          ? (result["@id"] as string)
          : `transfer:${contractId}`;
      audit(id, false);
      await recordDspEventAfter({
        ...audited,
        event: "initiated",
        outcome: "success",
        processId: id,
      });
      return NextResponse.json({ ...result, ...permitStamp }, { status: 201 });
    } catch (err) {
      // An agreement that only exists in the bundled fixtures looks real (two of
      // them are UUIDs from an old seeded run), so it is tried against the
      // connector first and only diverted once the connector has refused it. A
      // genuinely live agreement that fails still returns the 502 below, because
      // that is a real fault and hiding it would be worse than the original bug.
      if (!(await isFixtureAgreement(contractId))) {
        await recordDspEventAfter({
          ...audited,
          event: "failed",
          outcome: "failure",
          reason: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }

      const msg = err instanceof Error ? err.message : String(err);
      console.warn("Demo agreement transferred without a connector:", msg);

      const demo = {
        ...buildDemoTransfer(
          contractId,
          asset,
          resolvedType,
          counterPartyAddress,
          "This agreement comes from the demonstrator's own negotiation history, so " +
            "the connector has no contract to transfer under. The transfer was " +
            "recorded here and the FHIR payload below is the demonstrator's own. " +
            "Tracked in issue #25.",
          msg,
        ),
        ...permitStamp,
      };
      await recordDemo("transfer", participantId, demo);
      audit(demo["@id"], true);
      await recordDspEventAfter({
        ...audited,
        event: "started",
        outcome: "success",
        processId: demo["@id"],
        demo: true,
      });
      return NextResponse.json(demo, { status: 201 });
    }
  } catch (err) {
    console.error("Failed to initiate transfer:", err);
    const detail =
      err instanceof Error ? err.message : "Failed to initiate data transfer";
    return NextResponse.json({ error: detail }, { status: 502 });
  }
}
