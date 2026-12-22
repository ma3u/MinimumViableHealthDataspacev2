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
 * The schema text the LLM gets must name only relationships the seeds write.
 *
 * It said `(:Contract)-[:COVERS]->(:DataProduct)` and
 * `(:OMOPPerson)-[:MAPPED_FROM]->(:Patient)`. No seed writes either, so a
 * question about contracts or about a patient's OMOP record came back as a
 * query that ran fine and returned no rows.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { GRAPH_SCHEMA_CONTEXT } from "../src/nlq/engine.js";

const NEO4J_DIR = new URL("../../../neo4j/", import.meta.url);
const SEEDS = readdirSync(NEO4J_DIR)
  .filter((f) => f.endsWith(".cypher"))
  .map((f) => readFileSync(new URL(f, NEO4J_DIR), "utf8"))
  .join("\n");

const schemaTypes = [
  ...new Set(
    [...GRAPH_SCHEMA_CONTEXT.matchAll(/-\[:([A-Z_]+)\]->/g)].map((m) => m[1]),
  ),
];

describe("NLQ schema context", () => {
  it("lists relationships at all", () => {
    expect(schemaTypes.length).toBeGreaterThan(10);
  });

  it.each(schemaTypes)("%s is written by a seed under neo4j/", (type) => {
    expect(SEEDS).toMatch(new RegExp(`\\[\\w*:${type}[\\s\\]{]`));
  });

  it("names the contract chain the way the seeds write it", () => {
    expect(GRAPH_SCHEMA_CONTEXT).toContain(
      "(:Contract)-[:GOVERNS]->(:DataProduct)",
    );
    expect(GRAPH_SCHEMA_CONTEXT).toContain(
      "(:Contract)-[:CONSUMER]->(:Participant)",
    );
    expect(GRAPH_SCHEMA_CONTEXT).toContain(
      "(:HDABApproval)-[:APPROVED]->(:Contract)",
    );
  });

  it("points the FHIR to OMOP link from FHIR to OMOP", () => {
    expect(GRAPH_SCHEMA_CONTEXT).toContain(
      "(:Patient)-[:MAPPED_TO]->(:OMOPPerson)",
    );
    expect(SEEDS).toMatch(/\(p:Patient\)-\[:MAPPED_TO\]->\(op\)/);
  });
});
