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
 * Tests for credential API routes:
 * - /api/credentials/[id]/route.ts (DELETE, a revocation)
 * - /api/credentials/definitions/route.ts (GET)
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// Mock neo4j runQuery
const mockRunQuery = vi.fn();
vi.mock("@/lib/neo4j", () => ({
  runQuery: (...args: unknown[]) => mockRunQuery(...args),
}));

// Mock edcClient
const mockIssuer = vi.fn();
vi.mock("@/lib/edc", () => ({
  edcClient: {
    issuer: (...args: unknown[]) => mockIssuer(...args),
  },
}));

// The admin audit chain: written before a revocation takes effect.
const mockRecordAdminEvent = vi.fn();
vi.mock("@/lib/admin-audit", async (orig) => ({
  ...(await orig<typeof import("@/lib/admin-audit")>()),
  recordAdminEvent: (...a: unknown[]) => mockRecordAdminEvent(...a),
}));

import { DELETE } from "@/app/api/credentials/[id]/route";
import { GET as GetDefinitions } from "@/app/api/credentials/definitions/route";

describe("/api/credentials/[id] DELETE revokes, never deletes (ADR-137)", () => {
  beforeEach(() => {
    mockRunQuery.mockReset();
    mockRecordAdminEvent.mockReset().mockResolvedValue(undefined);
  });

  it("sets the status to revoked, with when and by whom, and keeps the node", async () => {
    mockRunQuery
      .mockResolvedValueOnce([{ status: "active" }])
      .mockResolvedValueOnce([{ revoked: 1 }]);

    const req = new NextRequest("http://localhost/api/credentials/vc-123");
    const res = await DELETE(req, { params: { id: "vc-123" } });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data).toMatchObject({ status: "revoked", id: "vc-123" });
    const [cypher, args] = mockRunQuery.mock.calls[1];
    expect(cypher).toContain("SET vc.status = 'revoked'");
    expect(args).toMatchObject({ id: "vc-123", actorId: "admin@test.example" });
    for (const [q] of mockRunQuery.mock.calls) {
      expect(q).not.toMatch(/DELETE/);
    }
  });

  it("records the revocation on the admin audit chain before it takes effect", async () => {
    const order: string[] = [];
    mockRunQuery.mockImplementation(async (q: string) => {
      order.push(q.includes("SET") ? "revoke" : "read");
      return q.includes("SET") ? [{ revoked: 1 }] : [{ status: "active" }];
    });
    mockRecordAdminEvent.mockImplementation(async () => {
      order.push("audit");
    });

    await DELETE(new NextRequest("http://localhost/api/credentials/vc-1"), {
      params: { id: "vc-1" },
    });

    expect(order).toEqual(["read", "audit", "revoke"]);
    expect(mockRecordAdminEvent.mock.calls[0][0]).toMatchObject({
      event: "credential-revoke",
      target: "vc-1",
      actorRole: "EDC_ADMIN",
    });
  });

  it("changes nothing when the audit chain cannot record it", async () => {
    mockRunQuery.mockResolvedValueOnce([{ status: "active" }]);
    mockRecordAdminEvent.mockRejectedValue(
      new Error("audit trail answered 503"),
    );

    const res = await DELETE(
      new NextRequest("http://localhost/api/credentials/vc-1"),
      { params: { id: "vc-1" } },
    );

    expect(res.status).toBe(503);
    expect(mockRunQuery).toHaveBeenCalledTimes(1);
  });

  it("revokes a revoked credential once: no second write, no second event", async () => {
    mockRunQuery.mockResolvedValueOnce([{ status: "Revoked" }]);

    const res = await DELETE(
      new NextRequest("http://localhost/api/credentials/vc-1"),
      { params: { id: "vc-1" } },
    );

    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("revoked");
    expect(mockRunQuery).toHaveBeenCalledTimes(1);
    expect(mockRecordAdminEvent).not.toHaveBeenCalled();
  });

  it("returns 404 when credential not found", async () => {
    mockRunQuery.mockResolvedValue([]);

    const req = new NextRequest(
      "http://localhost/api/credentials/non-existent",
    );
    const res = await DELETE(req, { params: { id: "non-existent" } });
    const data = await res.json();

    expect(res.status).toBe(404);
    expect(data.error).toBe("Credential not found");
    expect(mockRecordAdminEvent).not.toHaveBeenCalled();
  });

  it("returns 400 when id is empty", async () => {
    const req = new NextRequest("http://localhost/api/credentials/");
    const res = await DELETE(req, { params: { id: "" } });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBe("Credential ID is required");
  });
});

describe("/api/credentials/definitions GET", () => {
  beforeEach(() => {
    mockIssuer.mockReset();
  });

  it("returns credential definitions from IssuerService", async () => {
    mockIssuer.mockResolvedValue([
      {
        id: "def-1",
        credentialType: "EHDSParticipantCredential",
        format: "JWT",
        attestations: [],
        validity: "P1Y",
      },
      {
        id: "def-2",
        type: "DataProcessingPurposeCredential",
        format: "JSON-LD",
      },
    ]);

    const res = await GetDefinitions();
    const data = await res.json();

    expect(data.definitions).toHaveLength(2);
    expect(data.definitions[0].credentialType).toBe(
      "EHDSParticipantCredential",
    );
    expect(data.definitions[1].credentialType).toBe(
      "DataProcessingPurposeCredential",
    );
  });

  it("waits long enough for the issuer to wake from zero replicas", async () => {
    mockIssuer.mockResolvedValue([]);

    await GetDefinitions();

    const options = mockIssuer.mock.calls[0][3] as { timeoutMs?: number };
    expect(options.timeoutMs).toBeGreaterThanOrEqual(30_000);
  });

  it("returns empty array when IssuerService is unreachable", async () => {
    mockIssuer.mockRejectedValue(new Error("ECONNREFUSED"));

    const res = await GetDefinitions();
    const data = await res.json();

    expect(data.definitions).toEqual([]);
    expect(data.error).toBeDefined();
  });

  it("handles non-array response gracefully", async () => {
    mockIssuer.mockResolvedValue({ unexpected: "format" });

    const res = await GetDefinitions();
    const data = await res.json();

    expect(data.definitions).toEqual([]);
  });
});
