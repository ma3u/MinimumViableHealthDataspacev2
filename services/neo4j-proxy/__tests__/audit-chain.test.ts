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
 * The query audit chain (ADR-045 plane 2, #418): canonical JSON, the FHIR
 * AuditEvent it writes, the hash chain and its verification, and the
 * serialised append against Neo4j.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  DEDUPE_INDEX,
  DEDUPE_LOOKUP,
  GENESIS_HASH,
  INDEX_RETRY_MS,
  STATS_INDEX,
  appendAuditEvent,
  QUERY_CHAIN,
  appendQueryAudit,
  buildQueryAuditEvent,
  canonicalJson,
  chainEvent,
  resetSharedReads,
  sha256Hex,
  verifyChain,
  type ChainedEvent,
  type QueryAuditInput,
} from "../src/audit-chain.js";
import { setDriver } from "../src/db.js";
import { requestLogging } from "../src/logger.js";
import neo4j from "neo4j-driver";

const QUESTION =
  "Which conditions does Erika Mustermann, born 1961-03-04, have?";
const CYPHER = "MATCH (p:Patient {name: 'Erika Mustermann'}) RETURN p";

const input = (over: Partial<QueryAuditInput> = {}): QueryAuditInput => ({
  participantId: "did:web:pharmaco.de:research",
  question: QUESTION,
  cypher: CYPHER,
  method: "template",
  resultCount: 3,
  odrlEnforced: true,
  outcome: "success",
  ...over,
});

function chainOf(n: number): ChainedEvent[] {
  const out: ChainedEvent[] = [];
  let prev = GENESIS_HASH;
  for (let seq = 1; seq <= n; seq++) {
    const resource = buildQueryAuditEvent(input({ resultCount: seq }), {
      id: `id-${seq}`,
      recorded: `2026-10-04T12:00:0${seq}.000Z`,
    });
    const e = chainEvent(resource, QUERY_CHAIN, seq, prev);
    out.push(e);
    prev = e.hash;
  }
  return out;
}

describe("canonicalJson (RFC 8785)", () => {
  it("sorts keys at every level and leaves arrays in order", () => {
    expect(canonicalJson({ b: 1, a: { d: [3, 1], c: null } })).toBe(
      '{"a":{"c":null,"d":[3,1]},"b":1}',
    );
  });

  it("serialises numbers and strings the ECMAScript way", () => {
    expect(canonicalJson([1.0, 1e21, -0.5, "é\n"])).toBe(
      '[1,1e+21,-0.5,"é\\n"]',
    );
  });

  it("drops undefined members and refuses what JSON cannot hold", () => {
    expect(canonicalJson({ a: undefined, b: true })).toBe('{"b":true}');
    expect(() => canonicalJson(Number.NaN)).toThrow();
  });

  it("gives the same text for the same content in any key order", () => {
    expect(canonicalJson({ x: 1, y: 2 })).toBe(canonicalJson({ y: 2, x: 1 }));
  });
});

describe("buildQueryAuditEvent", () => {
  const event = buildQueryAuditEvent(input(), {
    id: "e1",
    recorded: "2026-10-04T12:00:00.000Z",
  });
  const text = JSON.stringify(event);

  it("is a BALP Query AuditEvent", () => {
    expect(event.resourceType).toBe("AuditEvent");
    expect(text).toContain("IHE.BasicAudit.Query");
    expect(event.action).toBe("E");
    expect(event.outcome).toBe("0");
  });

  it("holds neither the question nor the Cypher, only their hashes", () => {
    expect(text).not.toContain("Erika");
    expect(text).not.toContain("1961");
    expect(text).not.toContain("MATCH");
    expect(text).toContain(sha256Hex(QUESTION));
    expect(text).toContain(sha256Hex(CYPHER));
  });

  it("marks a refused query as a failure with its reason", () => {
    const refused = buildQueryAuditEvent(
      input({
        outcome: "refused",
        reason: "ODRL re-identification prohibition",
      }),
      { id: "e2", recorded: "2026-10-04T12:00:00.000Z" },
    );
    expect(refused.outcome).toBe("4");
    expect(refused.outcomeDesc).toBe("ODRL re-identification prohibition");
  });

  it("records federated contributors and suppression", () => {
    const fed = JSON.stringify(
      buildQueryAuditEvent(
        input({
          federated: {
            contributors: ["SPE-1", "SPE-2"],
            aggregateSuppressed: true,
            suppressionReason: "contributor_k_violation",
          },
        }),
        { id: "e3", recorded: "2026-10-04T12:00:00.000Z" },
      ),
    );
    expect(fed).toContain("SPE-1,SPE-2");
    expect(fed).toContain("contributor_k_violation");
  });
});

describe("verifyChain", () => {
  it("accepts an untouched chain and reports its head", () => {
    const chain = chainOf(3);
    expect(verifyChain(chain)).toEqual({
      ok: true,
      count: 3,
      head: chain[2].hash,
    });
  });

  it("accepts the empty chain", () => {
    expect(verifyChain([])).toEqual({ ok: true, count: 0, head: GENESIS_HASH });
  });

  it("finds a record whose content was changed", () => {
    const chain = chainOf(3);
    chain[1] = {
      ...chain[1],
      resource: { ...chain[1].resource, outcome: "4" },
    };
    expect(verifyChain(chain)).toMatchObject({ ok: false, seq: 2 });
  });

  it("finds a record that was removed", () => {
    const chain = chainOf(3);
    chain.splice(1, 1);
    expect(verifyChain(chain)).toMatchObject({ ok: false, seq: 3 });
  });

  it("finds a record re-hashed after a change, by the next record's link", () => {
    const chain = chainOf(3);
    const forged = chainEvent(
      { ...chain[1].resource, outcome: "4" },
      QUERY_CHAIN,
      2,
      chain[1].prevHash,
    );
    chain[1] = forged;
    expect(verifyChain(chain)).toMatchObject({ ok: false, seq: 3 });
  });
});

describe("appendQueryAudit", () => {
  function fakeDriver(head: { seq: number; head: string }) {
    const run = vi
      .fn()
      .mockResolvedValueOnce({
        records: [{ get: (k: string) => (k === "seq" ? head.seq : head.head) }],
      })
      .mockResolvedValue({ records: [] });
    const executeWrite = vi.fn(
      async (work: (tx: { run: typeof run }) => unknown) => work({ run }),
    );
    const close = vi.fn();
    // session.run creates the dedupe index before a keyed write (#1451).
    const indexRun = vi.fn().mockResolvedValue({ records: [] });
    return {
      run,
      close,
      driver: {
        session: vi.fn(() => ({ executeWrite, close, run: indexRun })),
      },
    };
  }

  // #571: a record written while serving a k6 request names the run, inside
  // the hash; the run comes from X-Load-Test through the request context.
  it("stamps the load test run of the request it is written in", async () => {
    const inRequest = (loadTest?: string) =>
      new Promise<ChainedEvent>((resolve, reject) => {
        setDriver(fakeDriver({ seq: 1, head: "c".repeat(64) }).driver as never);
        const req = {
          path: "/nlq",
          method: "POST",
          baseUrl: "",
          header: (h: string) =>
            h.toLowerCase() === "x-load-test" ? loadTest : undefined,
        };
        const res = { on: vi.fn(), statusCode: 200 };
        requestLogging({ info: vi.fn(), error: vi.fn() } as never)(
          req as never,
          res as never,
          () => {
            appendQueryAudit(input()).then(resolve, reject);
          },
        );
      });

    const marked = await inRequest("20261006-1300-load-aca");
    expect(JSON.stringify(marked.resource)).toContain(
      '{"type":"loadTest","valueString":"20261006-1300-load-aca"}',
    );
    expect(marked.hash).toBe(
      chainEvent(marked.resource, QUERY_CHAIN, marked.seq, marked.prevHash)
        .hash,
    );
    const plain = await inRequest(undefined);
    expect(JSON.stringify(plain.resource)).not.toContain("loadTest");
  });

  it("locks the head, extends it by one and stores the hash", async () => {
    const prev = "a".repeat(64);
    const fake = fakeDriver({ seq: 41, head: prev });
    setDriver(fake.driver as never);

    const event = await appendQueryAudit(input());

    expect(fake.run.mock.calls[0][0]).toMatch(
      /SET c\.lockedAt[\s\S]*RETURN c\.seq/,
    );
    expect(event.seq).toBe(42);
    expect(event.prevHash).toBe(prev);
    expect(event.hash).toBe(
      chainEvent(event.resource, QUERY_CHAIN, 42, prev).hash,
    );
    const written = fake.run.mock.calls[1][1].events[0];
    expect(written.hash).toBe(event.hash);
    expect(written.resource).not.toContain("Erika");
    const heads = fake.run.mock.calls[2][1].heads;
    expect(heads).toEqual([
      { chain: QUERY_CHAIN, seq: neo4j.int(42), head: event.hash },
    ]);
    expect(fake.close).toHaveBeenCalled();
  });

  // #519: records queued while a transaction runs go out together, in one
  // transaction, each with its own place in the chain.
  it("writes concurrent records in one transaction, chained in order", async () => {
    const prev = "b".repeat(64);
    const fake = fakeDriver({ seq: 7, head: prev });
    setDriver(fake.driver as never);

    const [first, second, third] = await Promise.all([
      appendQueryAudit(input()),
      appendQueryAudit({ ...input(), question: "second" }),
      appendQueryAudit({ ...input(), question: "third" }),
    ]);

    const session = fake.driver.session.mock.results[0].value;
    expect(fake.driver.session).toHaveBeenCalledTimes(1);
    expect(session.executeWrite).toHaveBeenCalledTimes(1);
    expect([first.seq, second.seq, third.seq]).toEqual([8, 9, 10]);
    expect(first.prevHash).toBe(prev);
    expect(second.prevHash).toBe(first.hash);
    expect(third.prevHash).toBe(second.hash);
    const rows = fake.run.mock.calls[1][1].events;
    expect(
      rows.map((r: { seq: { toNumber(): number } }) => r.seq.toNumber()),
    ).toEqual([8, 9, 10]);
    expect(fake.run.mock.calls[2][1].heads).toEqual([
      { chain: QUERY_CHAIN, seq: neo4j.int(10), head: third.hash },
    ]);
  });

  it("rejects every record of a batch whose transaction fails", async () => {
    const close = vi.fn();
    setDriver({
      session: () => ({
        executeWrite: vi.fn().mockRejectedValue(new Error("deadlock")),
        close,
      }),
    } as never);
    const results = await Promise.allSettled([
      appendQueryAudit(input()),
      appendQueryAudit({ ...input(), question: "second" }),
    ]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("writes the same dedupe key once per batch and returns the first record for the second", async () => {
    const prev = "c".repeat(64);
    const fake = fakeDriver({ seq: 0, head: prev });
    setDriver(fake.driver as never);
    const resource = (id: string) => ({
      id,
      recorded: "2026-10-05T08:00:00Z",
      k: 1,
    });
    const [a, b] = await Promise.all([
      appendAuditEvent("dsp", resource("e1"), {
        participantId: "p",
        outcome: "success",
        dedupeKey: "evt-1",
      }),
      appendAuditEvent("dsp", resource("e2"), {
        participantId: "p",
        outcome: "success",
        dedupeKey: "evt-1",
      }),
    ]);
    expect(a.seq).toBe(1);
    expect(b).toEqual({ ...a, duplicate: true });
    // lock, dedupe lookup, one row written, heads
    expect(fake.run.mock.calls[1][0]).toMatch(/UNWIND \$keys/);
    expect(fake.run.mock.calls[2][1].events).toHaveLength(1);
  });

  it("rejects when the write fails, so the caller can refuse to answer", async () => {
    const close = vi.fn();
    setDriver({
      session: () => ({
        executeWrite: vi.fn().mockRejectedValue(new Error("Neo4j unavailable")),
        close,
      }),
    } as never);
    await expect(appendQueryAudit(input())).rejects.toThrow(
      "Neo4j unavailable",
    );
    expect(close).toHaveBeenCalled();
  });
});

// #1451: the dedupe lookup read every AuditEvent of every chain, inside the
// transaction that holds the head lock, so each connector callback took
// longer the longer the trail. A (chain, dedupeKey) index makes it a seek.
describe("the dedupe lookup's index", () => {
  function keyedDriver(indexRun: ReturnType<typeof vi.fn>) {
    const order: string[] = [];
    const run = vi.fn().mockImplementation((q: string) => {
      order.push(q === DEDUPE_LOOKUP ? "lookup" : "tx");
      return Promise.resolve(
        q.includes("RETURN c.seq")
          ? {
              records: [
                { get: (k: string) => (k === "seq" ? 0 : "0".repeat(64)) },
              ],
            }
          : { records: [] },
      );
    });
    const executeWrite = vi.fn(
      async (work: (tx: { run: typeof run }) => unknown) => work({ run }),
    );
    indexRun.mockImplementation(async () => {
      order.push("index");
      return { records: [] };
    });
    return {
      run,
      order,
      driver: {
        session: vi.fn(() => ({ run: indexRun, executeWrite, close: vi.fn() })),
      },
    };
  }
  const keyed = (key: string) =>
    appendAuditEvent(
      "dsp",
      { id: key, recorded: "2026-12-22T18:00:00.000Z", k: key },
      { participantId: "p", outcome: "success", dedupeKey: key },
    );

  beforeEach(() => {
    resetSharedReads();
  });

  it("is created before the first keyed write, once per process", async () => {
    const indexRun = vi.fn();
    const fake = keyedDriver(indexRun);
    setDriver(fake.driver as never);

    await keyed("evt-1");
    await keyed("evt-2");

    expect(indexRun).toHaveBeenCalledTimes(1);
    expect(indexRun).toHaveBeenCalledWith(DEDUPE_INDEX);
    expect(fake.order[0]).toBe("index");
    expect(DEDUPE_INDEX).toContain("ON (e.chain, e.dedupeKey)");
  });

  it("is not asked for by a record without a key", async () => {
    const indexRun = vi.fn();
    const fake = keyedDriver(indexRun);
    setDriver(fake.driver as never);

    await appendQueryAudit(input());

    expect(indexRun).not.toHaveBeenCalled();
  });

  it("is what the transaction's lookup runs on", async () => {
    const fake = keyedDriver(vi.fn());
    setDriver(fake.driver as never);

    await keyed("evt-3");

    expect(fake.run.mock.calls[1][0]).toBe(DEDUPE_LOOKUP);
    expect(DEDUPE_LOOKUP).toMatch(
      /MATCH \(e:AuditEvent \{chain: k\.chain, dedupeKey: k\.key\}\)/,
    );
  });

  it("does not stop a write when it cannot be created, and is tried again a minute later, not on every write", async () => {
    const indexRun = vi.fn();
    const fake = keyedDriver(indexRun);
    indexRun.mockRejectedValueOnce(new Error("schema lock timeout"));
    setDriver(fake.driver as never);
    const t0 = Date.parse("2026-12-22T18:00:00.000Z");
    const now = vi.spyOn(Date, "now").mockReturnValue(t0);
    try {
      const first = await keyed("evt-4");
      expect(first.seq).toBe(1);
      expect(indexRun).toHaveBeenCalledTimes(1);

      now.mockReturnValue(t0 + INDEX_RETRY_MS - 1);
      const second = await keyed("evt-5");
      expect(second.seq).toBe(1);
      expect(indexRun).toHaveBeenCalledTimes(1);

      now.mockReturnValue(t0 + INDEX_RETRY_MS);
      await keyed("evt-6");
      expect(indexRun).toHaveBeenCalledTimes(2);

      // Created now: no further attempts.
      await keyed("evt-7");
      expect(indexRun).toHaveBeenCalledTimes(2);
    } finally {
      now.mockRestore();
    }
  });

  it("is declared in init-schema.cypher as the proxy creates it", () => {
    const schema = readFileSync(
      new URL("../../../neo4j/init-schema.cypher", import.meta.url),
      "utf8",
    );
    expect(schema).toContain(`${DEDUPE_INDEX};`);
    expect(schema).toContain(`${STATS_INDEX};`);
  });
});
