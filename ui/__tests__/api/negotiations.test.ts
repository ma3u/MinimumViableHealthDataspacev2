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
 * API route tests for GET/POST /api/negotiations
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// Mock the EDC client
vi.mock("@/lib/edc", async (importOriginal) => ({
  edcClient: {
    management: vi.fn(),
  },
  EDC_CONTEXT: "https://w3id.org/edc/connector/management/v2",
  // The real query, so the tests see what the control plane is sent (#1076).
  newestFirstQuery: (await importOriginal<typeof import("@/lib/edc")>())
    .newestFirstQuery,
}));

// Mock fs to prevent loadMockNegotiations from reading bundled JSON
vi.mock("fs", () => ({
  default: {
    promises: {
      readFile: vi.fn().mockRejectedValue(new Error("mock fs disabled")),
    },
  },
  promises: {
    readFile: vi.fn().mockRejectedValue(new Error("mock fs disabled")),
  },
}));

// The provider context of these tests is one the hub knows
// (lib/edc/dsp-address.ts, ADR-137).
vi.mock("@/lib/edc/context-lookup", async (orig) => ({
  ...(await orig<typeof import("@/lib/edc/context-lookup")>()),
  identityOfContext: vi.fn(async (id: string) =>
    id === "spe-2" ? "did:web:identityhub%3A7083:spe-2" : null,
  ),
}));

import { edcClient } from "@/lib/edc";
import { GET, POST } from "@/app/api/negotiations/route";

const mockManagement = vi.mocked(edcClient.management);

describe("/api/negotiations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("GET", () => {
    it("should return 400 when participantId is missing", async () => {
      const req = new NextRequest("http://localhost:3000/api/negotiations");
      const response = await GET(req);

      expect(response.status).toBe(400);
      const data = await response.json();
      expect(data.error).toContain("participantId");
    });

    it("should list negotiations for a participant", async () => {
      const mockNegotiations = [
        { "@id": "neg-1", state: "CONFIRMED" },
        { "@id": "neg-2", state: "REQUESTED" },
      ];
      mockManagement.mockResolvedValue(mockNegotiations);

      const req = new NextRequest(
        "http://localhost:3000/api/negotiations?participantId=spe-1",
      );
      const response = await GET(req);
      const data = await response.json();

      expect(response.status).toBe(200);
      // #358: every row carries where it came from and whether the detail
      // route can serve it. These came from the control plane, so both.
      expect(data).toEqual(
        mockNegotiations.map((n) => ({
          ...n,
          source: "controlplane",
          openable: true,
        })),
      );
      expect(mockManagement).toHaveBeenCalledWith(
        "/v5/participants/spe-1/contractnegotiations/request",
        "POST",
        expect.objectContaining({ "@type": "QuerySpec" }),
      );
    });

    it("should return 200 with empty array when EDC fails (graceful degradation)", async () => {
      mockManagement.mockRejectedValue(new Error("Connection refused"));

      const req = new NextRequest(
        "http://localhost:3000/api/negotiations?participantId=spe-1",
      );
      const response = await GET(req);

      // Route gracefully degrades — returns mock data (empty because fs is mocked)
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(Array.isArray(data)).toBe(true);
    });
  });

  describe("POST", () => {
    it("should return 400 when required fields are missing", async () => {
      const req = new NextRequest("http://localhost:3000/api/negotiations", {
        method: "POST",
        body: JSON.stringify({ participantId: "spe-1" }),
      });
      const response = await POST(req);

      expect(response.status).toBe(400);
      const data = await response.json();
      expect(data.error).toContain("required");
    });

    it("should initiate a contract negotiation", async () => {
      const mockResult = { "@id": "neg-new", state: "REQUESTED" };
      mockManagement.mockResolvedValue(mockResult);

      const req = new NextRequest("http://localhost:3000/api/negotiations", {
        method: "POST",
        body: JSON.stringify({
          participantId: "spe-1",
          counterPartyAddress: "http://controlplane:8082/api/dsp",
          assetId: "asset-1",
          counterPartyId: "spe-2",
          offerId: "offer-1",
        }),
      });
      const response = await POST(req);
      const data = await response.json();

      expect(response.status).toBe(201);
      expect(data).toEqual(mockResult);
      expect(mockManagement).toHaveBeenCalledWith(
        "/v5/participants/spe-1/contractnegotiations",
        "POST",
        expect.objectContaining({
          "@type": "ContractRequest",
          counterPartyAddress:
            "http://controlplane:8082/api/dsp/spe-2/http-dsp-profile-2025-1",
          protocol: "http-dsp-profile-2025-1",
        }),
      );
    });

    it("should return 502 when negotiation initiation fails", async () => {
      mockManagement.mockRejectedValue(new Error("API error"));

      const req = new NextRequest("http://localhost:3000/api/negotiations", {
        method: "POST",
        body: JSON.stringify({
          participantId: "spe-1",
          counterPartyAddress: "http://controlplane:8082/api/dsp",
          counterPartyId: "spe-2",
          assetId: "asset-1",
          offerId: "offer-1",
        }),
      });
      const response = await POST(req);

      expect(response.status).toBe(502);
      const data = await response.json();
      expect(data.error).toContain("Failed to initiate");
    });
  });
});
