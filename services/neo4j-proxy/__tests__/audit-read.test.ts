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
 * The trail can be read and checked by an operator or a dashboard
 * (ADR-045 plane 2, #418): chain verification, and the newest records
 * summarised without any question text.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  chainEvent,
  CHECK_MAX_AGE_MS,
  resetSharedReads,
  GENESIS_HASH,
  buildQueryAuditEvent,
  type ChainedEvent,
} from "../src/audit-chain.js";
import { buildDspAuditEvent } from "../src/dsp-audit.js";

const readRecent = vi.fn();
const chainStats = vi.fn();
vi.mock("../src/audit-chain.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/audit-chain.js")>()),
  readRecent: (...a: unknown[]) => readRecent(...a),
  chainStats: (...a: unknown[]) => chainStats(...a),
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
const { setDriver } = await import("../src/db.js");
const { chainStats: realStats } = await vi.importActual<
  typeof import("../src/audit-chain.js")
>("../src/audit-chain.js");
import supertest from "supertest";
const request = supertest(app);

const META = { id: "x", recorded: "2026-10-04T18:00:00.000Z" };
const transfer = buildDspAuditEvent(
  {
    process: "transfer-process",
    event: "started",
    outcome: "success",
    source: "edc-callback",
    processId: "tp-789",
    agreementId: "agr-456",
    permitId: "permit-1",
    consumerId: "did:web:pharmaco.de:research",
  },
  META,
);
const query = buildQueryAuditEvent(
  {
    participantId: "did:web:pharmaco.de:research",
    question: "how many patients named Erika Mustermann",
    cypher: "MATCH (p:Patient {name: 'Erika'}) RETURN count(p)",
    method: "llm",
    resultCount: 1,
    odrlEnforced: true,
    outcome: "success",
  },
  META,
);

function chainOf(resources: Record<string, unknown>[], chain: string) {
  const events: ChainedEvent[] = [];
  let prev = GENESIS_HASH;
  resources.forEach((r, i) => {
    const e = chainEvent(r, chain, i + 1, prev);
    events.push(e);
    prev = e.hash;
  });
  return events;
}

/** Neo4j holding these records: they can only be streamed, one at a time. */
function graphHolds(records: Record<string, unknown>[], failWith?: Error) {
  const seen = { read: 0, closed: 0 };
  const run = vi.fn(() => ({
    async *[Symbol.asyncIterator]() {
      if (failWith) throw failWith;
      for (const r of records) {
        seen.read += 1;
        yield { get: (k: string) => r[k] };
      }
    },
  }));
  const session = vi.fn((_config: { fetchSize?: number }) => ({
    run,
    close: async () => void (seen.closed += 1),
  }));
  setDriver({ session } as unknown as Parameters<typeof setDriver>[0]);
  return { run, session, seen };
}
const stored = (events: ChainedEvent[]) =>
  events.map((e) => ({ ...e, resource: JSON.stringify(e.resource) }));

beforeEach(() => {
  resetSharedReads();
  readRecent.mockReset();
  chainStats.mockReset();
});

describe("GET /audit/chains/:chain/verify", () => {
  it("reports an intact chain with its count, its head and when it was checked", async () => {
    const events = chainOf([transfer, transfer], "dsp");
    graphHolds(stored(events));
    const res = await request.get("/audit/chains/dsp/verify");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      chain: "dsp",
      ok: true,
      count: 2,
      head: events[1].hash,
      checkedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
    });
  });

  it("reports the first altered record, and stops reading there", async () => {
    const events = chainOf([transfer, transfer, transfer, transfer], "dsp");
    events[1] = { ...events[1], resource: { ...transfer, outcome: "8" } };
    const { seen } = graphHolds(stored(events));
    const res = await request.get("/audit/chains/dsp/verify");
    expect(res.body).toMatchObject({ ok: false, seq: 2 });
    expect(seen).toEqual({ read: 2, closed: 1 });
  });

  it("finds a second record with the same number", async () => {
    const events = chainOf([transfer, transfer], "dsp");
    graphHolds(stored([events[0], events[1], events[1]]));
    const res = await request.get("/audit/chains/dsp/verify");
    expect(res.body).toMatchObject({ ok: false, seq: 2 });
  });

  it("knows only the audit chains", async () => {
    const { run } = graphHolds([]);
    const res = await request.get("/audit/chains/other/verify");
    expect(res.status).toBe(404);
    expect(run).not.toHaveBeenCalled();
  });

  // 2026-12-22: the dashboard's three requests per chain each read the whole
  // chain into memory, and the proxy ran out of it.
  it("reads the chain once for panels that ask together, a few records at a time", async () => {
    const { run, session } = graphHolds(
      stored(chainOf([transfer, transfer], "dsp")),
    );
    const all = await Promise.all(
      [1, 2, 3].map(() => request.get("/audit/chains/dsp/verify")),
    );
    expect(all.map((r) => r.body.ok)).toEqual([true, true, true]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(session.mock.calls[0][0].fetchSize).toBeLessThanOrEqual(1000);
  });

  it("keeps the two chains apart", async () => {
    const { run } = graphHolds([]);
    await request.get("/audit/chains/dsp/verify");
    await request.get("/audit/chains/query/verify");
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("answers 503 when the chain cannot be read, and tries again next time", async () => {
    graphHolds([], new Error("ServiceUnavailable"));
    expect((await request.get("/audit/chains/dsp/verify")).status).toBe(503);
    graphHolds(stored(chainOf([transfer], "dsp")));
    const res = await request.get("/audit/chains/dsp/verify");
    expect(res.body).toMatchObject({ ok: true, count: 1 });
  });

  // 2026-12-22: 54,467 records took longer than Grafana waits, so the tile said
  // "not read" on every refresh.
  describe("while a new check runs", () => {
    const verify = () => request.get("/audit/chains/dsp/verify");
    /** Neo4j whose read ends only when told to. */
    function slowGraph(records: Record<string, unknown>[], failWith?: Error) {
      let finish = () => {};
      const gate = new Promise<void>((r) => (finish = r));
      const run = vi.fn(() => ({
        async *[Symbol.asyncIterator]() {
          await gate;
          if (failWith) throw failWith;
          for (const r of records) yield { get: (k: string) => r[k] };
        },
      }));
      const session = () => ({ run, close: async () => {} });
      setDriver({ session } as unknown as Parameters<typeof setDriver>[0]);
      return {
        run,
        finish: () => (finish(), new Promise((r) => setTimeout(r, 20))),
      };
    }
    const at = (ms: number) =>
      vi.spyOn(Date, "now").mockReturnValue(START + ms);
    const START = Date.now();
    const events = chainOf([transfer, transfer, transfer], "dsp");
    beforeEach(async () => {
      graphHolds(stored(events.slice(0, 2)));
      expect((await verify()).body).toMatchObject({ ok: true, count: 2 });
    });
    afterEach(() => vi.restoreAllMocks());

    it("answers with the last finished one, then with the new one", async () => {
      at(5 * 60_000);
      const { run, finish } = slowGraph(stored(events));
      expect((await verify()).body).toMatchObject({ ok: true, count: 2 });
      expect(run).toHaveBeenCalledTimes(1);
      await finish();
      expect((await verify()).body).toMatchObject({ ok: true, count: 3 });
      expect(run).toHaveBeenCalledTimes(1);
    });

    it("reports an altered record once the new check has found it", async () => {
      at(5 * 60_000);
      const altered = [
        { ...events[0], resource: { ...transfer, outcome: "8" } },
      ];
      const { finish } = slowGraph(stored(altered));
      await verify();
      await finish();
      expect((await verify()).body).toMatchObject({ ok: false, seq: 1 });
    });

    it("does not answer with one older than 15 minutes", async () => {
      at(CHECK_MAX_AGE_MS + 1000);
      const { finish } = slowGraph(stored(events));
      const waiting = verify().then((r) => r.body);
      await new Promise((r) => setTimeout(r, 50));
      await finish();
      expect(await waiting).toMatchObject({ ok: true, count: 3 });
    });

    it("stops saying INTACT when the new check cannot read the chain", async () => {
      at(5 * 60_000);
      const { finish } = slowGraph([], new Error("ServiceUnavailable"));
      expect((await verify()).status).toBe(200);
      await finish();
      expect((await verify()).status).toBe(503);
    });
  });
});

describe("chainStats", () => {
  it("counts the streamed records by kind, outcome and time bucket", async () => {
    const at = Date.parse(META.recorded);
    graphHolds([
      { at, resource: JSON.stringify(transfer) },
      { at: at + 1000, resource: JSON.stringify(transfer) },
      { at, resource: JSON.stringify({ ...transfer, outcome: "4" }) },
    ]);
    const [stats] = await Promise.all([
      realStats("dsp", at - 1000, at + 5000, 60),
      realStats("dsp", at - 1000, at + 5000, 60),
    ]);
    expect(stats.totals).toEqual([
      { type: "transfer-process.started", outcome: "success", count: 2 },
      { type: "transfer-process.started", outcome: "refused", count: 1 },
    ]);
    expect(stats.series).toEqual([
      { time: META.recorded, type: "transfer-process.started", count: 3 },
    ]);
  });

  it("says zero for a range without records, not nothing", async () => {
    graphHolds([]);
    const stats = await realStats("dsp", 1000, 2000, 60);
    expect(stats.totals).toEqual([{ type: "none", outcome: "none", count: 0 }]);
    expect(stats.series).toEqual([]);
  });
});

describe("GET /audit/chains/:chain/events", () => {
  it("summarises a transfer record with its agreement, permit and parties", async () => {
    readRecent.mockResolvedValue(chainOf([transfer], "dsp"));
    const res = await request.get("/audit/chains/dsp/events?limit=5");
    expect(readRecent).toHaveBeenCalledWith("dsp", 5);
    expect(res.body[0]).toMatchObject({
      seq: 1,
      type: "transfer-process.started",
      outcome: "0",
      source: "edc-callback",
      agents: expect.arrayContaining(["did:web:pharmaco.de:research"]),
      entities: {
        "edc:transfer-process": "tp-789",
        "edc:contract-agreement": "agr-456",
        "ehds:data-permit": "permit-1",
      },
    });
  });

  it("shows no question or Cypher text for a query record", async () => {
    readRecent.mockResolvedValue(chainOf([query], "query"));
    const res = await request.get("/audit/chains/query/events");
    const body = JSON.stringify(res.body);
    expect(res.body[0].type).toBe("search");
    expect(body).not.toContain("Erika");
    expect(body).not.toContain("MATCH");
  });

  it("caps the page at 500 records", async () => {
    readRecent.mockResolvedValue([]);
    await request.get("/audit/chains/dsp/events?limit=100000");
    expect(readRecent).toHaveBeenCalledWith("dsp", 500);
  });
});

describe("GET /audit/chains/:chain/stats", () => {
  it("counts the dashboard's time range, in about 60 buckets", async () => {
    chainStats.mockResolvedValue({ totals: [], series: [] });
    const from = 1_791_000_000_000;
    const to = from + 6 * 3600 * 1000;
    const res = await request.get(
      `/audit/chains/dsp/stats?from=${from}&to=${to}`,
    );
    expect(res.status).toBe(200);
    expect(chainStats).toHaveBeenCalledWith("dsp", from, to, 360);
  });

  it("refuses a range that ends before it starts", async () => {
    const res = await request.get("/audit/chains/dsp/stats?from=2000&to=1000");
    expect(res.status).toBe(400);
    expect(chainStats).not.toHaveBeenCalled();
  });
});
