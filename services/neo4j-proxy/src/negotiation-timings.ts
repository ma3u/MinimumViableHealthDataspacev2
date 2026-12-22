/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Time to agreement, from the connector's own callback events (#1430,
 * ADR-111). k6 polls a negotiation after 1, 3, 6, 11, 19 s, so its numbers
 * sit on those ticks; the callbacks say when each state was reached.
 *
 * A negotiation is one consumer process id on the dsp chain. Its start is
 * its first connector event (initiated, requesting or requested), its end
 * the first `finalized` or `terminated`. The time of an event is the
 * connector's (edcEventAt), or, for records written before that was kept,
 * when the proxy recorded it.
 *
 * Records are found by when the proxy recorded them, which under load was
 * minutes after the connector reported them (#1451): a range read as it
 * stood left those out, so the slowest negotiations of a run counted as
 * open. The read reaches RECORDING_LAG_MS past the range, and a negotiation
 * whose start was not among what was read is left out rather than timed
 * from a later state.
 */
import neo4j from "neo4j-driver";
import { sharedRead, streamRecords } from "./audit-chain.js";
import { DSP_CHAIN } from "./dsp-audit.js";

export interface TimedEvent {
  /** epoch ms */
  at: number;
  processId: string;
  event: string;
  loadTest?: string;
}

/** How long after the range an event may have been recorded and still count. */
export const RECORDING_LAG_MS = 10 * 60_000;

/** The connector events a consumer negotiation begins with. */
export const START_EVENTS = new Set(["initiated", "requesting", "requested"]);

export interface NegotiationTimings {
  from: string;
  to: string;
  /** Negotiations that started in the range. */
  started: number;
  finalized: number;
  terminated: number;
  /** Started, but no final event recorded yet, or none by RECORDING_LAG_MS after the range. */
  open: number;
  /** Start to finalized, in milliseconds, also when it finalized after the range; null when none finalized. */
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
  /** The k6 run the numbers are limited to, when asked. */
  loadTest?: string;
}

/** Nearest-rank percentile of an ascending list. */
export function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(Math.max(rank, 1), sorted.length) - 1];
}

export function negotiationTimings(
  events: TimedEvent[],
  range: { from: number; to: number; loadTest?: string },
): NegotiationTimings {
  const byProcess = new Map<string, TimedEvent[]>();
  for (const e of events) {
    if (range.loadTest && e.loadTest !== range.loadTest) continue;
    const list = byProcess.get(e.processId) ?? [];
    list.push(e);
    byProcess.set(e.processId, list);
  }
  const durations: number[] = [];
  let started = 0;
  let terminated = 0;
  let open = 0;
  for (const list of byProcess.values()) {
    list.sort((a, b) => a.at - b.at);
    // Its start is not among what was read: it began before the range, or
    // its start was never recorded. Either way nothing to time it from.
    if (!START_EVENTS.has(list[0].event)) continue;
    const start = list[0].at;
    // A process whose first event is before the range started before it.
    if (start < range.from || start > range.to) continue;
    started += 1;
    const end = list.find(
      (e) => e.event === "finalized" || e.event === "terminated",
    );
    if (!end) open += 1;
    else if (end.event === "terminated") terminated += 1;
    else durations.push(end.at - start);
  }
  durations.sort((a, b) => a - b);
  return {
    from: new Date(range.from).toISOString(),
    to: new Date(range.to).toISOString(),
    started,
    finalized: durations.length,
    terminated,
    open,
    p50Ms: percentile(durations, 50),
    p95Ms: percentile(durations, 95),
    maxMs: durations.length > 0 ? durations[durations.length - 1] : null,
    ...(range.loadTest ? { loadTest: range.loadTest } : {}),
  };
}

function detail(resource: Record<string, unknown>, type: string) {
  for (const e of (resource.entity ?? []) as Array<{
    detail?: Array<{ type?: string; valueString?: string }>;
  }>) {
    const d = (e.detail ?? []).find((x) => x.type === type);
    if (d?.valueString) return d.valueString;
  }
  return undefined;
}

/** The consumer-side connector events of contract negotiations, as timed events. */
export function timedEventOf(
  recordedMs: number,
  resource: Record<string, unknown>,
): TimedEvent | null {
  if (detail(resource, "source") !== "edc-callback") return null;
  const code = String(
    ((resource.subtype ?? []) as Array<{ code?: string }>)[0]?.code ?? "",
  );
  const m = /^contract-negotiation\.([a-z]+)$/.exec(code);
  if (!m) return null;
  const id = (
    (resource.entity ?? []) as Array<{
      what?: { identifier?: { system?: string; value?: string } };
    }>
  ).find((e) => e.what?.identifier?.system === "urn:edc:contract-negotiation")
    ?.what?.identifier?.value;
  if (!id) return null;
  const edcAt = Date.parse(detail(resource, "edcEventAt") ?? "");
  return {
    at: Number.isFinite(edcAt) ? edcAt : recordedMs,
    processId: id,
    event: m[1],
    loadTest: detail(resource, "loadTest"),
  };
}

/**
 * The negotiation events recorded from a minute before `from` (a negotiation
 * that started at `from` may have reported its first state a moment earlier
 * than the proxy wrote it) to RECORDING_LAG_MS after `to`, so an event the
 * trail recorded late still counts at the connector's time.
 */
export function readNegotiationEvents(
  fromMs: number,
  toMs: number,
): Promise<TimedEvent[]> {
  return sharedRead(`negotiations|${fromMs}|${toMs}`, async () => {
    const out: TimedEvent[] = [];
    await streamRecords(
      `MATCH (e:AuditEvent {chain: $chain})
       WHERE e.recorded >= datetime({epochMillis: $from})
         AND e.recorded <= datetime({epochMillis: $to})
       RETURN e.recorded.epochMillis AS at, e.resource AS resource`,
      {
        chain: DSP_CHAIN,
        from: neo4j.int(fromMs - 60_000),
        to: neo4j.int(toMs + RECORDING_LAG_MS),
      },
      (r) => {
        const at = r.get("at");
        const ms = neo4j.isInt(at) ? at.toNumber() : Number(at);
        const e = timedEventOf(ms, JSON.parse(String(r.get("resource"))));
        if (e) out.push(e);
      },
    );
    return out;
  });
}
