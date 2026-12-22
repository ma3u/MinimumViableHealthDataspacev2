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
 * A negotiation's state reaches the page when the connector reports it, not
 * at the next poll, and its time to agreement is measured from the
 * connector's own events rather than from k6's poll ticks (#1430, ADR-111).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  buildDspAuditEvent,
  dspInputFromEdcEvent,
  type DspAuditInput,
} from "../src/dsp-audit.js";
import {
  negotiationTimings,
  percentile,
  timedEventOf,
  type TimedEvent,
} from "../src/negotiation-timings.js";
import { resetDspSignals } from "../src/dsp-signals.js";

const appendDspAudit = vi.fn();
vi.mock("../src/dsp-audit.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/dsp-audit.js")>()),
  appendDspAudit: (...args: unknown[]) => appendDspAudit(...args),
}));
const readNegotiationEvents = vi.fn();
vi.mock("../src/negotiation-timings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/negotiation-timings.js")>()),
  readNegotiationEvents: (...args: unknown[]) => readNegotiationEvents(...args),
}));
vi.mock("neo4j-driver", () => ({
  default: {
    driver: vi.fn(),
    auth: { basic: vi.fn() },
    int: vi.fn((n: number) => n),
    isInt: vi.fn(() => false),
  },
}));

const { app } = await import("../src/index.js");
import supertest from "supertest";
const request = supertest(app);

const AT = 1_791_133_200_000; // 2026-10-04T17:00:00Z

function event(type: string, id: string, at: number) {
  return {
    id: `evt-${type}-${id}-${at}`,
    at,
    type: `ContractNegotiation${type}`,
    payload: { contractNegotiationId: id },
  };
}

/** Reads a whole event stream as text, however it is labelled. */
function readStream(path: string) {
  return request
    .get(path)
    .buffer(true)
    .parse((res, done) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (text += chunk));
      res.on("end", () => done(null, text));
    });
}

describe("connector events keep the connector's time", () => {
  it("as edcEventAt, from the envelope's epoch milliseconds", () => {
    const input = dspInputFromEdcEvent(
      event("Finalized", "neg-1", AT),
    ) as DspAuditInput;
    expect(input.edcEventAt).toBe("2026-10-04T17:00:00.000Z");
    const record = buildDspAuditEvent(input, {
      id: "a1",
      recorded: "2026-10-04T17:00:02.000Z",
    });
    expect(JSON.stringify(record)).toContain("edcEventAt");
  });

  it("and leave it out when the envelope has none", () => {
    const input = dspInputFromEdcEvent({
      type: "ContractNegotiationRequested",
      payload: { contractNegotiationId: "neg-2" },
    }) as DspAuditInput;
    expect(input.edcEventAt).toBeUndefined();
  });
});

describe("time to agreement", () => {
  const range = { from: AT, to: AT + 3_600_000 };
  const e = (
    processId: string,
    ev: string,
    offsetMs: number,
    loadTest?: string,
  ): TimedEvent => ({ processId, event: ev, at: AT + offsetMs, loadTest });

  it("runs from a negotiation's first event to its finalized", () => {
    const t = negotiationTimings(
      [
        e("a", "initiated", 0),
        e("a", "requested", 300),
        e("a", "finalized", 1_800),
        e("b", "requested", 10_000),
        e("b", "finalized", 13_000),
      ],
      range,
    );
    expect(t).toMatchObject({
      started: 2,
      finalized: 2,
      terminated: 0,
      open: 0,
      p50Ms: 1_800,
      p95Ms: 3_000,
      maxMs: 3_000,
    });
  });

  it("counts terminated and still open ones apart, without a duration", () => {
    const t = negotiationTimings(
      [
        e("a", "requested", 0),
        e("a", "terminated", 4_000),
        e("b", "requested", 5_000),
      ],
      range,
    );
    expect(t).toMatchObject({
      started: 2,
      finalized: 0,
      terminated: 1,
      open: 1,
      p50Ms: null,
    });
  });

  it("leaves out a negotiation that started before the range", () => {
    const t = negotiationTimings(
      [e("a", "requested", -5_000), e("a", "finalized", 1_000)],
      range,
    );
    expect(t.started).toBe(0);
  });

  // #1451: a read that begins after a negotiation's start sees only its
  // later states; timing it from one of them would make it look fast.
  it("leaves out a negotiation whose start is not among the events read", () => {
    const t = negotiationTimings(
      [
        e("a", "agreed", 1_000),
        e("a", "verified", 1_200),
        e("a", "finalized", 1_500),
      ],
      range,
    );
    expect(t).toMatchObject({ started: 0, finalized: 0, open: 0 });
  });

  it("times a negotiation that started in the range to its final event, also after the range", () => {
    const t = negotiationTimings(
      [e("a", "initiated", 3_599_000), e("a", "finalized", 3_630_000)],
      range,
    );
    expect(t).toMatchObject({ started: 1, finalized: 1, p50Ms: 31_000 });
  });

  it("can be limited to one k6 run", () => {
    const t = negotiationTimings(
      [
        e("a", "requested", 0, "k6-1"),
        e("a", "finalized", 2_000, "k6-1"),
        e("b", "requested", 0),
        e("b", "finalized", 9_000),
      ],
      { ...range, loadTest: "k6-1" },
    );
    expect(t).toMatchObject({ started: 1, p50Ms: 2_000, loadTest: "k6-1" });
  });

  it("takes the nearest-rank percentile", () => {
    const sorted = Array.from({ length: 20 }, (_, i) => (i + 1) * 100);
    expect(percentile(sorted, 50)).toBe(1_000);
    expect(percentile(sorted, 95)).toBe(1_900);
    expect(percentile([], 50)).toBeNull();
  });

  it("reads a recorded negotiation event at the connector's time", () => {
    const input = dspInputFromEdcEvent(
      event("Agreed", "neg-3", AT),
    ) as DspAuditInput;
    const resource = buildDspAuditEvent(input, {
      id: "a2",
      recorded: "2026-10-04T17:00:05.000Z",
    });
    expect(timedEventOf(AT + 5_000, resource)).toEqual({
      at: AT,
      processId: "neg-3",
      event: "agreed",
      loadTest: undefined,
    });
  });

  it("ignores the hub's own records and transfers", () => {
    const hub = buildDspAuditEvent(
      {
        process: "contract-negotiation",
        event: "requested",
        outcome: "success",
        source: "hub-ui",
        processId: "neg-4",
      },
      { id: "a3", recorded: "2026-10-04T17:00:00.000Z" },
    );
    expect(timedEventOf(AT, hub)).toBeNull();
    const transfer = buildDspAuditEvent(
      dspInputFromEdcEvent({
        type: "TransferProcessStarted",
        payload: { transferProcessId: "tp-1" },
      }) as DspAuditInput,
      { id: "a4", recorded: "2026-10-04T17:00:00.000Z" },
    );
    expect(timedEventOf(AT, transfer)).toBeNull();
  });
});

describe("GET /audit/dsp/stream/:processId", () => {
  beforeEach(() => {
    resetDspSignals();
    appendDspAudit.mockReset();
    appendDspAudit.mockResolvedValue({ chain: "dsp", seq: 1, hash: "h" });
  });

  it("hands over a state the connector reported before the stream opened, and ends on a final one", async () => {
    await request
      .post("/audit/dsp")
      .send(event("Finalized", "neg-10", AT))
      .expect(201);
    const res = await readStream("/audit/dsp/stream/neg-10");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/event-stream/);
    expect(res.body).toContain("event: state");
    expect(res.body).toContain('"processId":"neg-10"');
    expect(res.body).toContain('"event":"finalized"');
  });

  it("streams each state as it is recorded", async () => {
    // supertest sends on `then`, so start it now, not at the await below.
    const stream = readStream("/audit/dsp/stream/neg-11").then((r) => r);
    // Let the stream open before the connector reports.
    await new Promise((r) => setTimeout(r, 50));
    await request
      .post("/audit/dsp")
      .send(event("Agreed", "neg-11", AT))
      .expect(201);
    await request
      .post("/audit/dsp")
      .send(event("Finalized", "neg-11", AT + 900))
      .expect(201);
    const res = await stream;
    const states = [...String(res.body).matchAll(/"event":"([a-z]+)"/g)].map(
      (m) => m[1],
    );
    expect(states).toEqual(["agreed", "finalized"]);
  });

  it("publishes nothing that is not on the chain", async () => {
    appendDspAudit.mockRejectedValue(new Error("Neo4j unavailable"));
    await request
      .post("/audit/dsp")
      .send(event("Finalized", "neg-12", AT))
      .expect(503);
    // Nothing known, so the stream would stay open: close it from here.
    const { lastDspSignal } = await import("../src/dsp-signals.js");
    expect(lastDspSignal("neg-12")).toBeUndefined();
  });

  it("refuses what is not a process id", async () => {
    const res = await request.get("/audit/dsp/stream/a%20b%3Cscript%3E");
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Not a process id");
  });
});

describe("GET /audit/chains/dsp/negotiation-timings", () => {
  beforeEach(() => {
    readNegotiationEvents.mockReset();
  });

  it("answers the numbers for the range", async () => {
    readNegotiationEvents.mockResolvedValue([
      { processId: "a", event: "requested", at: AT + 1_000 },
      { processId: "a", event: "finalized", at: AT + 2_500 },
    ]);
    const res = await request.get(
      `/audit/chains/dsp/negotiation-timings?from=${AT}&to=${AT + 60_000}`,
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ started: 1, finalized: 1, p50Ms: 1_500 });
    expect(readNegotiationEvents).toHaveBeenCalledWith(AT, AT + 60_000);
  });

  it("refuses a range that ends before it starts", async () => {
    const res = await request.get(
      `/audit/chains/dsp/negotiation-timings?from=${AT}&to=${AT - 1}`,
    );
    expect(res.status).toBe(400);
  });

  it("answers 503 when the chain cannot be read", async () => {
    readNegotiationEvents.mockRejectedValue(new Error("down"));
    const res = await request.get("/audit/chains/dsp/negotiation-timings");
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/could not be read/);
  });
});
