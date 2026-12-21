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
 * API route tests for GET /api/graph
 *
 * The graph route uses persona-specific subgraph builders.
 * Default persona (no ?persona param) calls buildDefaultGraph() which runs
 * 6 parallel queries via Promise.all, followed by 1 links query = 7 total.
 * Response shape: { nodes, links, persona, question }  — no pagination.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the neo4j module
vi.mock("@/lib/neo4j", () => ({
  runQuery: vi.fn(),
}));

import { runQuery } from "@/lib/neo4j";
import { GET } from "@/app/api/graph/route";
import { __resetCacheForTests } from "@/lib/server-cache";

const mockRunQuery = vi.mocked(runQuery);

/** Build a mock Request with optional query params */
function makeRequest(params: Record<string, string> = {}): Request {
  const url = new URL("http://localhost/api/graph");
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  return new Request(url.toString());
}

/** Default node rows the builder queries return */
const SAMPLE_NODES = [
  { id: "n1", labels: ["Participant"], name: "SPE-1" },
  { id: "n2", labels: ["HealthDataset"], name: "FHIR Cohort" },
  { id: "n3", labels: ["Patient"], name: "Patient-001" },
  { id: "n4", labels: ["Condition"], name: "Diabetes" },
  { id: "n5", labels: ["OMOPConditionOccurrence"], name: "OMOP-Diabetes" },
  { id: "n6", labels: ["SnomedConcept"], name: "SNOMED:73211009" },
];

const SAMPLE_LINKS = [
  { source: "n1", target: "n2", type: "PUBLISHES" },
  { source: "n3", target: "n4", type: "HAS_CONDITION" },
];

describe("GET /api/graph", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetCacheForTests();
  });

  it("should return nodes and links with layer colors", async () => {
    // buildDefaultGraph() makes 6 parallel queries; links query is the 7th.
    // mockResolvedValueOnce for the first query (govNodes), mockResolvedValue for rest.
    mockRunQuery
      .mockResolvedValueOnce(SAMPLE_NODES) // govNodes (first in Promise.all)
      .mockResolvedValueOnce([SAMPLE_NODES[2]]) // patientNodes
      .mockResolvedValueOnce([SAMPLE_NODES[3]]) // conditionNodes
      .mockResolvedValueOnce([SAMPLE_NODES[5]]) // snomedNodes
      .mockResolvedValueOnce([]) // loincNodes
      .mockResolvedValueOnce([]) // rxnormNodes
      .mockResolvedValueOnce([]) // newest TransferEvents (#571)
      .mockResolvedValueOnce([]) // rare-disease Orphacode chains (#1219)
      .mockResolvedValueOnce(SAMPLE_LINKS) // links query
      .mockResolvedValueOnce([]); // patient keys, cached with the graph (#540)

    const response = await GET(makeRequest());
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.nodes).toBeDefined();
    expect(Array.isArray(data.nodes)).toBe(true);
    expect(data.links).toBeDefined();
    expect(Array.isArray(data.links)).toBe(true);

    // No pagination in new design
    expect(data.pagination).toBeUndefined();

    // Persona metadata
    expect(data.persona).toBe("default");

    // Check layer colors are assigned correctly on found nodes
    const participantNode = data.nodes.find(
      (n: { label: string }) => n.label === "Participant",
    );
    expect(participantNode).toBeDefined();
    expect(participantNode.layer).toBe(1);
    // Participant uses NODE_ROLE_COLORS override (orange-500), not base layer color
    expect(participantNode.color).toBe("#F97316");

    const datasetNode = data.nodes.find(
      (n: { label: string }) => n.label === "HealthDataset",
    );
    expect(datasetNode).toBeDefined();
    expect(datasetNode.layer).toBe(2);
    expect(datasetNode.color).toBe("#7DD3C8"); // Layer 2 muted teal

    const patientNode = data.nodes.find(
      (n: { label: string }) => n.label === "Patient",
    );
    expect(patientNode).toBeDefined();
    expect(patientNode.layer).toBe(3);
    expect(patientNode.color).toBe("#86EFAC"); // Layer 3 muted mint
  });

  it("should handle empty graph gracefully", async () => {
    // All 7 queries return empty arrays
    mockRunQuery.mockResolvedValue([]);

    const response = await GET(makeRequest());
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.nodes).toEqual([]);
    expect(data.links).toEqual([]);
  });

  it("should make exactly 9 Neo4j queries for default persona (8 node + 1 link)", async () => {
    mockRunQuery.mockResolvedValue([]);

    await GET(makeRequest());

    expect(mockRunQuery).toHaveBeenCalledTimes(9);
  });

  it("answers the next caller of a persona from the cache, without Neo4j (#540)", async () => {
    mockRunQuery.mockResolvedValue([]);

    await GET(makeRequest());
    await GET(makeRequest());
    expect(mockRunQuery).toHaveBeenCalledTimes(9);

    // Another persona is its own entry.
    await GET(makeRequest({ persona: "edc-admin" }));
    expect(mockRunQuery).toHaveBeenCalledTimes(13);
  });

  it("builds a persona once for callers that arrive together (#540)", async () => {
    mockRunQuery.mockResolvedValue([]);

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => GET(makeRequest())),
    );
    expect(responses.every((r) => r.status === 200)).toBe(true);
    expect(mockRunQuery).toHaveBeenCalledTimes(9);
  });

  it("does not cache a failure: the next caller asks Neo4j again", async () => {
    mockRunQuery.mockRejectedValueOnce(new Error("Connection refused"));
    mockRunQuery.mockResolvedValue([]);

    expect((await GET(makeRequest())).status).toBe(502);
    expect((await GET(makeRequest())).status).toBe(200);
  });

  it("shows only the newest access-log events, never the whole log (#571)", async () => {
    mockRunQuery.mockResolvedValue([]);

    await GET(makeRequest());
    await GET(makeRequest({ persona: "edc-admin" }));

    const queries = mockRunQuery.mock.calls.map(([q, p]) => ({
      q: String(q),
      p: (p ?? {}) as Record<string, unknown>,
    }));
    // No label list hands TransferEvent or DataTransfer to a query without a limit.
    for (const { p } of queries) {
      const labels = (p.labels ?? []) as string[];
      expect(labels).not.toContain("TransferEvent");
      expect(labels).not.toContain("DataTransfer");
    }
    const capped = queries.filter(({ q }) =>
      /MATCH \(n:(TransferEvent|DataTransfer)\)/.test(q),
    );
    // default: TransferEvent; edc-admin: DataTransfer and TransferEvent
    expect(capped).toHaveLength(3);
    for (const { q, p } of capped) {
      expect(q).toMatch(/ORDER BY n\.timestamp DESC LIMIT \$limit/);
      expect(Number(p.limit)).toBe(30);
    }
  });

  it("should pass GOVERNANCE_LABELS to the first node query", async () => {
    mockRunQuery.mockResolvedValue([]);

    await GET(makeRequest());

    // First call is govNodes, receives { labels: GOVERNANCE_LABELS }
    const firstCallArgs = mockRunQuery.mock.calls[0];
    expect(firstCallArgs[1]).toHaveProperty("labels");
    const labels = firstCallArgs[1]!.labels as string[];
    expect(labels).toContain("Participant");
    expect(labels).toContain("HealthDataset");
    expect(labels).toContain("TrustCenter");
  });

  it("should return 502 if Neo4j is unavailable", async () => {
    mockRunQuery.mockRejectedValue(new Error("Connection refused"));

    const response = await GET(makeRequest());

    expect(response.status).toBe(502);
    const data = await response.json();
    expect(data.error).toBe("Neo4j unavailable");
  });

  it("should use edc-admin persona builder (3 queries + 1 links)", async () => {
    mockRunQuery.mockResolvedValue([]);

    await GET(makeRequest({ persona: "edc-admin" }));

    // buildEdcAdminGraph: the newest DataTransfers and TransferEvents, then
    // the labels query; links query is 4th → total 4
    expect(mockRunQuery).toHaveBeenCalledTimes(4);

    const response = await GET(makeRequest({ persona: "edc-admin" }));
    const data = await response.json();
    expect(data.persona).toBe("edc-admin");
  });

  it("should deduplicate nodes with the same id", async () => {
    const dupNode = { id: "dup1", labels: ["Participant"], name: "SPE-Dup" };
    // govNodes and patientNodes both return the same node
    mockRunQuery
      .mockResolvedValueOnce([dupNode, dupNode]) // govNodes (duplicate)
      .mockResolvedValue([]); // all other queries

    const response = await GET(makeRequest());
    const data = await response.json();

    const dupCount = data.nodes.filter(
      (n: { id: string }) => n.id === "dup1",
    ).length;
    expect(dupCount).toBe(1);
  });
});
