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
 * neo4j/check-data-quality.cypher finds each kind of defect, and nothing in
 * clean records (#1581, ADR-031). Runs in a transaction that is rolled back,
 * on the question set's database.
 */
import { readFileSync } from "node:fs";
import neo4j, { type Transaction } from "neo4j-driver";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { statementsOf } from "./question-set-db.js";

const BOLT = process.env.QUESTION_SET_IT_BOLT;
const CHECKS = statementsOf(
  readFileSync(
    new URL("../../../neo4j/check-data-quality.cypher", import.meta.url),
    "utf8",
  ),
);

const CLEAN = `
CREATE (p:Patient {id: 'dq'})
CREATE (p)-[:HAS_ENCOUNTER]->(e:Encounter {id: 'dq-e'})
CREATE (p)-[:HAS_CONDITION]->(:Condition {code: '1', display: 'Sleep apnea (disorder)'})
CREATE (e)-[:HAS_CONDITION]->(:Condition {code: '1', display: 'Sleep Apnea'})
CREATE (p)-[:HAS_OBSERVATION]->(:Observation {code: 'g', display: 'Glucose', unit: 'mg/dL'})
CREATE (p)-[:HAS_OBSERVATION]->(:Observation {code: 'g', display: 'Glucose'})
CREATE (p)-[:HAS_MEDICATION]->(:MedicationRequest {medicationCode: 'm', display: 'Metformin'})`;

const DEFECTS = `
MATCH (p:Patient {id: 'dq'})
CREATE (p)-[:HAS_MEDICATION]->(:MedicationRequest {code: '', display: ''})
CREATE (p)-[:HAS_OBSERVATION]->(:Observation {code: 'g', display: 'Glucose', unit: 'mmol/L'})
CREATE (:Procedure {code: 'x', display: 'Nobody had it'})
CREATE (p)-[:HAS_CONDITION]->(:Condition {code: '1', display: 'Asthma'})
CREATE (p)-[:HAS_CONDITION]->(:Condition:OwnUseOnly {display: 'an app account'})`;

describe.skipIf(!BOLT)("the data check", { timeout: 30_000 }, () => {
  const driver = neo4j.driver(
    BOLT ?? "bolt://localhost:17688",
    neo4j.auth.basic(
      process.env.NEO4J_USER ?? "neo4j",
      process.env.NEO4J_PASSWORD ?? "healthdataspace",
    ),
  );
  const session = driver.session();
  let tx: Transaction;

  const report = async () => {
    const lines: string[] = [];
    for (const check of CHECKS)
      for (const r of (await tx.run(check)).records) lines.push(r.get("line"));
    return lines;
  };

  beforeAll(async () => {
    tx = session.beginTransaction();
    await tx.run("MATCH (n) DETACH DELETE n");
    await tx.run(CLEAN);
  });

  afterAll(async () => {
    await tx?.rollback();
    await session.close();
    await driver.close();
  });

  it("finds nothing in clean records, then each defect", async () => {
    const clean = await report();
    expect(clean.filter((l) => l.startsWith("**"))).toEqual([
      "**0** of 5 records have no code, **0** have no name.",
      "**0** codes.",
      "**0** records.",
      "**0** codes.",
    ]);

    await tx.run(DEFECTS);
    const found = await report();
    expect(found.filter((l) => l.startsWith("**"))).toEqual([
      "**1** of 9 records have no code, **1** have no name.",
      "**1** codes.",
      "**1** records.",
      "**1** codes.",
    ]);
    expect(found).toContain("| g | mg/dL (1), mmol/L (1) |");
    expect(found).toContain("- Procedure: 1");
    expect(found.find((l) => l.startsWith("| Condition | 1 |"))).toMatch(
      /Asthma \(1\)/,
    );
  });
});
