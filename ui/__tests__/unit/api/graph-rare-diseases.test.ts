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
 * #1219 (ADR-103): every rare disease the hub maps to an Orphacode is in the
 * default view as a chain, SNOMED CT concept, CodeMapping, OrphaCode. No
 * patient's condition carries these concepts, so the explorer could not
 * reach them by clicking, and a concept alone would be pruned as isolated.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockRunQuery = vi.fn();
vi.mock("@/lib/neo4j", () => ({
  runQuery: (...args: unknown[]) => mockRunQuery(...args),
}));

const CHAIN =
  "MATCH (o:OrphaCode)<-[:TO_CODE]-(cm:CodeMapping)-[:FROM_CODE]->(s:SnomedConcept)";

describe("GET /api/graph, rare diseases", () => {
  beforeEach(() => {
    mockRunQuery.mockReset();
  });

  it("shows each Orphacode with its mapping and SNOMED CT concept, linked", async () => {
    mockRunQuery.mockImplementation(async (q: string) => {
      if (q.includes(CHAIN)) {
        return [
          { id: "s-tb", labels: ["SnomedConcept"], name: "Tuberculosis" },
          { id: "cm-tb", labels: ["CodeMapping"], name: "Tuberculosis" },
          { id: "o-3389", labels: ["OrphaCode"], name: "Tuberculosis" },
        ];
      }
      if (q.includes("MATCH (a)-[r]->(b)")) {
        return [
          { source: "cm-tb", target: "s-tb", type: "FROM_CODE" },
          { source: "cm-tb", target: "o-3389", type: "TO_CODE" },
        ];
      }
      return [];
    });
    const { GET } = await import("@/app/api/graph/route");
    const body = await (
      await GET(new Request("http://localhost/api/graph"))
    ).json();

    const chain = mockRunQuery.mock.calls.find(([q]) =>
      String(q).includes(CHAIN),
    );
    expect(
      chain,
      "the default view asks for the rare-disease chains",
    ).toBeDefined();
    // The concept is named by its own display or, failing that, by the
    // mapping's source display, never by an element id.
    expect(chain![0]).toContain(
      "coalesce(s.display, cm.sourceDisplay, s.conceptId)",
    );

    const labels = body.nodes.map((n: { label: string }) => n.label).sort();
    expect(labels).toEqual(["CodeMapping", "OrphaCode", "SnomedConcept"]);
    expect(
      body.nodes.find((n: { label: string }) => n.label === "OrphaCode"),
    ).toMatchObject({
      name: "Tuberculosis",
      layer: 5,
    });
    expect(body.links.map((l: { type: string }) => l.type).sort()).toEqual([
      "FROM_CODE",
      "TO_CODE",
    ]);
  });
});
