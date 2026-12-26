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
 * What a pull through the UI releases of a FHIR answer. The vectors are the
 * proxy's (services/neo4j-proxy/__tests__/pseudonymise.test.ts, a push): the
 * same record must get the same pseudonym on both ways out, or a researcher
 * could not join them.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pseudonymiseFhir } from "@/lib/transfer-data";

type Entry = { fullUrl: string; resource: Record<string, unknown> };
type Bundle = { entry: Entry[] };

const vectors = JSON.parse(
  readFileSync(
    path.resolve(
      __dirname,
      "../../../../services/neo4j-proxy/__tests__/fixtures/pseudonym-vectors.json",
    ),
    "utf8",
  ),
) as { key: string; sourceIds: string[]; held: Bundle; released: Bundle };

beforeEach(() => {
  vi.stubEnv("PATIENT_PSEUDONYM_KEY", vectors.key);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/** Every `reference` in the data that names another resource. */
function references(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(references);
  if (!node || typeof node !== "object") return [];
  return Object.entries(node).flatMap(([k, v]) =>
    k === "reference" && typeof v === "string" && !v.startsWith("#")
      ? [v]
      : references(v),
  );
}

describe("pseudonymiseFhir, a pull", () => {
  it("releases what the shared vectors say, as a push does", () => {
    expect(pseudonymiseFhir(vectors.held)).toEqual(vectors.released);
  });

  it("names no patient and no record by its id in the graph", () => {
    const text = JSON.stringify(pseudonymiseFhir(vectors.held));
    for (const id of vectors.sourceIds) expect(text).not.toContain(id);
  });

  it("keeps what a holder pseudonymised already (ADR-128)", () => {
    expect(pseudonymiseFhir(vectors.released)).toEqual(vectors.released);
  });

  it("leaves every reference pointing at a resource of the answer", () => {
    const out = pseudonymiseFhir(vectors.held) as Bundle;
    const urls = new Set(out.entry.map((e) => e.fullUrl));
    const found = references(out);
    expect(found).toHaveLength(references(vectors.held).length);
    for (const reference of found) {
      const local = /([A-Za-z]+\/[^/]+)(?:\/_history\/.+)?$/.exec(
        reference,
      )![1];
      expect(urls, reference).toContain(`http://hub/fhir/${local}`);
    }
  });
});
