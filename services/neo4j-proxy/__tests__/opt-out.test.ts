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
 * Art. 71 opt-out (ADR-062): the rewrite every secondary-use query passes
 * through, and the check before a resource is released.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  secondaryUseView,
  forAssistant,
  forSecondaryUse,
  runSecondaryUse,
  releasable,
  OPTED_OUT_LABEL,
} from "../src/opt-out.js";
import { QUERY_TEMPLATES } from "../src/nlq/engine.js";

const { vectors } = JSON.parse(
  readFileSync(
    new URL("./fixtures/opt-out-vectors.json", import.meta.url),
    "utf8",
  ),
) as { vectors: { name: string; in: string; out: string }[] };

describe("secondaryUseView", () => {
  it.each(vectors.map((v) => [v.name, v.in, v.out] as const))(
    "%s",
    (_name, input, expected) => {
      expect(secondaryUseView(input)).toBe(expected);
    },
  );

  it("is idempotent", () => {
    for (const v of vectors) {
      expect(secondaryUseView(secondaryUseView(v.in))).toBe(v.out);
    }
  });

  it("narrows every NLQ template that reads a person", () => {
    const person =
      /\(\s*\w*\s*:\s*(Patient|OMOPPerson|Condition|Observation|MedicationRequest|Encounter|OMOP\w+)\b/;
    const reading = QUERY_TEMPLATES.filter((t) => person.test(t.cypher));
    expect(reading.length).toBeGreaterThan(5);
    for (const t of reading) {
      const view = secondaryUseView(t.cypher);
      expect(view, t.name).toContain(`&!${OPTED_OUT_LABEL}`);
      expect(view, t.name).not.toMatch(person);
    }
  });
});

describe("forAssistant (ADR-135)", () => {
  const q =
    "MATCH (p:Patient)-[:HAS_CONDITION]->(c:Condition) RETURN count(DISTINCT p)";
  const view = forAssistant(q);

  it("leaves out records that did not happen, on top of the opt-out", () => {
    expect(view).toBe(
      "MATCH (p:(Patient)&!OptedOut&!OwnUseOnly)-[:HAS_CONDITION]->(c:((Condition)&!NotRealised)&!OptedOut&!OwnUseOnly) RETURN count(DISTINCT p)",
    );
  });

  it("is left alone by the gateway, which adds the opt-out itself", () => {
    expect(forSecondaryUse(view)).toBe(view);
  });

  it("holds under an Art. 71(4) exception", () => {
    expect(forAssistant(q, { art71Exception: true })).toContain(
      "(c:((Condition)&!NotRealised)&!OwnUseOnly)",
    );
  });

  it("narrows every record with a status in every NLQ template", () => {
    const record =
      /\(\s*\w*\s*:\s*(Encounter|Condition|Observation|MedicationRequest|Procedure)\b/;
    const reading = QUERY_TEMPLATES.filter((t) => record.test(t.cypher));
    expect(reading.length).toBeGreaterThan(5);
    for (const t of reading) {
      expect(forAssistant(t.cypher), t.name).toContain("&!NotRealised");
      expect(forAssistant(t.cypher), t.name).not.toMatch(record);
    }
  });

  it("leaves a FHIR transfer alone: the record goes out with its status", () => {
    expect(forSecondaryUse(q)).not.toContain("NotRealised");
  });
});

describe("the Art. 71(4) exception", () => {
  const q = "MATCH (p:Patient) RETURN count(p)";
  it("brings back who opted out, never an app account (ADR-133)", () => {
    expect(forSecondaryUse(q)).toContain("&!OptedOut&!OwnUseOnly");
    expect(forSecondaryUse(q, {})).toContain("&!OptedOut&!OwnUseOnly");
    expect(forSecondaryUse(q, { art71Exception: false })).toContain(
      "&!OptedOut&!OwnUseOnly",
    );
    const excepted = "MATCH (p:(Patient)&!OwnUseOnly) RETURN count(p)";
    expect(forSecondaryUse(q, { art71Exception: true })).toBe(excepted);
    expect(forSecondaryUse(excepted, { art71Exception: true })).toBe(excepted);
  });

  it("runSecondaryUse hands the narrowed query to the session", async () => {
    const run = vi.fn().mockResolvedValue({ records: [] });
    await runSecondaryUse({ run } as never, q, { a: 1 });
    expect(run).toHaveBeenCalledWith(
      "MATCH (p:(Patient)&!OptedOut&!OwnUseOnly) RETURN count(p)",
      { a: 1 },
    );
  });
});

describe("releasable", () => {
  it("drops a node that carries the marker", () => {
    expect(releasable({ labels: ["Patient"] })).toBe(true);
    expect(releasable({ labels: ["Patient", "OptedOut"] })).toBe(false);
    expect(releasable({ labels: ["Patient", "OwnUseOnly"] })).toBe(false);
    expect(releasable(null)).toBe(true);
  });
});
