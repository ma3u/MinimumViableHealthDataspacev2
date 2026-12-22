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
 * The EDC dashboard drew every panel as 0 on 2026-12-22: each of its panels
 * asked /audit/chains/dsp/stats for the same range, every minute, and each
 * count read all 46,811 records of the dsp chain because nothing indexed
 * `recorded`. Grafana gave up after 60 s. Identical counts now share one read
 * and the proxy creates the (chain, recorded) index before the first count.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Driver } from "neo4j-driver";
import { setDriver } from "../src/db.js";
import {
  STATS_INDEX,
  READ_TTL_MS,
  chainStats,
  resetSharedReads,
} from "../src/audit-chain.js";

const run = vi.fn();
const fakeDriver = {
  session: () => ({ run, close: vi.fn() }),
} as unknown as Driver;

const record = (at: number, code: string, outcome = "0") => ({
  get: (k: string) =>
    k === "at" ? at : JSON.stringify({ subtype: [{ code }], outcome: outcome }),
});

/** What the driver gives back: awaited for the index, streamed for a count. */
const answer = (records: ReturnType<typeof record>[]) => ({
  async *[Symbol.asyncIterator]() {
    yield* records;
  },
});

const countQueries = () =>
  run.mock.calls.filter(([q]) => String(q).includes("MATCH (e:AuditEvent"))
    .length;

beforeEach(() => {
  run.mockReset();
  run.mockImplementation((q: string) =>
    String(q).startsWith("CREATE INDEX")
      ? Promise.resolve()
      : answer([
          record(1_000, "contract-negotiation.requested"),
          record(2_000, "transfer-process.started"),
        ]),
  );
  setDriver(fakeDriver);
  resetSharedReads();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("chainStats", () => {
  it("creates the (chain, recorded) index before it counts", async () => {
    await chainStats("dsp", 0, 10_000, 60);
    expect(run.mock.calls[0][0]).toBe(STATS_INDEX);
    expect(STATS_INDEX).toContain("ON (e.chain, e.recorded)");
  });

  it("answers ten panels asking at once with one read", async () => {
    const answers = await Promise.all(
      Array.from({ length: 10 }, () => chainStats("dsp", 0, 10_000, 60)),
    );
    expect(countQueries()).toBe(1);
    expect(answers[9].totals).toEqual([
      { type: "contract-negotiation.requested", outcome: "success", count: 1 },
      { type: "transfer-process.started", outcome: "success", count: 1 },
    ]);
  });

  it("reads again once the count is older than the TTL", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_800_000_000_000);
    await chainStats("dsp", 0, 10_000, 60);
    vi.setSystemTime(1_800_000_000_000 + READ_TTL_MS - 1);
    await chainStats("dsp", 0, 10_000, 60);
    expect(countQueries()).toBe(1);
    vi.setSystemTime(1_800_000_000_000 + READ_TTL_MS);
    await chainStats("dsp", 0, 10_000, 60);
    expect(countQueries()).toBe(2);
  });

  it("does not share a count across chains or ranges", async () => {
    await chainStats("dsp", 0, 10_000, 60);
    await chainStats("query", 0, 10_000, 60);
    await chainStats("dsp", 0, 20_000, 60);
    expect(countQueries()).toBe(3);
  });

  it("does not keep a failed read", async () => {
    run.mockImplementation((q: string) => {
      if (String(q).startsWith("CREATE INDEX")) return Promise.resolve();
      throw new Error("Neo4j gone");
    });
    await expect(chainStats("dsp", 0, 10_000, 60)).rejects.toThrow(
      "Neo4j gone",
    );
    run.mockImplementation(() => answer([]));
    await expect(chainStats("dsp", 0, 10_000, 60)).resolves.toMatchObject({
      series: [],
    });
  });

  it("still counts when the index cannot be created", async () => {
    run.mockImplementation((q: string) => {
      if (String(q).startsWith("CREATE INDEX")) throw new Error("no rights");
      return answer([record(1_000, "transfer-process.completed")]);
    });
    const stats = await chainStats("dsp", 0, 10_000, 60);
    expect(stats.totals).toHaveLength(1);
  });
});
