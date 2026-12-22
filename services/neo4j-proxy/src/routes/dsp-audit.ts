/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { timingSafeEqual } from "node:crypto";
import { type Request, type Response } from "express";
import { app, auditLimiter } from "../app.js";
import {
  appendDspAudit,
  dspInputFromEdcEvent,
  type DspAuditInput,
} from "../dsp-audit.js";
import { logger } from "../logger.js";
import {
  QUERY_CHAIN,
  chainStats,
  latestCheck,
  readRecent,
  summarize,
} from "../audit-chain.js";
import { DSP_CHAIN } from "../dsp-audit.js";
import {
  FINAL_EVENTS,
  lastDspSignal,
  onDspSignal,
  publishDspSignal,
  type DspSignal,
} from "../dsp-signals.js";
import {
  negotiationTimings,
  readNegotiationEvents,
} from "../negotiation-timings.js";
import { SPE_CHAIN } from "../spe-status.js";
import {
  RECORD_CHAIN,
  appendRecordAudit,
  recordAuditInput,
} from "../record-audit.js";
import {
  ADMIN_CHAIN,
  adminAuditInput,
  appendAdminAudit,
} from "../admin-audit.js";

// ---- Contract and transfer audit (ADR-045 plane 2, #418) --------------------

/**
 * POST /audit/dsp
 *
 * Two callers, one chain:
 *  - the connector, through the callbackAddresses the hub sets on every
 *    negotiation and transfer request: an EDC event envelope
 *    {id, at, type: "ContractNegotiationFinalized", payload};
 *  - the hub UI, for what only it knows: the request it is about to send, a
 *    transfer it refused for want of a permit, a demo record:
 *    {source: "hub-ui", process, event, outcome, ...}.
 *
 * 201 with the record's seq and hash once committed; 503 when it could not be
 * written, and the hub then does not start the negotiation or transfer.
 * A retried connector event (same id) is not appended twice.
 *
 * The connector sends its callbacks one at a time and waits for each answer
 * (EDC 1.0 has one thread for them), so how long this takes is how many
 * callbacks a minute the whole platform can record, with any number of proxy
 * replicas (#1451). Nothing slow belongs before the answer.
 *
 * The proxy is reachable inside the container environment only. When
 * AUDIT_CALLBACK_TOKEN is set, a caller must also present it, as the `token`
 * query parameter (the connector's callback URI) or the x-audit-token header.
 */
const TOKEN = process.env.AUDIT_CALLBACK_TOKEN ?? "";

function authorised(req: Request): boolean {
  if (!TOKEN) return true;
  const given = String(req.header("x-audit-token") ?? req.query.token ?? "");
  const a = Buffer.from(given);
  const b = Buffer.from(TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

const PROCESSES = new Set(["contract-negotiation", "transfer-process"]);
const OUTCOMES = new Set(["success", "failure", "refused"]);
const FIELDS = [
  "processId",
  "agreementId",
  "assetId",
  "datasetId",
  "permitId",
  "consumerId",
  "providerId",
  "counterPartyId",
  "participantContext",
  "reason",
] as const;

/** A hub record, with only the fields the audit event holds. */
function hubInput(body: Record<string, unknown>): DspAuditInput | null {
  if (
    !PROCESSES.has(String(body.process)) ||
    !OUTCOMES.has(String(body.outcome)) ||
    !/^[a-z][a-z-]{1,40}$/.test(String(body.event))
  ) {
    return null;
  }
  const input: DspAuditInput = {
    process: body.process as DspAuditInput["process"],
    event: String(body.event),
    outcome: body.outcome as DspAuditInput["outcome"],
    source: "hub-ui",
    demo: body.demo === true,
  };
  for (const field of FIELDS) {
    const value = body[field];
    if (typeof value === "string" && value.length > 0 && value.length <= 500) {
      input[field] = value;
    }
  }
  return input;
}

app.post("/audit/dsp", auditLimiter, async (req: Request, res: Response) => {
  if (!authorised(req)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const input =
    body.source === "hub-ui" ? hubInput(body) : dspInputFromEdcEvent(body);
  if (!input) {
    res.status(400).json({
      error:
        "Not a contract negotiation or transfer process event, nor a hub audit record",
    });
    return;
  }
  try {
    const event = await appendDspAudit(input);
    res
      .status(201)
      .json({ chain: event.chain, seq: event.seq, hash: event.hash });
    // Once it is on the chain, the page following this process may know (#1430).
    if (input.source === "edc-callback" && input.processId) {
      publishDspSignal({
        process: input.process,
        processId: input.processId,
        event: input.event,
        at: input.edcEventAt ?? new Date().toISOString(),
      });
    }
  } catch (err) {
    logger.error(
      { err, process: input.process, event: input.event },
      "contract or transfer audit write failed",
    );
    res.status(503).json({
      error:
        "The audit record could not be written. Every contract negotiation and data transfer must be on the audit trail (ADR-045).",
    });
  }
});

// ---- State changes as they happen (#1430, ADR-111) --------------------------

/** How long one stream stays open; the page falls back to its poll after. */
const STREAM_MS = Number(process.env.DSP_STREAM_MS ?? 120_000);
const HEARTBEAT_MS = 15_000;
const PROCESS_ID = /^[A-Za-z0-9:._-]{1,200}$/;

/**
 * GET /audit/dsp/stream/:processId
 *
 * Server-sent events for one negotiation or transfer: `event: state` with
 * {process, processId, event, at} each time the connector reports a state,
 * the last one first if it came before the stream opened. The stream ends
 * after a final state (finalized, terminated, completed, failed) or after
 * DSP_STREAM_MS (two minutes). Only the hub UI calls it, from
 * /api/negotiations/[id]/events once it has checked the person may see the
 * negotiation. Same token rule as the callback.
 */
app.get(
  "/audit/dsp/stream/:processId",
  auditLimiter,
  (req: Request, res: Response) => {
    if (!authorised(req)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const processId = String(req.params.processId);
    if (!PROCESS_ID.test(processId)) {
      res.status(400).json({ error: "Not a process id" });
      return;
    }
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      unsubscribe();
      clearInterval(heartbeat);
      clearTimeout(timeout);
      res.end();
    };
    const send = (signal: DspSignal) => {
      if (closed) return;
      res.write(`event: state\ndata: ${JSON.stringify(signal)}\n\n`);
      if (FINAL_EVENTS.has(signal.event)) close();
    };
    const unsubscribe = onDspSignal(processId, send);
    const heartbeat = setInterval(() => {
      if (!closed) res.write(": keep-alive\n\n");
    }, HEARTBEAT_MS);
    const timeout = setTimeout(close, STREAM_MS);
    req.on("close", close);

    const known = lastDspSignal(processId);
    if (known) send(known);
  },
);

/**
 * GET /audit/chains/dsp/negotiation-timings?from=<epoch ms>&to=<epoch ms>[&loadTest=<id>]
 *
 * Time to agreement of the negotiations that started in the range, from the
 * connector's callback events: {started, finalized, terminated, open, p50Ms,
 * p95Ms, maxMs}. Default range: the last hour. `loadTest` limits it to one
 * k6 run (X-Load-Test, #571). Grafana's EDC dashboard reads it. An event the
 * trail recorded up to ten minutes after the range still counts, at the
 * connector's time (#1451).
 */
app.get(
  "/audit/chains/dsp/negotiation-timings",
  auditLimiter,
  async (req: Request, res: Response) => {
    if (!authorised(req)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const now = Date.now();
    const to = Number(req.query.to) || now;
    const from = Number(req.query.from) || to - 3600 * 1000;
    if (from >= to) {
      res.status(400).json({ error: "from must be before to" });
      return;
    }
    const loadTest =
      typeof req.query.loadTest === "string" &&
      /^[A-Za-z0-9._-]{1,80}$/.test(req.query.loadTest)
        ? req.query.loadTest
        : undefined;
    try {
      const events = await readNegotiationEvents(from, to);
      res.json(negotiationTimings(events, { from, to, loadTest }));
    } catch (err) {
      logger.error({ err }, "negotiation timings could not be read");
      res.status(503).json({ error: "The audit chain could not be read" });
    }
  },
);

// ---- Writes to a person's record (ADR-045 plane 2, #1173) ------------------

/**
 * POST /audit/record
 *
 * The hub UI, before it writes a FHIR document into a person's record, or
 * when it refuses one: {event: "document-import", outcome, patientId,
 * actorId, actorRole, documentId?, documentType?, reason?}. 201 with the
 * record's seq and hash once committed; 503 when it could not be written, and
 * the hub then does not write (fail closed). Same token rule as /audit/dsp.
 *
 * From an openEHR CDR (#1386 A5): {event: "cdr-commit", ..., documentId,
 * documentType?, occurred, changeType, sourceSystem?}, a commit copied from
 * the CDR's own audit, once per version; and {event: "cdr-read", ...,
 * documentId, occurred, sourceSystem?}, the hub reading a composition, which
 * path 1 records before it reads.
 */
app.post("/audit/record", auditLimiter, async (req: Request, res: Response) => {
  if (!authorised(req)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const input = recordAuditInput((req.body ?? {}) as Record<string, unknown>);
  if (!input) {
    res.status(400).json({ error: "Not a record audit event" });
    return;
  }
  try {
    const event = await appendRecordAudit(input);
    res
      .status(201)
      .json({ chain: event.chain, seq: event.seq, hash: event.hash });
  } catch (err) {
    logger.error(
      { err, event: input.event, outcome: input.outcome },
      "record audit write failed",
    );
    res.status(503).json({
      error:
        "The audit record could not be written. Every write to a person's record must be on the audit trail (ADR-045).",
    });
  }
});

// ---- Administrative actions on the SPEs (#1236) -----------------------------

/**
 * POST /audit/admin
 *
 * The hub UI, before an administrative action on the secure processing
 * environments takes effect (start or stop a workspace, revoke a permit,
 * decide a statistical request, review an import): {event, outcome,
 * actorId, actorRole, target, detail?, reason?}. 201 with seq and hash once
 * committed; 503 when it could not be written, and the hub then does not act
 * (fail closed). Draft SPE implementing act Art. 16(3)(c), (f). Same token
 * rule as /audit/dsp.
 */
app.post("/audit/admin", auditLimiter, async (req: Request, res: Response) => {
  if (!authorised(req)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const input = adminAuditInput((req.body ?? {}) as Record<string, unknown>);
  if (!input) {
    res.status(400).json({ error: "Not an admin audit event" });
    return;
  }
  try {
    const event = await appendAdminAudit(input);
    res
      .status(201)
      .json({ chain: event.chain, seq: event.seq, hash: event.hash });
  } catch (err) {
    logger.error(
      { err, event: input.event, outcome: input.outcome },
      "admin audit write failed",
    );
    res.status(503).json({
      error:
        "The audit record could not be written. Every administrative action on a secure processing environment must be on the audit trail.",
    });
  }
});

// ---- Reading the trail (operators, Grafana) ---------------------------------

const CHAINS = new Set([
  QUERY_CHAIN,
  DSP_CHAIN,
  SPE_CHAIN,
  RECORD_CHAIN,
  ADMIN_CHAIN,
]);

/**
 * GET /audit/chains/:chain/verify
 *
 * Recomputes every hash and link of the chain, as verify-audit-chain.ts does:
 * {chain, ok: true, count, head, checkedAt} or {chain, ok: false, seq,
 * reason, checkedAt}. The answer is the last finished check while a new one
 * runs, never older than 15 minutes. Same token rule as the callback.
 */
app.get(
  "/audit/chains/:chain/verify",
  auditLimiter,
  async (req: Request, res: Response) => {
    const chain = String(req.params.chain);
    if (!authorised(req)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!CHAINS.has(chain)) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    try {
      res.json({ chain, ...(await latestCheck(chain)) });
    } catch (err) {
      logger.error({ err, chain }, "audit chain could not be read");
      res.status(503).json({ error: "The audit chain could not be read" });
    }
  },
);

/**
 * GET /audit/chains/:chain/events?limit=100
 *
 * The newest records, summarised: kind, outcome, parties, agreement, permit,
 * hash. No question text exists to show (stored as a hash only).
 */
app.get(
  "/audit/chains/:chain/events",
  auditLimiter,
  async (req: Request, res: Response) => {
    const chain = String(req.params.chain);
    if (!authorised(req)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!CHAINS.has(chain)) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
    try {
      res.json((await readRecent(chain, limit)).map(summarize));
    } catch (err) {
      logger.error({ err, chain }, "audit chain could not be read");
      res.status(503).json({ error: "The audit chain could not be read" });
    }
  },
);

/**
 * GET /audit/chains/:chain/stats?from=<epoch ms>&to=<epoch ms>&bucket=<s>
 *
 * Counts of the chain's records by kind and outcome, in total and per bucket,
 * for dashboards (Grafana passes ${__from} and ${__to}). Default: the last
 * 24 hours, in about 60 buckets of at least a minute.
 */
app.get(
  "/audit/chains/:chain/stats",
  auditLimiter,
  async (req: Request, res: Response) => {
    const chain = String(req.params.chain);
    if (!authorised(req)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!CHAINS.has(chain)) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const now = Date.now();
    const to = Number(req.query.to) || now;
    const from = Number(req.query.from) || to - 24 * 3600 * 1000;
    if (from >= to) {
      res.status(400).json({ error: "from must be before to" });
      return;
    }
    const bucket =
      Number(req.query.bucket) ||
      Math.max(60, Math.round((to - from) / 1000 / 60 / 60) * 60);
    try {
      res.json(await chainStats(chain, from, to, bucket));
    } catch (err) {
      logger.error({ err, chain }, "audit chain could not be read");
      res.status(503).json({ error: "The audit chain could not be read" });
    }
  },
);
