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
 * Counts inside maps and lists, and rows that carry maps (#1236).
 *
 * The mask used to look at a row's top-level numbers only, so
 * `RETURN {n: count(p)}` or `RETURN collect(n)` let a count below k out
 * whole; and the proxy turns only top-level driver Integers into numbers, so
 * a nested count was an object besides. Row-level grouping compared values
 * as `${v}`, which made every map "[object Object]": k different persons
 * returned as maps formed one group of k and passed.
 */
import { describe, it, expect } from "vitest";
import neo4j from "neo4j-driver";
import {
  federatedAnswer,
  plainValue,
  suppressSmallCells,
  suppressSmallGroups,
} from "@health-dataspace/query-rules";

const K = 5;

describe("suppressSmallCells at any depth", () => {
  it("masks a count inside a map", () => {
    const out = suppressSmallCells([{ stats: { n: 3, gender: "female" } }], K);
    expect(out.rows[0].stats).toEqual({ n: "<5", gender: "female" });
    expect(out.filtered).toBe(1);
    expect(out.suppressionReason).toBe("small_cells");
  });

  it("masks counts inside a list and inside maps in a list", () => {
    const out = suppressSmallCells(
      [
        {
          counts: [2, 9],
          byGender: [
            { gender: "female", n: 8 },
            { gender: "male", n: 1, pct: 11.1 },
          ],
        },
      ],
      K,
    );
    expect(out.rows[0].counts).toEqual(["<5", 9]);
    expect(out.rows[0].byGender).toEqual([
      { gender: "female", n: 8 },
      { gender: "male", n: "<5", pct: "<5" },
    ]);
    expect(out.filtered).toBe(2);
  });

  it("masks a nested count that is still a driver Integer", () => {
    const out = suppressSmallCells(
      [{ stats: { n: neo4j.int(2), total: neo4j.int(40) } }],
      K,
    );
    expect(out.rows[0].stats).toEqual({ n: "<5", total: 40 });
  });

  it("leaves a nested score and a count of zero or k and over", () => {
    const out = suppressSmallCells(
      [{ m: { score: 3, zero: 0, n: 5, deep: { list: [[4]] } } }],
      K,
    );
    expect(out.rows[0].m).toEqual({
      score: 3,
      zero: 0,
      n: 5,
      deep: { list: [["<5"]] },
    });
  });

  it("keeps a top-level row as before", () => {
    const out = suppressSmallCells(
      [{ _source: "SPE-1", gender: "male", n: 2, pct: 20 }],
      K,
    );
    expect(out.rows[0]).toEqual({
      _source: "SPE-1",
      gender: "male",
      n: "<5",
      pct: "<5",
    });
  });

  it("is what a federation answer applies to a count beside its map", () => {
    // A count only inside a map is refused before the mask (answer-shape.ts);
    // returned as a column too, the map is computed from it and goes with it.
    const out = federatedAnswer(
      "MATCH (p:Patient) RETURN count(p) AS n, {n: count(p)} AS m",
      [{ source: "SPE-1", records: [{ _source: "SPE-1", n: 3, m: { n: 3 } }] }],
      K,
    );
    expect(out.rows[0]).toEqual({ _source: "SPE-1", n: "<5", m: "<5" });
  });
});

describe("suppressSmallGroups compares maps by their contents", () => {
  const persons = (names: string[]) =>
    names.map((name) => ({ p: { name, birthYear: 1970 } }));

  it("drops k different persons returned as maps", () => {
    const out = suppressSmallGroups(
      [{ source: "SPE-1", records: persons(["A", "B", "C", "D", "E"]) }],
      K,
    );
    expect(out.rows).toEqual([]);
    expect(out.filtered).toBe(5);
  });

  it("keeps k equal maps, whatever their key order", () => {
    const rows = [
      ...Array.from({ length: 3 }, () => ({ m: { a: 1, b: 2 } })),
      ...Array.from({ length: 2 }, () => ({ m: { b: 2, a: 1 } })),
    ];
    const out = suppressSmallGroups([{ source: "SPE-1", records: rows }], K);
    expect(out.rows).toHaveLength(5);
  });

  it("tells a list from the same text", () => {
    const out = suppressSmallGroups(
      [
        {
          source: "SPE-1",
          records: [
            ...Array.from({ length: 3 }, () => ({ v: ["a", "b"] })),
            ...Array.from({ length: 2 }, () => ({ v: "a,b" })),
          ],
        },
      ],
      K,
    );
    expect(out.rows).toEqual([]);
  });
});

describe("plainValue", () => {
  it("makes driver Integers numbers at any depth", () => {
    expect(
      plainValue({ a: [neo4j.int(1), { b: neo4j.int(7) }], c: "x" }),
    ).toEqual({ a: [1, { b: 7 }], c: "x" });
  });
});
