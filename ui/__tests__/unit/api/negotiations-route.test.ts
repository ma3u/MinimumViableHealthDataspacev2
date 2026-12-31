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
 * Unit tests for /api/negotiations route — focusing on uncovered branches.
 *
 * Covers: catalog pre-fetch mode, buildDspEndpoint variants, policyId
 * fallback, providerDid/counterPartyId assigner logic, deduplication of
 * real + mock negotiations, non-array EDC response, error message types.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ── Mocks ────────────────────────────────────────────────────────────
const mockManagement = vi.fn();
vi.mock("@/lib/edc", async (importOriginal) => ({
  edcClient: {
    management: (...args: unknown[]) => mockManagement(...args),
  },
  EDC_CONTEXT: "https://w3id.org/edc/connector/management/v2",
  // The real query, so the tests see what the control plane is sent (#1076).
  newestFirstQuery: (await importOriginal<typeof import("@/lib/edc")>())
    .newestFirstQuery,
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

// The provider contexts these tests negotiate with are contexts the hub knows
// (lib/edc/dsp-address.ts, ADR-137); any other id is not.
vi.mock("@/lib/edc/context-lookup", async (orig) => ({
  ...(await orig<typeof import("@/lib/edc/context-lookup")>()),
  identityOfContext: vi.fn(async (id: string) =>
    ["prov", "prov-ctx", "provider-ctx", "prov-id", "prov-uuid"].includes(id)
      ? `did:web:identityhub%3A7083:${id}`
      : null,
  ),
}));

import { GET, POST } from "@/app/api/negotiations/route";
import { __resetCacheForTests } from "@/lib/server-cache";

// ── Setup ────────────────────────────────────────────────────────────
beforeEach(() => {
  vi.clearAllMocks();
  __resetCacheForTests();
  mockReadFile.mockReset();
});

// =====================================================================
// GET /api/negotiations
// =====================================================================
describe("GET /api/negotiations", () => {
  it("should return 400 when participantId is missing", async () => {
    const res = await GET(
      new NextRequest("http://localhost:3000/api/negotiations"),
    );

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("participantId");
  });

  // ── Catalog pre-fetch mode ────────────────────────────────────────

  it("should fetch provider catalog when catalog=true", async () => {
    const mockCatalog = {
      "@type": "dcat:Catalog",
      "dcat:dataset": [{ "@id": "asset-1" }],
    };
    mockManagement
      .mockResolvedValueOnce([
        { "@id": "other-ctx", identity: "did:web:pharmaco.de:research" },
        { "@id": "alpha-ctx", identity: "did:web:alpha-klinik.de" },
      ])
      .mockResolvedValueOnce(mockCatalog);

    const res = await GET(
      new NextRequest(
        "http://localhost:3000/api/negotiations?participantId=ctx-1&catalog=true&providerDid=did:web:alpha-klinik.de",
      ),
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data["@type"]).toBe("dcat:Catalog");
    expect(mockManagement).toHaveBeenCalledWith("/v5/participants");
    // The provider's DSP address carries its context id and the profile id;
    // the v1alpha catalog-by-DID endpoint is gone in EDC 0.18 (#542).
    expect(mockManagement).toHaveBeenCalledWith(
      "/v5/participants/ctx-1/catalog/request",
      "POST",
      {
        "@context": ["https://w3id.org/edc/connector/management/v2"],
        "@type": "CatalogRequest",
        counterPartyAddress:
          "http://controlplane:8082/api/dsp/alpha-ctx/http-dsp-profile-2025-1",
        counterPartyId: "did:web:alpha-klinik.de",
        protocol: "http-dsp-profile-2025-1",
      },
    );
  });

  it("should answer 502 naming the DID when no participant context has it", async () => {
    mockManagement.mockResolvedValueOnce([
      { "@id": "other-ctx", identity: "did:web:pharmaco.de:research" },
    ]);

    const res = await GET(
      new NextRequest(
        "http://localhost:3000/api/negotiations?participantId=ctx-1&catalog=true&providerDid=did:web:unknown.example",
      ),
    );
    const data = await res.json();

    expect(res.status).toBe(502);
    expect(data.detail).toContain("did:web:unknown.example");
    // The list was read for this request, so a miss is not asked again (#1088).
    expect(mockManagement).toHaveBeenCalledTimes(1);
  });

  it("should return 400 when catalog=true but providerDid is missing", async () => {
    const res = await GET(
      new NextRequest(
        "http://localhost:3000/api/negotiations?participantId=ctx-1&catalog=true",
      ),
    );
    const data = await res.json();

    expect(res.status).toBe(400);
    expect(data.error).toContain("providerDid");
  });

  it("should return 502 when catalog fetch fails, without the connector's error (ADR-137)", async () => {
    mockManagement.mockRejectedValue(
      new Error("EDC API error [management] POST /v5/participants: 500"),
    );

    const res = await GET(
      new NextRequest(
        "http://localhost:3000/api/negotiations?participantId=ctx-1&catalog=true&providerDid=did:web:test",
      ),
    );
    const data = await res.json();

    expect(res.status).toBe(502);
    expect(data.error).toContain("catalog");
    expect(data.detail).toBe("the connector could not be reached");
    expect(JSON.stringify(data)).not.toContain("/v5/participants");
  });

  it("should stringify non-Error catalog exceptions", async () => {
    mockManagement.mockRejectedValue("string error");

    const res = await GET(
      new NextRequest(
        "http://localhost:3000/api/negotiations?participantId=ctx-1&catalog=true&providerDid=did:web:test",
      ),
    );
    const data = await res.json();

    expect(res.status).toBe(502);
    expect(data.detail).toBe("the connector could not be reached");
  });

  // ── Negotiation list + mock merging ───────────────────────────────

  it("should merge real and mock negotiations", async () => {
    mockManagement.mockResolvedValue([
      { "@id": "neg-real-1", state: "CONFIRMED" },
    ]);
    mockReadFile.mockResolvedValue(
      JSON.stringify([
        { "@id": "neg-mock-1", state: "FINALIZED" },
        { "@id": "neg-mock-2", state: "REQUESTED" },
      ]),
    );

    const res = await GET(
      new NextRequest(
        "http://localhost:3000/api/negotiations?participantId=ctx-1",
      ),
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data).toHaveLength(3);
    expect(data[0]["@id"]).toBe("neg-real-1");
  });

  it("should deduplicate mock negotiations that have same @id as real ones", async () => {
    mockManagement.mockResolvedValue([{ "@id": "neg-1", state: "CONFIRMED" }]);
    mockReadFile.mockResolvedValue(
      JSON.stringify([
        { "@id": "neg-1", state: "REQUESTED" }, // duplicate
        { "@id": "neg-2", state: "FINALIZED" },
      ]),
    );

    const res = await GET(
      new NextRequest(
        "http://localhost:3000/api/negotiations?participantId=ctx-1",
      ),
    );
    const data = await res.json();

    // neg-1 from mock is deduplicated, only real neg-1 + mock neg-2 remain
    expect(data).toHaveLength(2);
    expect(data[0]).toEqual({
      "@id": "neg-1",
      state: "CONFIRMED",
      source: "controlplane",
      openable: true,
    });
    // #358: the surviving mock row says so, and says it cannot be opened.
    expect(data[1]).toEqual({
      "@id": "neg-2",
      state: "FINALIZED",
      source: "mock",
      openable: false,
    });
  });

  it("should convert non-array EDC response to empty array", async () => {
    mockManagement.mockResolvedValue({ unexpected: true });
    mockReadFile.mockRejectedValue(new Error("ENOENT"));

    const res = await GET(
      new NextRequest(
        "http://localhost:3000/api/negotiations?participantId=ctx-1",
      ),
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(Array.isArray(data)).toBe(true);
  });

  it("should return only mock data when EDC fails gracefully", async () => {
    mockManagement.mockRejectedValue(new Error("Connection refused"));
    mockReadFile.mockResolvedValue(
      JSON.stringify([{ "@id": "neg-mock-1", state: "FINALIZED" }]),
    );

    const res = await GET(
      new NextRequest(
        "http://localhost:3000/api/negotiations?participantId=ctx-1",
      ),
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data).toHaveLength(1);
    expect(data[0]["@id"]).toBe("neg-mock-1");
  });

  it("should return empty array when both EDC and mock file fail", async () => {
    mockManagement.mockRejectedValue(new Error("Connection refused"));
    mockReadFile.mockRejectedValue(new Error("ENOENT"));

    const res = await GET(
      new NextRequest(
        "http://localhost:3000/api/negotiations?participantId=ctx-1",
      ),
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data).toEqual([]);
  });

  it("should call correct EDC endpoint for negotiation list", async () => {
    mockManagement.mockResolvedValue([]);
    mockReadFile.mockRejectedValue(new Error("ENOENT"));

    await GET(
      new NextRequest(
        "http://localhost:3000/api/negotiations?participantId=my-ctx",
      ),
    );

    expect(mockManagement).toHaveBeenCalledWith(
      "/v5/participants/my-ctx/contractnegotiations/request",
      "POST",
      expect.objectContaining({
        "@type": "QuerySpec",
        filterExpression: [],
        // Newest first and a page over 50: the default page of 50 oldest rows
        // hid every new negotiation once a participant had more (#1076).
        sortField: "createdAt",
        sortOrder: "DESC",
        limit: 50,
      }),
    );
  });
});

// =====================================================================
// POST /api/negotiations
// =====================================================================
describe("POST /api/negotiations", () => {
  function postReq(body: unknown) {
    return new NextRequest("http://localhost:3000/api/negotiations", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  // ── Validation ─────────────────────────────────────────────────────

  it("should return 400 when participantId is missing", async () => {
    const res = await POST(
      postReq({
        counterPartyAddress: "http://controlplane:8082/api/dsp",
        assetId: "a1",
      }),
    );

    expect(res.status).toBe(400);
  });

  it("says the connector was reset when it no longer knows the context", async () => {
    mockManagement.mockRejectedValue(
      new Error(
        'EDC API error [management] POST /v5/participants/old-ctx/contractnegotiations: 404 Not Found [{"message":"Object of type ParticipantContext with ID old-ctx was not found","type":"ObjectNotFound"}]',
      ),
    );
    const res = await POST(
      postReq({
        participantId: "old-ctx",
        counterPartyId: "prov-ctx",
        assetId: "a1",
        offerId: "o1",
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.staleContext).toBe("old-ctx");
    expect(body.detail).toMatch(/Reload the page/);
  });

  it("uses this deployment's DSP base when counterPartyAddress is missing", async () => {
    // The page used to send a fixed http://controlplane:8082, which does not
    // resolve on Azure (#876); without an address the server's base applies.
    mockManagement.mockResolvedValue({ "@id": "neg-1" });
    const res = await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyId: "prov-ctx",
        assetId: "a1",
        offerId: "o1",
      }),
    );

    expect(res.status).toBe(201);
    const sent = mockManagement.mock.calls.at(-1)?.[2] as {
      counterPartyAddress: string;
    };
    expect(sent.counterPartyAddress).toBe(
      "http://controlplane:8082/api/dsp/prov-ctx/http-dsp-profile-2025-1",
    );
  });

  it("should return 400 when assetId is missing", async () => {
    const res = await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress: "http://controlplane:8082/api/dsp",
        offerId: "o1",
      }),
    );

    expect(res.status).toBe(400);
  });

  it("should return 400 when both offerId and policyId are missing", async () => {
    const res = await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress: "http://controlplane:8082/api/dsp",
        assetId: "a1",
      }),
    );
    const data = await res.json();

    expect(res.status).toBe(400);
    expect(data.error).toContain("offerId");
  });

  it("sends the offer's own policy back whole, its prohibitions included (ADR-077)", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-1" });
    const offered = {
      "@type": "Offer",
      permission: [
        {
          action: "use",
          constraint: [
            {
              leftOperand: "spatial",
              operator: "isPartOf",
              rightOperand: "EU/EEA",
            },
          ],
        },
      ],
      prohibition: [{ action: "ehds:reIdentify" }],
    };
    await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyId: "prov",
        assetId: "a1",
        offerId: "offer-9",
        providerDid: "did:web:x",
        policy: offered,
      }),
    );

    const sent = mockManagement.mock.calls.at(-1)?.[2] as {
      policy: Record<string, unknown>;
    };
    expect(sent.policy).toMatchObject({
      "@id": "offer-9",
      "@type": "Offer",
      assigner: "did:web:x",
      target: "a1",
      prohibition: [{ action: "ehds:reIdentify" }],
    });
    expect(sent.policy.permission).toEqual(offered.permission);
  });

  // ── DSP endpoint building ─────────────────────────────────────────

  it("should build DSP endpoint with counterPartyId and profile id", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-1" });

    await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress: "http://controlplane:8082/api/dsp",
        counterPartyId: "provider-ctx",
        assetId: "a1",
        offerId: "offer-1",
      }),
    );

    expect(mockManagement).toHaveBeenCalledWith(
      expect.any(String),
      "POST",
      expect.objectContaining({
        counterPartyAddress:
          "http://controlplane:8082/api/dsp/provider-ctx/http-dsp-profile-2025-1",
      }),
    );
  });

  it("should keep an endpoint that already ends with the profile id", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-1" });

    await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress:
          "http://controlplane:8082/api/dsp/provider-ctx/http-dsp-profile-2025-1",
        counterPartyId: "provider-ctx",
        assetId: "a1",
        offerId: "offer-1",
      }),
    );

    expect(mockManagement).toHaveBeenCalledWith(
      expect.any(String),
      "POST",
      expect.objectContaining({
        counterPartyAddress:
          "http://controlplane:8082/api/dsp/provider-ctx/http-dsp-profile-2025-1",
      }),
    );
  });

  it("should replace a pre-0.18 /2025-1 suffix with the profile id", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-1" });

    await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress:
          "http://controlplane:8082/api/dsp/provider-ctx/2025-1",
        counterPartyId: "other-ctx",
        assetId: "a1",
        offerId: "offer-1",
      }),
    );

    expect(mockManagement).toHaveBeenCalledWith(
      expect.any(String),
      "POST",
      expect.objectContaining({
        counterPartyAddress:
          "http://controlplane:8082/api/dsp/provider-ctx/http-dsp-profile-2025-1",
      }),
    );
  });

  it("should strip trailing slashes from counterPartyAddress", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-1" });

    await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress: "http://controlplane:8082/api/dsp///",
        counterPartyId: "prov",
        assetId: "a1",
        offerId: "offer-1",
      }),
    );

    expect(mockManagement).toHaveBeenCalledWith(
      expect.any(String),
      "POST",
      expect.objectContaining({
        counterPartyAddress:
          "http://controlplane:8082/api/dsp/prov/http-dsp-profile-2025-1",
      }),
    );
  });

  it("should handle endpoint with ctxId already embedded", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-1" });

    await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress: "http://controlplane:8082/api/dsp/prov-id",
        counterPartyId: "prov-id",
        assetId: "a1",
        offerId: "offer-1",
      }),
    );

    expect(mockManagement).toHaveBeenCalledWith(
      expect.any(String),
      "POST",
      expect.objectContaining({
        counterPartyAddress:
          "http://controlplane:8082/api/dsp/prov-id/http-dsp-profile-2025-1",
      }),
    );
  });

  // ── Policy ID selection ───────────────────────────────────────────

  it.each([
    [
      "another host",
      "http://elsewhere.example/api/dsp/prov/http-dsp-profile-2025-1",
    ],
    [
      "another port",
      "http://controlplane:9999/api/dsp/prov/http-dsp-profile-2025-1",
    ],
    [
      "credentials",
      "http://user:pw@controlplane:8082/api/dsp/prov/http-dsp-profile-2025-1",
    ],
    [
      "a query",
      "http://controlplane:8082/api/dsp/prov/http-dsp-profile-2025-1?x=1",
    ],
    [
      "a path the connector does not route",
      "http://controlplane:8082/api/dsp/prov/http-dsp-profile-2025-1/extra",
    ],
    ["another protocol", "ftp://controlplane:8082/api/dsp/prov"],
    [
      "a context the hub does not know",
      "http://controlplane:8082/api/dsp/unknown-ctx/http-dsp-profile-2025-1",
    ],
  ])(
    "refuses an address with %s before the connector is asked (ADR-137)",
    async (_what, counterPartyAddress) => {
      const res = await POST(
        postReq({
          participantId: "ctx-1",
          counterPartyAddress,
          counterPartyId: "prov",
          assetId: "a1",
          offerId: "offer-1",
        }),
      );

      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain("counterPartyAddress");
      expect(mockManagement).not.toHaveBeenCalled();
    },
  );

  it("refuses a counterparty id the hub does not know as a context", async () => {
    const res = await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyId: "../../v5/participants",
        assetId: "a1",
        offerId: "offer-1",
      }),
    );

    expect(res.status).toBe(400);
    expect(mockManagement).not.toHaveBeenCalled();
  });

  it("should use offerId as the ODRL offer @id", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-1" });

    await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress: "http://controlplane:8082/api/dsp",
        counterPartyId: "prov",
        assetId: "a1",
        offerId: "my-offer",
      }),
    );

    expect(mockManagement).toHaveBeenCalledWith(
      expect.any(String),
      "POST",
      expect.objectContaining({
        policy: expect.objectContaining({
          "@id": "my-offer",
        }),
      }),
    );
  });

  it("should fall back to policyId when offerId is not provided", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-1" });

    await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress: "http://controlplane:8082/api/dsp",
        counterPartyId: "prov",
        assetId: "a1",
        policyId: "legacy-policy",
      }),
    );

    expect(mockManagement).toHaveBeenCalledWith(
      expect.any(String),
      "POST",
      expect.objectContaining({
        policy: expect.objectContaining({
          "@id": "legacy-policy",
        }),
      }),
    );
  });

  // ── Assigner logic ────────────────────────────────────────────────

  it("should use providerDid as ODRL assigner", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-1" });

    await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress: "http://controlplane:8082/api/dsp",
        counterPartyId: "prov",
        providerDid: "did:web:alpha-klinik.de",
        assetId: "a1",
        offerId: "offer-1",
      }),
    );

    expect(mockManagement).toHaveBeenCalledWith(
      expect.any(String),
      "POST",
      expect.objectContaining({
        policy: expect.objectContaining({
          assigner: "did:web:alpha-klinik.de",
        }),
      }),
    );
  });

  it("should fall back to counterPartyId as assigner when providerDid is missing", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-1" });

    await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress: "http://controlplane:8082/api/dsp",
        counterPartyId: "prov-uuid",
        assetId: "a1",
        offerId: "offer-1",
      }),
    );

    expect(mockManagement).toHaveBeenCalledWith(
      expect.any(String),
      "POST",
      expect.objectContaining({
        policy: expect.objectContaining({
          assigner: "prov-uuid",
        }),
      }),
    );
  });

  it("should use empty string as assigner when neither providerDid nor counterPartyId provided", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-1" });

    await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress:
          "http://controlplane:8082/api/dsp/prov-ctx/http-dsp-profile-2025-1",
        assetId: "a1",
        offerId: "offer-1",
      }),
    );

    expect(mockManagement).toHaveBeenCalledWith(
      expect.any(String),
      "POST",
      expect.objectContaining({
        policy: expect.objectContaining({
          assigner: "",
        }),
      }),
    );
  });

  // ── Successful negotiation ────────────────────────────────────────

  it("should return 201 with EDC result on successful negotiation", async () => {
    const mockResult = {
      "@id": "neg-new",
      "@type": "ContractNegotiation",
      state: "REQUESTED",
    };
    mockManagement.mockResolvedValue(mockResult);

    const res = await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress: "http://controlplane:8082/api/dsp",
        counterPartyId: "prov",
        assetId: "a1",
        offerId: "offer-1",
      }),
    );
    const data = await res.json();

    expect(res.status).toBe(201);
    expect(data).toEqual(mockResult);
  });

  it("should include DSP protocol version in negotiation payload", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-1" });

    await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress: "http://controlplane:8082/api/dsp",
        counterPartyId: "prov",
        assetId: "a1",
        offerId: "offer-1",
      }),
    );

    expect(mockManagement).toHaveBeenCalledWith(
      expect.any(String),
      "POST",
      expect.objectContaining({
        protocol: "http-dsp-profile-2025-1",
        "@type": "ContractRequest",
      }),
    );
  });

  it("should set assetId as the ODRL policy target", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-1" });

    await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress: "http://controlplane:8082/api/dsp",
        counterPartyId: "prov",
        assetId: "my-asset",
        offerId: "offer-1",
      }),
    );

    expect(mockManagement).toHaveBeenCalledWith(
      expect.any(String),
      "POST",
      expect.objectContaining({
        policy: expect.objectContaining({
          target: "my-asset",
          permission: [{ action: "use" }],
        }),
      }),
    );
  });

  // ── Error paths ───────────────────────────────────────────────────

  it("should return 502 when EDC negotiation initiation fails", async () => {
    mockManagement.mockRejectedValue(new Error("Service unavailable"));

    const res = await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress: "http://controlplane:8082/api/dsp",
        counterPartyId: "prov",
        assetId: "a1",
        offerId: "offer-1",
      }),
    );
    const data = await res.json();

    expect(res.status).toBe(502);
    expect(data.error).toContain("Failed to initiate");
    // The connector's own error stays in the server's log (ADR-137).
    expect(data.detail).toBe("the connector could not be reached");
  });

  it("should stringify non-Error exceptions in POST", async () => {
    mockManagement.mockRejectedValue("raw string error");

    const res = await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress: "http://controlplane:8082/api/dsp",
        counterPartyId: "prov",
        assetId: "a1",
        offerId: "offer-1",
      }),
    );
    const data = await res.json();

    expect(res.status).toBe(502);
    expect(data.detail).toBe("the connector could not be reached");
  });

  it("should use empty counterPartyId when not provided", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-1" });

    await POST(
      postReq({
        participantId: "ctx-1",
        counterPartyAddress:
          "http://controlplane:8082/api/dsp/prov-ctx/http-dsp-profile-2025-1",
        assetId: "a1",
        offerId: "offer-1",
      }),
    );

    expect(mockManagement).toHaveBeenCalledWith(
      expect.any(String),
      "POST",
      expect.objectContaining({
        counterPartyId: "",
      }),
    );
  });
});
