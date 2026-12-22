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
 * The lookup that keeps a retried connector callback off the chain twice
 * seeks the (chain, dedupeKey) index on a real Neo4j (5.26 Community,
 * ADR-029), and no longer scans every audit record (#1451). It creates the
 * index the proxy creates, IF NOT EXISTS, and writes no node: the lookup is
 * only explained, never run. Skipped unless NEO4J_IT_BOLT points at a Neo4j,
 * for example:
 *
 *   NEO4J_IT_BOLT=bolt://localhost:7687 npx vitest run __tests__/audit-dedupe-index.neo4j.test.ts
 */
import neo4j from "neo4j-driver";
import { afterAll, describe, expect, it } from "vitest";
import { DEDUPE_INDEX, DEDUPE_LOOKUP } from "../src/audit-chain.js";

const BOLT = process.env.NEO4J_IT_BOLT;

interface Plan {
  operatorType: string;
  children: Plan[];
}

function operators(plan: Plan): string[] {
  return [plan.operatorType, ...plan.children.flatMap(operators)];
}

describe.skipIf(!BOLT)("the dedupe lookup on Neo4j", () => {
  const driver = neo4j.driver(
    BOLT ?? "bolt://localhost:7687",
    neo4j.auth.basic(
      process.env.NEO4J_USER ?? "neo4j",
      process.env.NEO4J_PASSWORD ?? "healthdataspace",
    ),
  );
  afterAll(() => driver.close());

  it("seeks the (chain, dedupeKey) index instead of scanning every AuditEvent", async () => {
    const session = driver.session({ database: "neo4j" });
    try {
      await session.run(DEDUPE_INDEX);
      await session.run("CALL db.awaitIndexes(60)");
      const explained = await session.run(`EXPLAIN ${DEDUPE_LOOKUP}`, {
        keys: [{ chain: "dsp", key: "evt-probe" }],
      });
      const ops = operators(explained.summary.plan as unknown as Plan);
      expect(ops.some((op) => op.startsWith("NodeIndexSeek"))).toBe(true);
      expect(ops.some((op) => op.startsWith("NodeByLabelScan"))).toBe(false);
    } finally {
      await session.close();
    }
  }, 60_000);
});
