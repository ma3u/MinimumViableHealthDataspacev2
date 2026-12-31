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
import { NEO4J_PROXY_URL } from "@/lib/proxy";
import { serviceErrorSummary } from "@/lib/backend-error";

/**
 * Contract and transfer audit, the hub's side (ADR-045 plane 2, #418).
 *
 * The neo4j-proxy keeps the hash-chained trail ("dsp" chain). The hub writes
 * what only it knows: the request it is about to send to the connector, a
 * transfer it refused for want of a permit, a demo record no connector saw.
 * Everything after the request, the connector reports itself through the
 * callback addresses below.
 *
 * A request is written before the connector is asked, and if it cannot be
 * written the negotiation or transfer does not start (fail closed): under
 * Regulation (EU) 2025/327 the access body must be able to show every data
 * user's access, and an access with no record cannot be shown.
 */

export interface DspAuditRecord {
  process: "contract-negotiation" | "transfer-process";
  event: string;
  outcome: "success" | "failure" | "refused";
  processId?: string;
  agreementId?: string;
  assetId?: string;
  datasetId?: string;
  permitId?: string;
  consumerId?: string;
  providerId?: string;
  counterPartyId?: string;
  participantContext?: string;
  reason?: string;
  demo?: boolean;
  /**
   * The k6 run the request belongs to (loadTestId(req)). Sent as X-Load-Test,
   * and the proxy stamps it on the record, so an auditor can tell a load
   * test's contracts and transfers from real ones (#571).
   */
  loadTest?: string;
}

/**
 * The audit trail did not commit a record. The message says why, for the
 * log; `status` is the proxy's answer when it gave one, `cause` the error
 * when it gave none.
 */
export class AuditUnavailableError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

/** Writes one record; rejects unless the proxy committed it (201). */
export async function recordDspEvent(record: DspAuditRecord): Promise<void> {
  const token = process.env.AUDIT_CALLBACK_TOKEN;
  const { loadTest, ...fields } = record;
  // Validated by loadTestId() where the route read it, and again by the proxy.
  const run: Record<string, string> = loadTest
    ? { "X-Load-Test": loadTest }
    : {};
  let status = 0;
  try {
    const res = await fetch(`${NEO4J_PROXY_URL}/audit/dsp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { "x-audit-token": token } : {}),
        ...run,
      },
      body: JSON.stringify({ source: "hub-ui", ...fields }),
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    status = res.status;
  } catch (err) {
    throw new AuditUnavailableError(
      `audit trail unreachable: ${
        err instanceof Error ? err.message : String(err)
      }`,
      undefined,
      { cause: err },
    );
  }
  if (status !== 201) {
    throw new AuditUnavailableError(`audit trail answered ${status}`, status);
  }
}

/**
 * Writes a record whose loss must not undo what already happened (the
 * connector accepted the request, or the hub already refused). A failure is
 * logged; the request record written before it still stands.
 */
export async function recordDspEventAfter(
  record: DspAuditRecord,
): Promise<void> {
  try {
    await recordDspEvent(record);
  } catch (err) {
    console.error(
      `audit: ${record.process} ${record.event} not recorded:`,
      err instanceof Error ? err.message : err,
    );
  }
}

/**
 * The connector's callback to the audit trail, for every state change of
 * the negotiation or transfer it is asked to start. Empty unless
 * AUDIT_CALLBACK_URL says where the proxy is, as the connector reaches it
 * (inside the container network).
 */
export function auditCallbackAddresses(
  events: "contract.negotiation" | "transfer.process",
): Record<string, unknown>[] {
  const uri = process.env.AUDIT_CALLBACK_URL;
  if (!uri) return [];
  return [
    {
      "@type": "CallbackAddress",
      uri,
      events: [events],
      transactional: false,
    },
  ];
}

export function auditUnavailableResponse(err: unknown): NextResponse {
  // Why it failed can name the proxy's address: the log gets it, the caller
  // the hub's summary (ADR-137).
  console.error(
    "audit: not recorded, so not started:",
    err instanceof Error ? err.message : err,
  );
  return NextResponse.json(
    {
      error:
        "Not started: the audit record could not be written. Every contract negotiation and data transfer must be on the audit trail (ADR-045).",
      detail: serviceErrorSummary("the audit trail", err),
    },
    { status: 503 },
  );
}
