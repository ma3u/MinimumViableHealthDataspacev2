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
 * The activity report's applications query against a real Neo4j, inside a
 * transaction that is rolled back, so the graph is left as it was.
 *
 * Skipped unless ACTIVITY_REPORT_IT_BOLT points at a Neo4j (empty or seeded):
 *
 *   ACTIVITY_REPORT_IT_BOLT=bolt://localhost:7687 npx vitest run __tests__/unit/lib/activity-report.neo4j.test.ts
 */
import neo4j, { type ProfiledPlan, type Transaction } from "neo4j-driver";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APPLICATIONS_CYPHER } from "@/lib/activity-report";

const BOLT = process.env.ACTIVITY_REPORT_IT_BOLT;
const PREFIX = "it-activity-report-";
const TRANSFERS = 300;
const EVENTS = 300;

/** The most rows any step of the plan produced. */
function maxRows(plan: ProfiledPlan): number {
  return Math.max(plan.rows, ...plan.children.map(maxRows));
}

describe.skipIf(!BOLT)(
  "the activity report's applications query on Neo4j",
  () => {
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
      await tx.run(
        `CREATE (p:Participant {name: 'PharmaCo Research AG', participantId: $prefix + 'pharmaco', participantType: 'DATA_USER'})
       CREATE (ds:HealthDataset {datasetId: $prefix + 'ds'})
       // Many transfers and audit events under one permit: the first access
       // is the earliest of either kind.
       CREATE (p)-[:SUBMITTED]->(busy:AccessApplication {applicationId: $prefix + 'busy', datasetId: $prefix + 'ds', submittedAt: '2026-01-01T00:00:00Z'})
       CREATE (busyPermit:HDABApproval {approvalId: $prefix + 'busy-permit', status: 'APPROVED'})-[:APPROVES]->(busy)
       CREATE (busyPermit)-[:GRANTS_ACCESS_TO]->(ds)
       FOREACH (i IN range(1, $transfers) |
         CREATE (:DataTransfer {id: $prefix + 't-' + i, timestamp: toString(datetime('2026-03-01T00:00:00Z') + duration({minutes: i}))})-[:UNDER_PERMIT]->(busyPermit))
       FOREACH (i IN range(1, $events) |
         CREATE (:TransferEvent {eventId: $prefix + 'e-' + i, timestamp: toString(datetime('2026-02-01T00:00:00Z') + duration({minutes: i}))})-[:UNDER_PERMIT]->(busyPermit))
       // A transfer without a time, and an audit event's time as a string.
       CREATE (p)-[:SUBMITTED]->(mixed:AccessApplication {applicationId: $prefix + 'mixed', submittedAt: '2026-01-02T00:00:00Z'})
       CREATE (mixedPermit:HDABApproval {approvalId: $prefix + 'mixed-permit', status: 'APPROVED'})-[:APPROVES]->(mixed)
       CREATE (:DataTransfer {id: $prefix + 't-untimed'})-[:UNDER_PERMIT]->(mixedPermit)
       CREATE (:TransferEvent {eventId: $prefix + 'e-mixed', timestamp: '2026-04-05T00:00:00Z'})-[:UNDER_PERMIT]->(mixedPermit)
       // A transfer's time stored as a datetime.
       CREATE (p)-[:SUBMITTED]->(typed:AccessApplication {applicationId: $prefix + 'typed', submittedAt: '2026-01-03T00:00:00Z'})
       CREATE (typedPermit:HDABApproval {approvalId: $prefix + 'typed-permit', status: 'APPROVED'})-[:APPROVES]->(typed)
       CREATE (:DataTransfer {id: $prefix + 't-typed', timestamp: datetime('2026-05-01T00:00:00Z')})-[:UNDER_PERMIT]->(typedPermit)
       // A permit nothing was transferred under, and an application without one.
       CREATE (p)-[:SUBMITTED]->(idle:AccessApplication {applicationId: $prefix + 'idle', submittedAt: '2026-01-04T00:00:00Z'})
       CREATE (:HDABApproval {approvalId: $prefix + 'idle-permit', status: 'APPROVED'})-[:APPROVES]->(idle)
       CREATE (p)-[:SUBMITTED]->(:AccessApplication {applicationId: $prefix + 'pending', submittedAt: '2026-01-05T00:00:00Z'})`,
        { prefix: PREFIX, transfers: TRANSFERS, events: EVENTS },
      );
    });

    afterAll(async () => {
      await tx.rollback();
      await session.close();
      await driver.close();
    });

    it("gives each application its permit's first access, once", async () => {
      const result = await tx.run(APPLICATIONS_CYPHER);
      const ours = result.records
        .map((r) => ({
          id: r.get("applicationId") as string,
          permitId: r.get("permitId") as string | null,
          firstAccessAt: r.get("firstAccessAt") as string | null,
        }))
        .filter((r) => r.id.startsWith(PREFIX));

      expect(ours).toEqual([
        {
          id: `${PREFIX}busy`,
          permitId: `${PREFIX}busy-permit`,
          firstAccessAt: "2026-02-01T00:01:00Z",
        },
        {
          id: `${PREFIX}mixed`,
          permitId: `${PREFIX}mixed-permit`,
          firstAccessAt: "2026-04-05T00:00:00Z",
        },
        {
          id: `${PREFIX}typed`,
          permitId: `${PREFIX}typed-permit`,
          firstAccessAt: "2026-05-01T00:00:00Z",
        },
        {
          id: `${PREFIX}idle`,
          permitId: `${PREFIX}idle-permit`,
          firstAccessAt: null,
        },
        { id: `${PREFIX}pending`, permitId: null, firstAccessAt: null },
      ]);
    });

    it("never builds a row for each pair of a permit's transfers and audit events", async () => {
      const result = await tx.run(`PROFILE ${APPLICATIONS_CYPHER}`);
      const plan = result.summary.profile;
      expect(plan).not.toBe(false);
      // Matched beside each other, the busy permit alone gave
      // TRANSFERS x EVENTS = 90,000 rows; read in one subquery it is about
      // TRANSFERS + EVENTS. The bound leaves room for what a dev graph holds.
      expect(maxRows(plan as ProfiledPlan)).toBeLessThan(TRANSFERS * EVENTS);
    });
  },
);
