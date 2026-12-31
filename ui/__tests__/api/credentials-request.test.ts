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
 * API route tests for POST /api/credentials/request
 *
 * Tests credential issuance request endpoint.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/edc", () => ({
  edcClient: {
    issuer: vi.fn(),
    identity: vi.fn(),
  },
}));

// The contexts the tests request for, as the control plane names them. The
// setup's session is an operator, who acts as any (ADR-129).
vi.mock("@/lib/edc/context-lookup", () => ({
  identityOfContext: vi.fn(async (id: string) =>
    id === "ctx-1" ? "did:web:identityhub%3A7083:alpha-klinik" : null,
  ),
  contextIdForDid: vi.fn(),
  forgetContexts: vi.fn(),
}));

import { edcClient } from "@/lib/edc";
import { EdcApiError } from "@/lib/edc/client";
import { POST } from "@/app/api/credentials/request/route";

const mockIssuer = vi.mocked(edcClient.issuer);
const mockIdentity = vi.mocked(edcClient.identity);

const request = (body: unknown) =>
  new NextRequest("http://localhost:3000/api/credentials/request", {
    method: "POST",
    body: JSON.stringify(body),
  });

const DEFINITIONS = [
  {
    credentialType: "MembershipCredential",
    id: "membership-credential-def",
    format: "VC1_0_JWT",
  },
  {
    credentialType: "EHDSParticipantCredential",
    id: "ehds-participant-credential-def",
    format: "VC1_0_JWT",
  },
];

describe("POST /api/credentials/request", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should return 400 when participantContextId is missing", async () => {
    const response = await POST(
      request({ credentialType: "MembershipCredential" }),
    );

    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.error).toContain("participantContextId");
  });

  it("should return 400 when credentialType is missing", async () => {
    const response = await POST(request({ participantContextId: "ctx-1" }));

    expect(response.status).toBe(400);
  });

  it.each(["DataQualityLabelCredential", "DataProcessingPurposeCredential"])(
    "refuses %s: it follows an assessment, not a request (ADR-137)",
    async (credentialType) => {
      const response = await POST(
        request({ participantContextId: "ctx-1", credentialType }),
      );

      expect(response.status).toBe(400);
      expect((await response.json()).error).toContain("assessment");
      expect(mockIssuer).not.toHaveBeenCalled();
      expect(mockIdentity).not.toHaveBeenCalled();
    },
  );

  it("refuses a context id that is no plain path segment", async () => {
    const response = await POST(
      request({
        participantContextId: "../issuer",
        credentialType: "MembershipCredential",
      }),
    );

    expect(response.status).toBe(400);
    expect(mockIdentity).not.toHaveBeenCalled();
  });

  it("should return 404 when no matching credential definition found", async () => {
    mockIssuer.mockResolvedValue([
      { credentialType: "SomeOtherType", id: "def-1" },
    ]);

    const response = await POST(
      request({
        participantContextId: "ctx-1",
        credentialType: "MembershipCredential",
      }),
    );
    const data = await response.json();

    expect(response.status).toBe(404);
    expect(data.error).toContain("No credential definition found");
    expect(data.availableTypes).toEqual(["SomeOtherType"]);
    expect(mockIdentity).not.toHaveBeenCalled();
  });

  it("has the participant's IdentityHub ask the issuer, then says so", async () => {
    mockIssuer.mockResolvedValue(DEFINITIONS);
    // The IdentityHub answers with the bare holder pid, which is not JSON.
    mockIdentity.mockRejectedValue(new SyntaxError("Unexpected token"));

    const response = await POST(
      request({
        participantContextId: "ctx-1",
        credentialType: "EHDSParticipantCredential",
      }),
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(mockIdentity).toHaveBeenCalledWith(
      "/v1/participants/ctx-1/credentials/request",
      "POST",
      expect.objectContaining({
        credentials: [
          {
            id: "ehds-participant-credential-def",
            type: "EHDSParticipantCredential",
            format: "VC1_0_JWT",
          },
        ],
      }),
    );
    expect(data.status).toBe("credential_request_submitted");
    expect(data.credentialType).toBe("EHDSParticipantCredential");
    expect(data.participantContextId).toBe("ctx-1");
    expect(data.definitionId).toBe("ehds-participant-credential-def");
  });

  it("does not say it submitted a request the IdentityHub refused", async () => {
    mockIssuer.mockResolvedValue(DEFINITIONS);
    mockIdentity.mockRejectedValue(
      new EdcApiError(
        "EDC API error [identity] POST /v1/participants/ctx-1/credentials/request: 400\nbody",
        400,
      ),
    );

    const response = await POST(
      request({
        participantContextId: "ctx-1",
        credentialType: "MembershipCredential",
      }),
    );
    const data = await response.json();

    expect(response.status).toBe(502);
    expect(data.status).toBeUndefined();
    expect(data.detail).toBe("the connector answered 400");
  });

  it("should return 502 when issuer API fails", async () => {
    mockIssuer.mockRejectedValue(new Error("Connection refused"));

    const response = await POST(
      request({
        participantContextId: "ctx-1",
        credentialType: "MembershipCredential",
      }),
    );

    expect(response.status).toBe(502);
    const data = await response.json();
    expect(data.error).toContain("Failed to request credential issuance");
    expect(JSON.stringify(data)).not.toContain("Connection refused");
  });
});
