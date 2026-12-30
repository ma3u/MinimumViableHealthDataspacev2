/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { REALISED_STATUS, markNotRealised } from "@/lib/record-status";

const TRANSFORM = readFileSync(
  resolve(process.cwd(), "../neo4j/fhir-to-omop-transform.cypher"),
  "utf8",
);

const list = (text: string) =>
  [...text.matchAll(/'([^']*)'/g)].map((m) => m[1]).filter(Boolean);

/** The allowed values the transform's classification has for a label. */
function transformRule(label: string): string[] {
  const at =
    label === "Condition"
      ? /coalesce\(r\.verificationStatus, ''\) IN \[([^\]]*)\]/
      : new RegExp(
          `r:${label} AND r\\.status (?:IN \\[([^\\]]*)\\]|= ('[^']*'))`,
        );
  const m = TRANSFORM.match(at);
  if (!m) throw new Error(`no status rule for ${label} in the transform`);
  return list(m[1] ?? m[2]);
}

describe("the status rules of ADR-122 in the UI", () => {
  it.each(Object.keys(REALISED_STATUS))(
    "%s has the transform's values",
    (label) => {
      expect([...REALISED_STATUS[label].values]).toEqual(transformRule(label));
    },
  );

  it("covers every record type the transform classifies", () => {
    const labels = TRANSFORM.match(/^MATCH \(r:([\w|]+)\)$/m)?.[1].split("|");
    expect(Object.keys(REALISED_STATUS).sort()).toEqual(labels?.sort());
  });

  it("marks a stated value that is not allowed, and has no rule for others", () => {
    expect(markNotRealised("Condition", "n")).toBe(
      "FOREACH (_ IN CASE WHEN coalesce(n.verificationStatus, '') IN ['', 'confirmed'] THEN [] ELSE [1] END | SET n:NotRealised)",
    );
    expect(markNotRealised("Immunization", "n")).toBe("");
  });
});
