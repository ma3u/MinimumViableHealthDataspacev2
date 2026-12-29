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

/**
 * The properties each label gets from a loader or seed, read from its Cypher:
 * `(o:Observation {id: ...})`, `SET o.dateTime = ...`, `SET o += {...}`.
 */
function writtenProperties(source: string): Map<string, Set<string>> {
  const written = new Map<string, Set<string>>();
  const add = (label: string, property: string) => {
    if (!written.has(label)) written.set(label, new Set());
    written.get(label)!.add(property);
  };
  const keys = (map: string) =>
    [...map.matchAll(/(\w+)\s*:/g)].map((m) => m[1]);
  for (const statement of source
    .replace(/^\s*\/\/.*$/gm, "")
    .split(/;\s*$|"""/m)) {
    const labels = new Map<string, string>();
    for (const m of statement.matchAll(/\((\w+):(\w+)/g))
      labels.set(m[1], m[2]);
    for (const m of statement.matchAll(/\(\w*:(\w+)\s*\{([^}]*)\}/g))
      for (const k of keys(m[2])) add(m[1], k);
    for (const m of statement.matchAll(/\b(\w+)\.(\w+)\s*=[^=~]/g))
      if (labels.has(m[1])) add(labels.get(m[1])!, m[2]);
    for (const m of statement.matchAll(/\b(\w+)\s*\+=\s*\{([^}]*)\}/g))
      if (labels.has(m[1]))
        for (const k of keys(m[2])) add(labels.get(m[1])!, k);
  }
  return written;
}

const read = (path: string) =>
  readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

/** Label and property of every node the schema text describes with braces. */
const schemaProperties = [
  ...GRAPH_SCHEMA_CONTEXT.matchAll(/\(:(\w+) \{([^}]*)\}\)/g),
].flatMap((m) => m[2].split(",").map((p) => [m[1], p.trim()] as const));

/**
 * Who writes nearly all rows of a label. The hand-written seeds use other
 * names for a few of them (`effectiveDate` on 189 of 102,174 Observations on
 * 2026-12-29), so "some seed writes it" is not enough: the text named
 * `effectiveDate`, and a query by date ran fine and missed 99.8 %.
 */
const BULK = writtenProperties(read("scripts/load_fhir_neo4j.py"));
const OMOP = writtenProperties(read("neo4j/fhir-to-omop-transform.cypher"));
const ANY = writtenProperties(
  [
    SEEDS,
    read("scripts/load_fhir_neo4j.py"),
    read("scripts/generate-graph-seed.py"),
  ].join('\n"""\n'),
);
const FROM_LOADER = new Set([
  "Patient",
  "Encounter",
  "Condition",
  "Observation",
  "MedicationRequest",
  "Procedure",
]);

describe("NLQ schema properties", () => {
  it("covers the clinical and the research layer", () => {
    const labels = new Set(schemaProperties.map(([label]) => label));
    for (const label of FROM_LOADER) expect(labels).toContain(label);
    expect([...labels].filter((l) => l.startsWith("OMOP")).length).toBe(5);
  });

  it.each(schemaProperties)(
    "%s.%s is what the data uses",
    (label, property) => {
      const writer = FROM_LOADER.has(label)
        ? BULK
        : label.startsWith("OMOP")
          ? OMOP
          : ANY;
      expect([...(writer.get(label) ?? [])]).toContain(property);
    },
  );

  it("names every relationship the loader gives a patient's records", () => {
    const loader = read("scripts/load_fhir_neo4j.py");
    for (const type of [
      "HAS_ENCOUNTER",
      "HAS_CONDITION",
      "HAS_OBSERVATION",
      "HAS_MEDICATION",
      "HAS_PROCEDURE",
    ]) {
      expect(loader).toContain(`[:${type}]`);
      expect(GRAPH_SCHEMA_CONTEXT).toMatch(new RegExp(`:${type}[|\\]]`));
    }
  });
});
