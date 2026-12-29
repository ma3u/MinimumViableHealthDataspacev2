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
 * The audit trail's transfer and negotiation queries against a real Neo4j,
 * inside a transaction that is rolled back, so the graph is left as it was.
 *
 * Skipped unless AUDIT_TRAIL_IT_BOLT points at a Neo4j (empty or seeded):
 *
 *   AUDIT_TRAIL_IT_BOLT=bolt://localhost:7687 npx vitest run __tests__/unit/lib/audit-trail.neo4j.test.ts
 */
import neo4j, { type ProfiledPlan, type Transaction } from "neo4j-driver";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { negotiationsCypher, transfersCypher } from "@/lib/audit-trail";

const BOLT = process.env.AUDIT_TRAIL_IT_BOLT;
const PREFIX = "it-audit-trail-";
const RECORDS = 300;
const EVENTS = 300;
const LIMIT = 5;

/** The most rows any step of the plan produced. */
function maxRows(plan: ProfiledPlan): number {
  return Math.max(plan.rows, ...plan.children.map(maxRows));
}

const LISTS = [
  { kind: "transfers", cypher: transfersCypher, alias: "t", key: "transfer" },
  {
    kind: "negotiations",
    cypher: negotiationsCypher,
    alias: "n",
    key: "negotiation",
  },
] as const;

describe.skipIf(!BOLT)("the audit trail's queries on Neo4j", () => {
  const driver = neo4j.driver(
    BOLT ?? "bolt://localhost:7687",
    neo4j.auth.basic(
      process.env.NEO4J_USER ?? "neo4j",
      process.env.NEO4J_PASSWORD ?? "healthdataspace",
    ),
  );
  const session = driver.session();
  let tx: Transaction;

  beforeAll(async () => {
    tx = session.beginTransaction();
    // Every record shares one contract with every event, as on a hub where
    // load tests reuse an agreement. The years 2999 and later put them ahead
    // of anything a seeded graph holds.
    await tx.run(
      `CREATE (consumer:Participant {participantId: $prefix + 'consumer', name: 'PharmaCo Research AG', country: 'DE'})
       CREATE (provider:Participant {participantId: $prefix + 'provider', name: 'AlphaKlinik Berlin', country: 'DE'})
       CREATE (ds:HealthDataset {datasetId: $prefix + 'ds', title: 'Encounters'})
       FOREACH (i IN range(1, $records) |
         CREATE (:DataTransfer {id: $prefix + i, contractId: $prefix + 'c', consumerDid: $prefix + 'consumer', providerDid: $prefix + 'provider', timestamp: toString(datetime('2999-01-01T00:00:00Z') + duration({minutes: i}))})-[:TRANSFERS]->(ds)
         CREATE (:ContractNegotiation {id: $prefix + i, contractId: $prefix + 'c', consumerDid: $prefix + 'consumer', providerDid: $prefix + 'provider', timestamp: toString(datetime('2999-01-01T00:00:00Z') + duration({minutes: i}))})-[:FOR_ASSET]->(ds))
       FOREACH (i IN range(1, $events) |
         CREATE (:TransferEvent {eventId: $prefix + 'e-' + i, contractId: $prefix + 'c'}))
       // The newest of all: no asset, a party nobody knows, no audit event.
       CREATE (:DataTransfer {id: $prefix + 'bare', contractId: $prefix + 'none', consumerDid: $prefix + 'unknown', timestamp: '3000-01-01T00:00:00Z'})
       CREATE (:ContractNegotiation {id: $prefix + 'bare', contractId: $prefix + 'none', consumerDid: $prefix + 'unknown', timestamp: '3000-01-01T00:00:00Z'})`,
      { prefix: PREFIX, records: RECORDS, events: EVENTS },
    );
  });

  afterAll(async () => {
    await tx.rollback();
    await session.close();
    await driver.close();
  });

  for (const { kind, cypher, alias, key } of LISTS) {
    const ours = `WHERE ${alias}.id STARTS WITH $prefix`;
    const params = { prefix: PREFIX, limit: neo4j.int(LIMIT) };

    it(`lists the newest ${kind} with their parties, asset and event count`, async () => {
      const result = await tx.run(cypher(ours), params);
      const rows = result.records.map((r) => {
        const row = r.get(key) as Record<string, unknown>;
        return [
          row.id,
          row.consumerName,
          row.providerName,
          row.asset,
          neo4j.integer.toNumber(row.accessLogCount as number),
        ];
      });

      const full = (i: number) => [
        `${PREFIX}${i}`,
        "PharmaCo Research AG",
        "AlphaKlinik Berlin",
        "Encounters",
        EVENTS,
      ];
      expect(rows).toEqual([
        [`${PREFIX}bare`, null, null, null, 0],
        full(RECORDS),
        full(RECORDS - 1),
        full(RECORDS - 2),
        full(RECORDS - 3),
      ]);
    });

    it(`never builds a row for each pair of ${kind} and audit events`, async () => {
      const result = await tx.run(`PROFILE ${cypher(ours)}`, params);
      const plan = result.summary.profile;
      expect(plan).not.toBe(false);
      // Counted before the limit, this gave RECORDS x EVENTS = 90,000 rows.
      expect(maxRows(plan as ProfiledPlan)).toBeLessThan(RECORDS * EVENTS);
    });
  }
});
