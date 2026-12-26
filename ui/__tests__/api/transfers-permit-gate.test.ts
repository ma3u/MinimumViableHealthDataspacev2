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
 * POST /api/transfers runs the data permit gate first (Regulation (EU)
 * 2025/327, Art. 61(1)): no permit, no transfer. Issue #206, M3.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("@/lib/edc", () => ({
  edcClient: { management: vi.fn() },
  EDC_CONTEXT: "https://w3id.org/edc/connector/management/v2",
}));

const mockReadFile = vi.fn();
vi.mock("fs", () => ({
  default: { promises: { readFile: (...a: unknown[]) => mockReadFile(...a) } },
  promises: { readFile: (...a: unknown[]) => mockReadFile(...a) },
}));

vi.mock("@/lib/permit-gate", () => ({
  PERMIT_ARTICLE: "Regulation (EU) 2025/327, Art. 61(1) and Art. 68",
  checkPermit: vi.fn(),
  didFromCounterParty: (id?: string) =>
    id && id.includes("pharmaco") ? "did:web:pharmaco.de:research" : null,
  recordPermittedTransfer: vi.fn().mockResolvedValue(undefined),
}));

import { edcClient } from "@/lib/edc";
import { requireAuth } from "@/lib/auth-guard";
import { checkPermit, recordPermittedTransfer } from "@/lib/permit-gate";
import { __resetSharedStateForTests } from "@/lib/shared-state";
import { __resetCacheForTests } from "@/lib/server-cache";
import { GET, POST } from "@/app/api/transfers/route";

const mockManagement = vi.mocked(edcClient.management);
const mockCheckPermit = vi.mocked(checkPermit);
const mockRecord = vi.mocked(recordPermittedTransfer);
const mockRequireAuth = vi.mocked(requireAuth);

const RESEARCHER = {
  session: {
    user: {
      id: "researcher",
      name: "Researcher",
      email: "researcher@pharmaco.de",
    },
    roles: ["EDC_USER_PARTICIPANT", "DATA_USER"],
    accessToken: "",
  },
};
const ADMIN = {
  session: {
    user: { id: "test-admin", name: "Test Admin", email: "admin@test.example" },
    roles: ["EDC_ADMIN"],
    accessToken: "",
  },
};

const ALLOWED = {
  allowed: true,
  consumerDid: "did:web:pharmaco.de:research",
  permitId: "permit-app-pharmaco-1",
  datasetId: "dataset:synthea-fhir-r4-mvd",
  datasetMatched: true,
  validUntil: "2027-09-17T23:59:59Z",
  purpose: "SCIENTIFIC_RESEARCH",
  reason: "Covered by data permit permit-app-pharmaco-1.",
  article: "Regulation (EU) 2025/327, Art. 61(1) and Art. 68",
};
const REFUSED = {
  ...ALLOWED,
  allowed: false,
  permitId: null,
  datasetMatched: false,
  reason:
    "did:web:pharmaco.de:research holds no data permit: no health data access body has decided on an access application for this participant.",
};

function postTransfer(body: Record<string, unknown>) {
  return new NextRequest("http://localhost/api/transfers", {
    method: "POST",
    body: JSON.stringify({
      participantId: "pharmaco-ctx",
      contractId: "demo-agreement:fhir-cohort-bundle",
      assetId: "fhir-cohort-bundle",
      counterPartyAddress: "https://alpha-klinik.de/dsp/2025-1",
      ...body,
    }),
  });
}

describe("POST /api/transfers: the data permit gate", () => {
  beforeEach(() => {
    __resetSharedStateForTests();
    __resetCacheForTests();
    mockManagement.mockReset();
    mockCheckPermit.mockReset();
    mockRecord.mockClear();
    mockReadFile.mockResolvedValue("[]");
    mockRequireAuth.mockResolvedValue(RESEARCHER as never);
  });

  it("refuses a transfer without a permit, naming the article, and touches no connector", async () => {
    mockCheckPermit.mockResolvedValue(REFUSED);
    const res = await POST(postTransfer({}));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("No data permit covers this transfer");
    expect(body.article).toContain("Art. 61(1)");
    expect(body.reason).toContain("holds no data permit");
    expect(mockManagement).not.toHaveBeenCalled();
    expect(mockRecord).not.toHaveBeenCalled();

    const list = await GET(
      new NextRequest(
        "http://localhost/api/transfers?participantId=pharmaco-ctx",
      ),
    );
    const rows = (await list.json()) as { "@id": string }[];
    expect(rows.some((r) => r["@id"].startsWith("demo-transfer:"))).toBe(false);
  });

  it("checks the data user's own permit for the named dataset", async () => {
    mockCheckPermit.mockResolvedValue(ALLOWED);
    await POST(postTransfer({ datasetId: "dataset:synthea-fhir-r4-mvd" }));
    expect(mockCheckPermit).toHaveBeenCalledWith({
      consumerDid: "did:web:pharmaco.de:research",
      datasetId: "dataset:synthea-fhir-r4-mvd",
      assetId: "fhir-cohort-bundle",
    });
  });

  it("stamps the permit on a permitted demo transfer and records it for the audit trail", async () => {
    mockCheckPermit.mockResolvedValue(ALLOWED);
    const res = await POST(postTransfer({}));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.demo).toBe(true);
    expect(body.permitId).toBe("permit-app-pharmaco-1");
    expect(body.permitArticle).toContain("Art. 68");
    expect(mockRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        transferId: "demo-transfer:fhir-cohort-bundle",
        permitId: "permit-app-pharmaco-1",
        consumerDid: "did:web:pharmaco.de:research",
        demo: true,
      }),
    );
  });

  it("resolves the consumer from the agreement when a data holder transfers", async () => {
    mockRequireAuth.mockResolvedValue(ADMIN as never);
    mockReadFile.mockResolvedValue(
      JSON.stringify([
        {
          "@id": "neg-1",
          contractAgreementId: "agreement-live-0001",
          assetId: "fhir-patient-search",
          type: "PROVIDER",
          counterPartyId: "did:web:identityhub%3A7083:pharmaco",
        },
      ]),
    );
    mockCheckPermit.mockResolvedValue(ALLOWED);
    mockManagement.mockResolvedValue({ "@id": "tp-1", state: "STARTED" });
    const res = await POST(
      postTransfer({
        participantId: "alpha-ctx",
        contractId: "agreement-live-0001",
        assetId: "fhir-patient-search",
      }),
    );
    expect(res.status).toBe(201);
    expect(mockCheckPermit.mock.calls[0][0].consumerDid).toBe(
      "did:web:pharmaco.de:research",
    );
    expect(mockRecord).toHaveBeenCalledWith(
      expect.objectContaining({ transferId: "tp-1", demo: false }),
    );
  });

  it("checks the permit of the participant the operator acts as, not the login's (live agreement)", async () => {
    // The 2026-11-06 journey on ehds.mabu.red: an operator signed in as the
    // admin, acting as PharmaCo, started a transfer on a connector agreement.
    // The gate checked the admin login's DID (AlphaKlinik's), which holds no
    // permit, and refused although PharmaCo holds one.
    mockRequireAuth.mockResolvedValue({
      session: {
        ...ADMIN.session,
        user: { ...ADMIN.session.user, email: "admin@health-dataspace.local" },
      },
    } as never);
    mockCheckPermit.mockResolvedValue(ALLOWED);
    mockManagement.mockImplementation(async (path: string) => {
      if (path === "/v5/participants") {
        return [
          {
            "@id": "alpha-ctx",
            identity: "did:web:mvhd-identityhub.internal%3A7083:alpha-klinik",
          },
          {
            "@id": "3386f049-185a-4b5c-a24a-e5719df88412",
            identity: "did:web:mvhd-identityhub.internal%3A7083:pharmaco",
          },
        ];
      }
      if (path.includes("/contractagreements/")) {
        return { assetId: "fhir-patient-search" };
      }
      return { "@id": "tp-live", state: "STARTED" };
    });

    const res = await POST(
      postTransfer({
        participantId: "3386f049-185a-4b5c-a24a-e5719df88412",
        contractId: "3ae34dc5-4e50-43eb-a23c-9fca1dfb4b28",
        assetId: "fhir-patient-search",
      }),
    );

    expect(res.status).toBe(201);
    expect(mockCheckPermit.mock.calls[0][0].consumerDid).toBe(
      "did:web:pharmaco.de:research",
    );
  });

  it("checks the asset the agreement releases, not the one the caller names (ADR-129)", async () => {
    mockCheckPermit.mockResolvedValue(REFUSED);
    mockManagement.mockResolvedValue({ assetId: "fhir-cohort-bundle" });
    const res = await POST(
      postTransfer({
        contractId: "3ae34dc5-4e50-43eb-a23c-9fca1dfb4b28",
        // Catalogue metadata passes under any permit; the agreement is for more.
        assetId: "healthdcatap-catalog",
      }),
    );
    expect(res.status).toBe(403);
    expect(mockCheckPermit.mock.calls[0][0].assetId).toBe("fhir-cohort-bundle");
    expect(mockManagement.mock.calls.map((c) => c[0])).toEqual([
      "/v5/participants/pharmaco-ctx/contractagreements/3ae34dc5-4e50-43eb-a23c-9fca1dfb4b28",
    ]);
  });

  it("starts no transfer under an agreement it cannot read", async () => {
    mockCheckPermit.mockResolvedValue(ALLOWED);
    for (const answer of [
      () => Promise.reject(new Error("503 Service Unavailable")),
      () => Promise.resolve({ "@id": "agreement-without-asset" }),
    ]) {
      mockManagement.mockReset();
      mockManagement.mockImplementation(answer as never);
      const res = await POST(
        postTransfer({ contractId: "3ae34dc5-4e50-43eb-a23c-9fca1dfb4b28" }),
      );
      expect(res.status).toBe(502);
      expect(mockCheckPermit).not.toHaveBeenCalled();
      expect(mockManagement).toHaveBeenCalledTimes(1);
    }
  });

  it("refuses a contract id that is not one path segment", async () => {
    const res = await POST(postTransfer({ contractId: "../../ctx/assets" }));
    expect(res.status).toBe(400);
    expect(mockManagement).not.toHaveBeenCalled();
  });

  it("answers 503 when the permit register cannot be reached", async () => {
    mockCheckPermit.mockRejectedValue(new Error("Neo4j unavailable"));
    const res = await POST(postTransfer({}));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.article).toContain("Art. 61(1)");
    expect(mockManagement).not.toHaveBeenCalled();
  });

  it("still validates the request before the gate", async () => {
    const res = await POST(
      new NextRequest("http://localhost/api/transfers", {
        method: "POST",
        body: JSON.stringify({ participantId: "x" }),
      }),
    );
    expect(res.status).toBe(400);
    expect(mockCheckPermit).not.toHaveBeenCalled();
    expect(res).toBeInstanceOf(NextResponse);
  });
});
