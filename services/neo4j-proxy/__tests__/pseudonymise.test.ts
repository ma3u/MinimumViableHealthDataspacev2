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
 * What a push releases of a FHIR answer. The vectors are shared with the UI's
 * pull (ui/__tests__/unit/lib/pseudonymise-vectors.test.ts): the same record
 * must get the same pseudonym on both ways out, or a researcher could not
 * join them.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { needsPseudonyms, pseudonymiseFhir } from "../src/pseudonymise.js";

const vectors = JSON.parse(
  readFileSync(
    new URL("./fixtures/pseudonym-vectors.json", import.meta.url),
    "utf8",
  ),
);

beforeEach(() => {
  vi.stubEnv("PATIENT_PSEUDONYM_KEY", vectors.key);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("pseudonymiseFhir, a push", () => {
  const release = (data: unknown) =>
    pseudonymiseFhir(data, { everywhere: true });

  it("releases what the shared vectors say", () => {
    expect(release(vectors.held)).toEqual(vectors.released);
  });

  it("names no patient and no record by its id in the graph", () => {
    const text = JSON.stringify(release(vectors.held));
    for (const id of vectors.sourceIds) expect(text).not.toContain(id);
  });

  it("changes nothing when it runs over its own output", () => {
    expect(release(vectors.released)).toEqual(vectors.released);
  });

  it("pseudonymises a reference to a record of an earlier window", () => {
    const observation = vectors.held.entry[6].resource;
    const alone = release(observation);
    expect(alone).toEqual(vectors.released.entry[6].resource);
  });
});

describe("needsPseudonyms", () => {
  it("is true for a record that names no patient", () => {
    expect(
      needsPseudonyms({ resourceType: "Condition", id: "cond-p1-38341003" }),
    ).toBe(true);
  });

  it("is false for data that is no FHIR record", () => {
    expect(needsPseudonyms({ "@id": "dataset:x", count: 3 })).toBe(false);
    expect(
      needsPseudonyms({ resourceType: "OperationOutcome", issue: [] }),
    ).toBe(false);
  });
});
