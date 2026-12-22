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
 * The connector's callbacks on the dsp chain (#1451). EDC 1.0 sends them one
 * at a time and waits for each answer, so each answer has to come as soon as
 * its record is committed, and not before: the record is the evidence
 * (ADR-045), and the state the negotiate page shows follows the record
 * (ADR-111 decision 4). The route runs here against an in-memory Neo4j that
 * lets one transaction at a time hold the chain head, as the head node's
 * write lock does, and the chain is read back and verified.
 */
import neo4j from "neo4j-driver";
import supertest from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEDUPE_INDEX,
  DEDUPE_LOOKUP,
  GENESIS_HASH,
  auditType,
  resetSharedReads,
  verifyChain,
  type ChainedEvent,
} from "../src/audit-chain.js";
import { setDriver } from "../src/db.js";
import {
  lastDspSignal,
  onDspSignal,
  resetDspSignals,
} from "../src/dsp-signals.js";
import { logger } from "../src/logger.js";

const { app } = await import("../src/index.js");
const request = supertest(app);

interface Row {
  chain: string;
  seq: number;
  prevHash: string;
  hash: string;
  resource: string;
  dedupeKey: string | null;
}

type Params = Record<string, unknown>;
const num = (v: unknown) =>
  neo4j.isInt(v) ? (v as { toNumber(): number }).toNumber() : Number(v);
const record = (values: Record<string, unknown>) => ({
  get: (k: string) => values[k],
});

/** Neo4j as the chain writer uses it: the four statements of a batch, one transaction at a time. */
class FakeNeo4j {
  heads = new Map<string, { seq: number; head: string }>();
  rows: Row[] = [];
  /** What reached the database, in order: "index" or "tx". */
  log: string[] = [];
  /** Fails the next transaction instead of committing it. */
  failNext = false;
  /** Holds every commit until it resolves. */
  gate: Promise<void> | null = null;
  private lock: Promise<void> = Promise.resolve();

  driver() {
    return {
      session: () => ({
        run: async (statement: string) => {
          this.log.push(statement === DEDUPE_INDEX ? "index" : statement);
          return { records: [] };
        },
        executeWrite: <T>(work: (tx: unknown) => Promise<T>) =>
          this.transaction(work),
        close: async () => undefined,
      }),
    };
  }

  private async transaction<T>(work: (tx: unknown) => Promise<T>): Promise<T> {
    const before = this.lock;
    let release!: () => void;
    this.lock = new Promise<void>((r) => (release = r));
    await before;
    try {
      this.log.push("tx");
      const staged = {
        rows: [] as Row[],
        heads: new Map<string, { seq: number; head: string }>(),
      };
      const result = await work({
        run: async (q: string, p: Params = {}) => this.run(q, p, staged),
      });
      if (this.gate) await this.gate;
      if (this.failNext) {
        this.failNext = false;
        throw new Error("Neo4j unavailable");
      }
      this.rows.push(...staged.rows);
      for (const [chain, head] of staged.heads) this.heads.set(chain, head);
      return result;
    } finally {
      release();
    }
  }

  private run(
    q: string,
    p: Params,
    staged: { rows: Row[]; heads: Map<string, { seq: number; head: string }> },
  ) {
    if (q.includes("MERGE (c:AuditChain")) {
      const head = this.heads.get(String(p.chain)) ?? {
        seq: 0,
        head: GENESIS_HASH,
      };
      return {
        records: [record({ seq: neo4j.int(head.seq), head: head.head })],
      };
    }
    if (q === DEDUPE_LOOKUP) {
      const keys = p.keys as Array<{ chain: string; key: string }>;
      return {
        records: keys.flatMap((k) =>
          this.rows
            .filter((r) => r.chain === k.chain && r.dedupeKey === k.key)
            .map((r) =>
              record({
                chain: r.chain,
                key: r.dedupeKey,
                seq: neo4j.int(r.seq),
                prevHash: r.prevHash,
                hash: r.hash,
                resource: r.resource,
              }),
            ),
        ),
      };
    }
    if (q.includes("CREATE (e:AuditEvent")) {
      for (const ev of p.events as Params[]) {
        staged.rows.push({
          chain: String(ev.chain),
          seq: num(ev.seq),
          prevHash: String(ev.prevHash),
          hash: String(ev.hash),
          resource: String(ev.resource),
          dedupeKey: (ev.dedupeKey as string | null) ?? null,
        });
      }
      return { records: [] };
    }
    if (q.includes("MATCH (c:AuditChain {id: h.chain})")) {
      for (const h of p.heads as Params[]) {
        staged.heads.set(String(h.chain), {
          seq: num(h.seq),
          head: String(h.head),
        });
      }
      return { records: [] };
    }
    throw new Error(`unexpected statement: ${q}`);
  }

  /** The chain as a verifier reads it: in seq order, from its first record. */
  chain(name = "dsp"): ChainedEvent[] {
    return this.rows
      .filter((r) => r.chain === name)
      .sort((a, b) => a.seq - b.seq)
      .map((r) => ({
        chain: r.chain,
        seq: r.seq,
        prevHash: r.prevHash,
        hash: r.hash,
        resource: JSON.parse(r.resource),
      }));
  }
}

const T0 = Date.parse("2026-12-22T18:43:00.000Z");
const STATES = ["Initiated", "Requested", "Agreed", "Verified", "Finalized"];

/** An EDC 1.0 callback envelope, as CallbackHttpClient posts it. */
function callback(state: string, negotiationId: string, at: number) {
  return {
    id: `evt-${negotiationId}-${state}`,
    at,
    type: `ContractNegotiation${state}`,
    payload: {
      contractNegotiationId: negotiationId,
      participantContextId: "pharmaco",
      counterPartyId: "did:web:identityhub%3A7083:alpha-klinik",
    },
  };
}

const post = (body: object) => request.post("/audit/dsp").send(body);

let fake: FakeNeo4j;

beforeEach(() => {
  fake = new FakeNeo4j();
  setDriver(fake.driver() as never);
  resetSharedReads();
  resetDspSignals();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /audit/dsp keeps the chain whole", () => {
  it("records callbacks sent one at a time in the order they were sent, as one unbroken chain", async () => {
    const sent: string[] = [];
    for (const negotiation of ["neg-a", "neg-b"]) {
      for (const [i, state] of STATES.entries()) {
        const res = await post(callback(state, negotiation, T0 + i * 1_000));
        expect(res.status).toBe(201);
        sent.push(`contract-negotiation.${state.toLowerCase()}`);
        expect(res.body.seq).toBe(sent.length);
      }
    }
    const chain = fake.chain();
    expect(verifyChain(chain)).toEqual({
      ok: true,
      count: 10,
      head: fake.heads.get("dsp")?.head,
    });
    expect(chain.map((e) => auditType(e.resource))).toEqual(sent);
  });

  it("records callbacks that arrive together, each once, in one unbroken chain", async () => {
    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        post(callback("Agreed", `neg-${i}`, T0 + i)),
      ),
    );
    expect(answers.map((r) => r.status)).toEqual(Array(20).fill(201));
    expect(answers.map((r) => r.body.seq).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
    expect(verifyChain(fake.chain())).toMatchObject({ ok: true, count: 20 });
  });

  it("records a retried callback once and answers it with the first record", async () => {
    const first = await post(callback("Agreed", "neg-r", T0)).expect(201);
    const again = await post(callback("Agreed", "neg-r", T0)).expect(201);
    expect(again.body).toEqual(first.body);
    expect(fake.chain()).toHaveLength(1);
  });

  it("leaves a callback whose write failed off the chain, and the next one extends the same head", async () => {
    await post(callback("Requested", "neg-f", T0)).expect(201);
    fake.failNext = true;
    await post(callback("Agreed", "neg-f", T0 + 1_000)).expect(503);
    const next = await post(callback("Verified", "neg-f", T0 + 2_000)).expect(
      201,
    );
    expect(next.body.seq).toBe(2);
    expect(verifyChain(fake.chain())).toMatchObject({ ok: true, count: 2 });
    expect(fake.chain().map((e) => auditType(e.resource))).toEqual([
      "contract-negotiation.requested",
      "contract-negotiation.verified",
    ]);
  });

  it("creates the dedupe index once, before the first callback's transaction", async () => {
    for (const [i, state] of STATES.entries()) {
      await post(callback(state, "neg-i", T0 + i)).expect(201);
    }
    expect(fake.log.filter((s) => s === "index")).toHaveLength(1);
    expect(fake.log[0]).toBe("index");
  });
});

describe("POST /audit/dsp and the live state", () => {
  it("signals a state only once its record is committed, at the connector's time", async () => {
    let release!: () => void;
    fake.gate = new Promise<void>((r) => (release = r));
    // supertest sends on `then`, so start the request now.
    const answer = post(callback("Finalized", "neg-s", T0 + 4_200)).then(
      (r) => r,
    );
    let beforeCommit: unknown;
    try {
      await vi.waitFor(() => expect(fake.log).toContain("tx"));
      beforeCommit = lastDspSignal("neg-s");
    } finally {
      // Always: a commit left waiting would hold every later test's write.
      release();
    }
    expect(beforeCommit).toBeUndefined();
    expect((await answer).status).toBe(201);
    expect(lastDspSignal("neg-s")).toEqual({
      process: "contract-negotiation",
      processId: "neg-s",
      event: "finalized",
      at: new Date(T0 + 4_200).toISOString(),
    });
  });

  it("signals the states in the order the connector sent them", async () => {
    const seen: string[] = [];
    const off = onDspSignal("neg-o", (s) => seen.push(s.event));
    for (const [i, state] of STATES.entries()) {
      await post(callback(state, "neg-o", T0 + i * 500)).expect(201);
    }
    off();
    expect(seen).toEqual(STATES.map((s) => s.toLowerCase()));
  });

  it("signals nothing for a callback whose write failed", async () => {
    fake.failNext = true;
    await post(callback("Agreed", "neg-x", T0)).expect(503);
    expect(lastDspSignal("neg-x")).toBeUndefined();
  });
});

describe("the audit log line of a callback", () => {
  it("says how long after the connector reported it the record was on the chain", async () => {
    const info = vi.spyOn(logger, "info");
    await post(callback("Agreed", "neg-l", Date.now() - 2_000)).expect(201);
    await post({
      source: "hub-ui",
      process: "contract-negotiation",
      event: "requested",
      outcome: "success",
      processId: "neg-l",
    }).expect(201);
    const recorded = info.mock.calls
      .filter((call) => call[1] === "audit recorded")
      .map((call) => (call[0] as { audit: { lag_ms?: number } }).audit);
    expect(recorded).toHaveLength(2);
    expect(recorded[0].lag_ms).toBeGreaterThanOrEqual(2_000);
    expect(recorded[0].lag_ms).toBeLessThan(60_000);
    expect(recorded[1]).not.toHaveProperty("lag_ms");
  });
});
