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
 * Time to agreement stays the connector's when the trail records late
 * (#1451). On 2026-12-22 the proxy was still recording a run's callbacks
 * three minutes after the run ended. Records are found by when they were
 * recorded, so a range that stopped at the run's end left the last states of
 * the slowest negotiations out, and they counted as open. The read reaches
 * RECORDING_LAG_MS past the range; each event keeps the connector's time.
 */
import neo4j from "neo4j-driver";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildDspAuditEvent, dspInputFromEdcEvent } from "../src/dsp-audit.js";
import {
  RECORDING_LAG_MS,
  negotiationTimings,
  readNegotiationEvents,
} from "../src/negotiation-timings.js";

/** The dsp chain as Neo4j holds it: a record and when the proxy recorded it. */
let stored: Array<{ recordedMs: number; resource: string }> = [];

const streamRecords = vi.fn(
  async (
    _cypher: string,
    params: { from: unknown; to: unknown },
    each: (r: { get(k: string): unknown }) => unknown,
  ) => {
    const from = (params.from as { toNumber(): number }).toNumber();
    const to = (params.to as { toNumber(): number }).toNumber();
    for (const row of stored) {
      if (row.recordedMs < from || row.recordedMs > to) continue;
      each({
        get: (k: string) =>
          k === "at" ? neo4j.int(row.recordedMs) : row.resource,
      });
    }
  },
);
vi.mock("../src/audit-chain.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/audit-chain.js")>()),
  sharedRead: <T>(_key: string, read: () => Promise<T>) => read(),
  streamRecords: (...args: Parameters<typeof streamRecords>) =>
    streamRecords(...args),
}));

const FROM = Date.parse("2026-12-22T18:43:00.000Z");
const TO = FROM + 20 * 60_000;

/** One connector event: reported at `reportedMs`, on the chain at `recordedMs`. */
function store(
  state: string,
  negotiationId: string,
  reportedMs: number,
  recordedMs: number,
) {
  const input = dspInputFromEdcEvent({
    id: `evt-${negotiationId}-${state}`,
    at: reportedMs,
    type: `ContractNegotiation${state}`,
    payload: { contractNegotiationId: negotiationId },
  });
  if (!input) throw new Error("not a connector event");
  const resource = buildDspAuditEvent(input, {
    id: `${negotiationId}-${state}`,
    recorded: new Date(recordedMs).toISOString(),
  });
  stored.push({ recordedMs, resource: JSON.stringify(resource) });
}

beforeEach(() => {
  stored = [];
  streamRecords.mockClear();
});

describe("readNegotiationEvents", () => {
  it("reads from a minute before the range to RECORDING_LAG_MS after it", async () => {
    await readNegotiationEvents(FROM, TO);
    const params = streamRecords.mock.calls[0][1] as {
      from: { toNumber(): number };
      to: { toNumber(): number };
    };
    expect(params.from.toNumber()).toBe(FROM - 60_000);
    expect(params.to.toNumber()).toBe(TO + RECORDING_LAG_MS);
    expect(RECORDING_LAG_MS).toBeGreaterThanOrEqual(3 * 60_000);
  });

  it("times a negotiation by the connector's clock when its last states were recorded minutes after the range", async () => {
    // Started and finalized inside the range; the trail took three minutes.
    store("Initiated", "slow", TO - 20_000, TO - 19_000);
    store("Requested", "slow", TO - 19_500, TO + 60_000);
    store("Agreed", "slow", TO - 9_000, TO + 150_000);
    store("Finalized", "slow", TO - 5_000, TO + 180_000);
    // And one that kept up.
    store("Initiated", "fast", FROM + 1_000, FROM + 1_100);
    store("Finalized", "fast", FROM + 4_000, FROM + 4_100);

    const t = negotiationTimings(await readNegotiationEvents(FROM, TO), {
      from: FROM,
      to: TO,
    });

    expect(t).toMatchObject({
      started: 2,
      finalized: 2,
      open: 0,
      p50Ms: 3_000,
      maxMs: 15_000,
    });
  });

  it("does not count a negotiation whose start the read did not reach", async () => {
    // Started two minutes before the range, its first states recorded then.
    store("Initiated", "early", FROM - 120_000, FROM - 119_000);
    store("Requested", "early", FROM - 118_000, FROM - 117_000);
    store("Agreed", "early", FROM + 1_000, FROM + 1_200);
    store("Finalized", "early", FROM + 2_000, FROM + 2_200);

    const t = negotiationTimings(await readNegotiationEvents(FROM, TO), {
      from: FROM,
      to: TO,
    });

    expect(t).toMatchObject({ started: 0, finalized: 0, open: 0 });
  });
});
