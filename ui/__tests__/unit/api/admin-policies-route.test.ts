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
 * Unit tests for /api/admin/policies route — focusing on uncovered branches.
 *
 * Covers: GET Neo4j fallback, mock-file fallback, per-participant error handling,
 * POST Neo4j offline persist, policyId generation variants, 502 error paths.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ── Mocks ────────────────────────────────────────────────────────────
const mockManagement = vi.fn();
vi.mock("@/lib/edc", () => ({
  edcClient: { management: (...args: unknown[]) => mockManagement(...args) },
  EDC_CONTEXT: "https://w3id.org/edc/connector/management/v2",
}));

// Neo4j goes over Bolt through runQuery(); the HTTP port 7474 the route once
// used is not reachable on Azure Container Apps (issue #205).
vi.mock("@/lib/neo4j", () => ({
  runQuery: vi.fn(),
}));

const mockReadFile = vi.fn();
vi.mock("fs", () => ({
  default: {
    promises: {
      readFile: (...args: unknown[]) => mockReadFile(...args),
    },
  },
  promises: {
    readFile: (...args: unknown[]) => mockReadFile(...args),
  },
}));

import { runQuery } from "@/lib/neo4j";
import { GET, POST, PUT, DELETE } from "@/app/api/admin/policies/route";

const mockRunQuery = vi.mocked(runQuery);

// ── Setup ────────────────────────────────────────────────────────────
beforeEach(() => {
  vi.clearAllMocks();
  mockRunQuery.mockReset();
  mockReadFile.mockReset();
});

// =====================================================================
// GET /api/admin/policies
// =====================================================================
describe("GET /api/admin/policies", () => {
  // ── EDC success paths (supplement existing tests) ──────────────────

  it("should return source:'edc' when fetching by participantId", async () => {
    mockManagement.mockResolvedValue([{ "@id": "pol-1" }]);

    const req = new NextRequest(
      "http://localhost:3000/api/admin/policies?participantId=ctx-1",
    );
    const res = await GET(req);
    const data = await res.json();

    expect(data.source).toBe("edc");
    expect(data.participantId).toBe("ctx-1");
  });

  it("should handle per-participant failure in aggregate mode", async () => {
    // First call: list participants
    mockManagement.mockResolvedValueOnce([
      { "@id": "ctx-1", identity: "did:web:alpha-klinik.de" },
      { "@id": "ctx-2", identity: "did:web:pharmaco.de" },
    ]);
    // Second call: ctx-1 succeeds
    mockManagement.mockResolvedValueOnce([{ "@id": "pol-1" }]);
    // Third call: ctx-2 fails
    mockManagement.mockRejectedValueOnce(new Error("timeout"));

    const req = new NextRequest("http://localhost:3000/api/admin/policies");
    const res = await GET(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.participants).toHaveLength(2);
    // First participant succeeded
    expect(data.participants[0].policies).toEqual([{ "@id": "pol-1" }]);
    expect(data.participants[0].source).toBe("edc");
    // Second participant failed gracefully
    expect(data.participants[1].policies).toEqual([]);
    expect(data.participants[1].error).toBe("Failed to fetch policies");
  });

  it("should include identity field in aggregate results", async () => {
    mockManagement
      .mockResolvedValueOnce([
        { "@id": "ctx-1", identity: "did:web:alpha-klinik.de" },
      ])
      .mockResolvedValueOnce([]);

    const req = new NextRequest("http://localhost:3000/api/admin/policies");
    const res = await GET(req);
    const data = await res.json();

    expect(data.participants[0].identity).toBe("did:web:alpha-klinik.de");
    expect(data.participants[0].participantId).toBe("ctx-1");
  });

  // ── EDC offline → Neo4j fallback ──────────────────────────────────

  it("should fall back to Neo4j when EDC is offline (no participantId)", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockResolvedValue([
      {
        policy: {
          id: "pol-neo4j",
          participantId: "ctx-1",
          participantName: "AlphaKlinik Berlin",
        },
      },
    ]);

    const req = new NextRequest("http://localhost:3000/api/admin/policies");
    const res = await GET(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.source).toBe("neo4j");
    expect(data.offline).toBe(true);
    // The fallback answers in the shape the EDC path does, grouped by
    // participant, so /admin/policies is not blank when the control plane is
    // the thing that is down.
    expect(data.participants).toHaveLength(1);
    expect(data.participants[0].participantId).toBe("ctx-1");
    expect(data.participants[0].identity).toBe("AlphaKlinik Berlin");
    expect(data.participants[0].policies).toHaveLength(1);
    expect(data.participants[0].policies[0].id).toBe("pol-neo4j");
  });

  it("groups the fallback rows by participant", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockResolvedValue([
      { policy: { id: "a", participantId: "ctx-1", participantName: "One" } },
      { policy: { id: "b", participantId: "ctx-2", participantName: "Two" } },
      { policy: { id: "c", participantId: "ctx-1", participantName: "One" } },
    ]);

    const res = await GET(
      new NextRequest("http://localhost:3000/api/admin/policies"),
    );
    const data = await res.json();

    expect(data.participants).toHaveLength(2);
    const byId = Object.fromEntries(
      data.participants.map((g: { participantId: string }) => [
        g.participantId,
        g,
      ]),
    );
    expect(byId["ctx-1"].policies.map((p: { id: string }) => p.id)).toEqual([
      "a",
      "c",
    ]);
    expect(byId["ctx-2"].policies.map((p: { id: string }) => p.id)).toEqual([
      "b",
    ]);
  });

  it("should fall back to Neo4j with participantId filter", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockResolvedValue([{ policy: { id: "pol-filtered" } }]);

    const req = new NextRequest(
      "http://localhost:3000/api/admin/policies?participantId=ctx-1",
    );
    const res = await GET(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.source).toBe("neo4j");
    // Verify the participantId parameter was passed to Neo4j
    const [cypher, params] = mockRunQuery.mock.calls[0];
    expect(cypher).toContain("pol.participantId = $participantId");
    expect(params).toEqual({ participantId: "ctx-1" });
  });

  it("should return empty policies array when Neo4j has no results", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockResolvedValue([]);

    const req = new NextRequest("http://localhost:3000/api/admin/policies");
    const res = await GET(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    // Still the grouped shape, so a caller never has to test which key is set.
    expect(data.participants).toEqual([]);
    expect(data.source).toBe("neo4j");
  });

  // ── EDC offline + Neo4j offline → mock file fallback ──────────────

  it("should serve bundled mock data when both EDC and Neo4j are offline", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockRejectedValue(
      new Error("Neo4j unreachable: ECONNREFUSED"),
    );
    mockReadFile.mockResolvedValue(
      JSON.stringify({ policies: [{ id: "mock-pol" }], source: "mock" }),
    );

    const req = new NextRequest("http://localhost:3000/api/admin/policies");
    const res = await GET(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.source).toBe("mock");
  });

  it("should serve mock data when Neo4j returns Cypher errors", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockRejectedValue(new Error("Cypher error: syntax error"));
    mockReadFile.mockResolvedValue(
      JSON.stringify({ policies: [], source: "mock" }),
    );

    const req = new NextRequest("http://localhost:3000/api/admin/policies");
    const res = await GET(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.source).toBe("mock");
  });

  // ── All fallbacks fail → 502 ──────────────────────────────────────

  it("should return 502 when EDC, Neo4j, and mock file all fail", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockRejectedValue(
      new Error("Neo4j unreachable: ECONNREFUSED"),
    );
    mockReadFile.mockRejectedValue(new Error("ENOENT"));

    const req = new NextRequest("http://localhost:3000/api/admin/policies");
    const res = await GET(req);
    const data = await res.json();

    expect(res.status).toBe(502);
    expect(data.error).toBe("Failed to list policies");
    expect(data.detail).toBeDefined();
  });

  it("answers 502 with the graph's summary, not the driver's message", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockRejectedValue(
      new Error("Neo4j unreachable: ECONNREFUSED"),
    );
    mockReadFile.mockRejectedValue(new Error("ENOENT"));

    const req = new NextRequest("http://localhost:3000/api/admin/policies");
    const res = await GET(req);
    const data = await res.json();

    // What the driver said stays in the server log (ADR-137).
    expect(data.detail).toBe("the graph database could not be reached");
    expect(JSON.stringify(data)).not.toContain("ECONNREFUSED");
  });

  it("should return 502 with participantId when all fallbacks fail", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockRejectedValue(
      new Error("Neo4j unreachable: ECONNREFUSED"),
    );
    mockReadFile.mockRejectedValue(new Error("ENOENT"));

    const req = new NextRequest(
      "http://localhost:3000/api/admin/policies?participantId=ctx-1",
    );
    const res = await GET(req);

    expect(res.status).toBe(502);
  });
});

// =====================================================================
// POST /api/admin/policies
// =====================================================================
describe("POST /api/admin/policies", () => {
  function postReq(body: unknown) {
    return new NextRequest("http://localhost:3000/api/admin/policies", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  // ── Validation ─────────────────────────────────────────────────────

  it("should return 400 when body has no participantId", async () => {
    const res = await POST(
      postReq({ policy: { "@type": "PolicyDefinition" } }),
    );
    const data = await res.json();

    expect(res.status).toBe(400);
    expect(data.error).toContain("participantId");
  });

  it("should return 400 when body has no policy", async () => {
    const res = await POST(postReq({ participantId: "ctx-1" }));

    expect(res.status).toBe(400);
  });

  it("should return 400 when body is completely empty", async () => {
    const res = await POST(postReq({}));

    expect(res.status).toBe(400);
  });

  // ── EDC success ────────────────────────────────────────────────────

  it("should return 201 with EDC result on success", async () => {
    mockManagement.mockResolvedValue({
      "@id": "pol-new",
      "@type": "PolicyDefinition",
    });

    const res = await POST(
      postReq({
        participantId: "ctx-1",
        policy: { "@type": "PolicyDefinition", permission: [] },
      }),
    );
    const data = await res.json();

    expect(res.status).toBe(201);
    expect(data["@id"]).toBe("pol-new");
  });

  it("should forward EDC_CONTEXT and policy to management API", async () => {
    mockManagement.mockResolvedValue({ "@id": "pol-new" });

    await POST(
      postReq({
        participantId: "ctx-1",
        policy: { "@type": "PolicyDefinition", myProp: "test" },
      }),
    );

    expect(mockManagement).toHaveBeenCalledWith(
      "/v5/participants/ctx-1/policydefinitions",
      "POST",
      expect.objectContaining({
        "@context": ["https://w3id.org/edc/connector/management/v2"],
        "@type": "PolicyDefinition",
        myProp: "test",
      }),
    );
  });

  // ── EDC offline → Neo4j fallback ──────────────────────────────────

  it("should persist policy in Neo4j when EDC is offline (policy has @id)", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockResolvedValue([]);

    const res = await POST(
      postReq({
        participantId: "ctx-1",
        policy: { "@id": "custom-pol-id", "@type": "PolicyDefinition" },
      }),
    );
    const data = await res.json();

    expect(res.status).toBe(201);
    expect(data["@id"]).toBe("custom-pol-id");
    expect(data.source).toBe("neo4j");
    expect(data.offline).toBe(true);
  });

  it("should use policy.id when @id is not present", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockResolvedValue([]);

    const res = await POST(
      postReq({
        participantId: "ctx-1",
        policy: { id: "my-policy-id", "@type": "PolicyDefinition" },
      }),
    );
    const data = await res.json();

    expect(data["@id"]).toBe("my-policy-id");
  });

  it("should generate local policyId when neither @id nor id is present", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockResolvedValue([]);

    const res = await POST(
      postReq({
        participantId: "ctx-1",
        policy: { "@type": "PolicyDefinition" },
      }),
    );
    const data = await res.json();

    expect(data["@id"]).toMatch(/^policy:local:\d+$/);
  });

  it("should send correct Cypher parameters to Neo4j for persist", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockResolvedValue([]);

    await POST(
      postReq({
        participantId: "ctx-1",
        policy: { "@id": "pol-99", "@type": "PolicyDefinition" },
      }),
    );

    const params = mockRunQuery.mock.calls[0][1] as Record<string, string>;

    expect(params.policyId).toBe("pol-99");
    expect(params.participantId).toBe("ctx-1");
    expect(params.policyJson).toContain('"@id":"pol-99"');
    expect(params.createdAt).toBeDefined();
  });

  // ── EDC offline + Neo4j fails → 502 ──────────────────────────────

  it("should return 502 when both EDC and Neo4j fail on POST", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockRejectedValue(
      new Error("Neo4j unreachable: ECONNREFUSED"),
    );

    const res = await POST(
      postReq({
        participantId: "ctx-1",
        policy: { "@type": "PolicyDefinition" },
      }),
    );
    const data = await res.json();

    expect(res.status).toBe(502);
    expect(data.error).toBe("Failed to create policy");
  });

  it("should return 502 when Neo4j returns Cypher errors on POST", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockRejectedValue(
      new Error("Cypher error: constraint violation"),
    );

    const res = await POST(
      postReq({
        participantId: "ctx-1",
        policy: { "@id": "pol-1" },
      }),
    );

    expect(res.status).toBe(502);
  });
});

// =====================================================================
// #1222: the local registry keys a policy by policyId, the key
// init-schema.cypher makes unique. It merged on `id`, which no constraint
// covers, so the same policy could be stored twice.
// =====================================================================
describe("OdrlPolicy key in the local registry (#1222)", () => {
  function req(method: string, body: unknown) {
    return new NextRequest("http://localhost:3000/api/admin/policies", {
      method,
      body: JSON.stringify(body),
    });
  }

  beforeEach(() => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    mockRunQuery.mockResolvedValue([]);
  });

  it("POST merges on policyId and keeps id", async () => {
    await POST(
      req("POST", { participantId: "ctx-1", policy: { "@id": "pol-1" } }),
    );
    const cypher = String(mockRunQuery.mock.calls[0][0]);
    expect(cypher).toMatch(/MERGE \(pol:OdrlPolicy \{policyId: \$policyId\}\)/);
    expect(cypher).toContain("pol.id            = $policyId");
    expect(cypher).not.toMatch(/OdrlPolicy \{id:/);
  });

  it("PUT merges on policyId", async () => {
    await PUT(
      req("PUT", {
        participantId: "ctx-1",
        policyId: "pol-1",
        policy: { "@id": "pol-1" },
      }),
    );
    const cypher = String(mockRunQuery.mock.calls[0][0]);
    expect(cypher).toMatch(/MERGE \(pol:OdrlPolicy \{policyId: \$policyId\}\)/);
    expect(cypher).not.toMatch(/OdrlPolicy \{id:/);
  });

  it("DELETE removes a policy stored under either key", async () => {
    const res = await DELETE(
      req("DELETE", { participantId: "ctx-1", policyId: "pol-1" }),
    );
    expect(res.status).toBe(200);
    const cypher = String(mockRunQuery.mock.calls[0][0]);
    expect(cypher).toContain("pol.policyId = $policyId OR pol.id = $policyId");
    expect(mockRunQuery.mock.calls[0][1]).toEqual({ policyId: "pol-1" });
  });
});
