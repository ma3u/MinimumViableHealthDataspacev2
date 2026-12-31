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
 * API route tests for GET/POST /api/transfers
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

// Mock fs to prevent loadMockTransfers from reading bundled JSON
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

// The data permit gate (issue #206) is exercised in transfers-permit-gate.test.ts;
// here it lets every transfer through.
vi.mock("@/lib/permit-gate", () => ({
  PERMIT_ARTICLE: "Regulation (EU) 2025/327, Art. 61(1) and Art. 68",
  checkPermit: vi.fn().mockResolvedValue({
    allowed: true,
    consumerDid: "did:web:pharmaco.de:research",
    permitId: "permit-test",
    datasetId: null,
    datasetMatched: false,
    validUntil: null,
    purpose: null,
    reason: "test",
    article: "test",
  }),
  didFromCounterParty: () => null,
  recordPermittedTransfer: vi.fn().mockResolvedValue(undefined),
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
import { GET, POST } from "@/app/api/transfers/route";
import { __resetCacheForTests } from "@/lib/server-cache";

const mockManagement = vi.mocked(edcClient.management);

/** The DSP address of a context the hub knows. */
const SPE_2 = "http://controlplane:8082/api/dsp/spe-2/http-dsp-profile-2025-1";

describe("/api/transfers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The list keeps the control plane's page a few seconds (#1451): each
    // test starts without one, or the degradation test reads the last
    // test's rows instead of the failure.
    __resetCacheForTests();
  });

  describe("GET", () => {
    it("should return 400 when participantId is missing", async () => {
      const req = new NextRequest("http://localhost:3000/api/transfers");
      const response = await GET(req);

      expect(response.status).toBe(400);
      const data = await response.json();
      expect(data.error).toContain("participantId");
    });

    it("should list transfers for a participant", async () => {
      const mockTransfers = [
        { "@id": "tp-1", state: "COMPLETED" },
        { "@id": "tp-2", state: "STARTED" },
      ];
      mockManagement.mockResolvedValue(mockTransfers);

      const req = new NextRequest(
        "http://localhost:3000/api/transfers?participantId=spe-1",
      );
      const response = await GET(req);
      const data = await response.json();

      expect(response.status).toBe(200);
      // #358: every row carries where it came from and whether the detail
      // route can serve it. These came from the control plane, so both.
      expect(data).toEqual(
        mockTransfers.map((t) => ({
          ...t,
          source: "controlplane",
          openable: true,
        })),
      );
      expect(mockManagement).toHaveBeenCalledWith(
        "/v5/participants/spe-1/transferprocesses/request",
        "POST",
        // Newest first, one page of 50 unless asked (#1076, #1088).
        expect.objectContaining({
          "@type": "QuerySpec",
          sortField: "createdAt",
          sortOrder: "DESC",
          limit: 50,
        }),
      );
    });

    it("should return 200 with empty array when EDC fails (graceful degradation)", async () => {
      mockManagement.mockRejectedValue(new Error("Timeout"));

      const req = new NextRequest(
        "http://localhost:3000/api/transfers?participantId=spe-1",
      );
      const response = await GET(req);

      // Route gracefully degrades — returns mock data (empty because fs is mocked)
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(Array.isArray(data)).toBe(true);
    });
  });

  describe("POST", () => {
    /** The connector holds the agreement, and starts a transfer under it. */
    const connector = (transfer: Record<string, unknown>) =>
      mockManagement.mockImplementation(async (path: string) =>
        path.includes("/contractagreements/")
          ? { "@id": "contract-123", assetId: "asset-1" }
          : transfer,
      );

    it("should return 400 when required fields are missing", async () => {
      const req = new NextRequest("http://localhost:3000/api/transfers", {
        method: "POST",
        body: JSON.stringify({ participantId: "spe-1" }),
      });
      const response = await POST(req);

      expect(response.status).toBe(400);
      const data = await response.json();
      expect(data.error).toContain("required");
    });

    it("should initiate a data transfer", async () => {
      const mockResult = { "@id": "tp-new", state: "REQUESTED" };
      connector(mockResult);

      const req = new NextRequest("http://localhost:3000/api/transfers", {
        method: "POST",
        body: JSON.stringify({
          participantId: "spe-1",
          contractId: "contract-123",
          counterPartyAddress: SPE_2,
          assetId: "asset-1",
          transferType: "HttpData-PULL",
        }),
      });
      const response = await POST(req);
      const data = await response.json();

      expect(response.status).toBe(201);
      // The permit stamp (issue #206) rides along with the connector's answer.
      expect(data).toMatchObject(mockResult);
      expect(mockManagement).toHaveBeenCalledWith(
        "/v5/participants/spe-1/transferprocesses",
        "POST",
        expect.objectContaining({
          "@type": "TransferRequest",
          contractId: "contract-123",
          counterPartyAddress: SPE_2,
          protocol: "http-dsp-profile-2025-1",
          transferType: "HttpData-PULL",
          dataDestination: expect.objectContaining({
            "@type": "DataAddress",
            type: "HttpProxy",
          }),
        }),
      );
    });

    it("should use default transferType when not provided", async () => {
      connector({ "@id": "tp-new" });

      const req = new NextRequest("http://localhost:3000/api/transfers", {
        method: "POST",
        body: JSON.stringify({
          participantId: "spe-1",
          contractId: "contract-123",
          counterPartyAddress: SPE_2,
        }),
      });
      await POST(req);

      expect(mockManagement).toHaveBeenCalledWith(
        expect.any(String),
        "POST",
        expect.objectContaining({
          transferType: "HttpData-PULL",
        }),
      );
    });

    it("should return 502 when transfer initiation fails", async () => {
      mockManagement.mockRejectedValue(new Error("API error"));

      const req = new NextRequest("http://localhost:3000/api/transfers", {
        method: "POST",
        body: JSON.stringify({
          participantId: "spe-1",
          contractId: "contract-123",
          counterPartyAddress: SPE_2,
        }),
      });
      const response = await POST(req);

      expect(response.status).toBe(502);
      const data = await response.json();
      // The connector's own error stays in the server's log (ADR-137).
      expect(data).toEqual({
        error: "Failed to initiate data transfer",
        detail: "the connector could not be reached",
      });
    });
  });
});
