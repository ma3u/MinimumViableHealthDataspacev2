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
 * The database of the question sets (#1581): fourteen made-up patients in a
 * Neo4j of its own, loaded once and never changed by a test.
 */
import { readFileSync } from "node:fs";
import type { Driver } from "neo4j-driver";

export const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
export const statementsOf = (cypher: string) =>
  cypher
    .replace(/^\s*\/\/.*$/gm, "")
    .split(/;\s*$/m)
    .filter((s) => s.trim());

/** Step 0b of the OMOP transform: which records describe no realised event. */
function statusRules(): string {
  const transform = readFileSync(
    new URL("../../../neo4j/fhir-to-omop-transform.cypher", import.meta.url),
    "utf8",
  );
  const step = transform.match(/^\/\/ ── 0b\.[\s\S]*?(?=^\/\/ ── 0c\.)/m);
  if (!step) throw new Error("step 0b is not in the OMOP transform");
  return step[0];
}

export async function loadQuestionSet(driver: Driver): Promise<void> {
  const session = driver.session();
  try {
    const found = await session.run(
      `OPTIONAL MATCH (f:QuestionSetFixture) WITH count(f) AS loaded
       OPTIONAL MATCH (n) RETURN loaded, count(n) AS nodes`,
    );
    if (found.records[0].get("loaded").toNumber() === 0) {
      if (found.records[0].get("nodes").toNumber() > 0) {
        throw new Error(
          "QUESTION_SET_IT_BOLT holds other data. Give the question set an empty database of its own.",
        );
      }
      // The status mark comes from the transform itself (ADR-122), so the
      // answers change if its rules do. Before the fixture's last
      // statement, the marker of a complete load.
      const statements = statementsOf(fixture("question-set.cypher"));
      statements.splice(-1, 0, ...statementsOf(statusRules()));
      for (const statement of statements) await session.run(statement);
    }
  } finally {
    await session.close();
  }
}
