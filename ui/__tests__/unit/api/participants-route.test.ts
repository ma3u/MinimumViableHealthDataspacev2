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
 * Tests for participant API routes:
 * - /api/participants/[id]/route.ts (PATCH)
 * - /api/participants/[id]/credentials/route.ts (GET)
 *
 * The id is the control plane context id since ADR-078; IdentityHub shares it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// Mock edcClient
const mockManagement = vi.fn();
const mockIdentity = vi.fn();
vi.mock("@/lib/edc", () => ({
  edcClient: {
    management: (...args: unknown[]) => mockManagement(...args),
    identity: (...args: unknown[]) => mockIdentity(...args),
  },
  EDC_CONTEXT: "https://w3id.org/edc/connector/management/v2",
}));

import { EdcApiError } from "@/lib/edc/client";
import { PATCH } from "@/app/api/participants/[id]/route";
import { GET as GetCredentials } from "@/app/api/participants/[id]/credentials/route";

const CTX = {
  "@id": "ctx-1",
  identity: "did:web:identityhub%3A7083:alpha-klinik",
  state: "CREATED",
  properties: { displayName: "Clinic", organization: "Clinic Org" },
};

describe("/api/participants/[id] PATCH", () => {
  beforeEach(() => {
    mockManagement.mockReset();
  });

  it("merges the new properties into the context's and PUTs the context", async () => {
    mockManagement.mockResolvedValueOnce(CTX).mockResolvedValueOnce(undefined);

    const req = new NextRequest("http://localhost/api/participants/ctx-1", {
      method: "PATCH",
      body: JSON.stringify({
        properties: { displayName: "Updated Clinic" },
      }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "ctx-1" }) });
    const data = await res.json();

    expect(data.ok).toBe(true);
    expect(mockManagement).toHaveBeenNthCalledWith(1, "/v5/participants/ctx-1");
    expect(mockManagement).toHaveBeenNthCalledWith(
      2,
      "/v5/participants/ctx-1",
      "PUT",
      expect.objectContaining({
        "@id": "ctx-1",
        identity: "did:web:identityhub%3A7083:alpha-klinik",
        properties: {
          displayName: "Updated Clinic",
          organization: "Clinic Org",
        },
      }),
    );
  });

  it("returns 400 when properties is missing", async () => {
    const req = new NextRequest("http://localhost/api/participants/ctx-1", {
      method: "PATCH",
      body: JSON.stringify({}),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "ctx-1" }) });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBe("Missing properties");
  });

  it("returns 400 when properties is not an object", async () => {
    const req = new NextRequest("http://localhost/api/participants/ctx-1", {
      method: "PATCH",
      body: JSON.stringify({ properties: "not-object" }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "ctx-1" }) });

    expect(res.status).toBe(400);
  });

  // The properties provisioning sets, and the one removal reads to tell a
  // context the hub onboarded from a seeded one (ADR-137). The setup's
  // session is an operator, so this holds for an operator too.
  it.each([
    ["role", { role: "EDC_ADMIN" }],
    ["registeredAt", { registeredAt: "2026-12-29T00:00:00Z" }],
    ["ehdsParticipantType", { ehdsParticipantType: "HDAB_AUTHORITY" }],
    ["a property the form does not have", { name: "test" }],
  ])("refuses %s before the control plane is asked", async (_what, extra) => {
    const req = new NextRequest("http://localhost/api/participants/ctx-1", {
      method: "PATCH",
      body: JSON.stringify({
        properties: { displayName: "Clinic", ...extra },
      }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "ctx-1" }) });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain(Object.keys(extra)[0]);
    expect(mockManagement).not.toHaveBeenCalled();
  });

  it.each([
    ["a number", { phone: 123 }],
    ["an object", { address: { street: "x" } }],
    ["text over 512 characters", { website: "x".repeat(513) }],
  ])("refuses a value that is %s", async (_what, properties) => {
    const req = new NextRequest("http://localhost/api/participants/ctx-1", {
      method: "PATCH",
      body: JSON.stringify({ properties }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "ctx-1" }) });

    expect(res.status).toBe(400);
    expect(mockManagement).not.toHaveBeenCalled();
  });

  it("takes every field the settings page sends", async () => {
    mockManagement.mockResolvedValueOnce(CTX).mockResolvedValueOnce(undefined);
    const form = {
      displayName: "Clinic",
      organization: "Clinic Org",
      contactPerson: "Dr. A",
      email: "a@clinic.example",
      phone: "+49 30 000",
      address: "Street 1",
      city: "Berlin",
      postalCode: "10115",
      country: "DE",
      website: "",
    };

    const req = new NextRequest("http://localhost/api/participants/ctx-1", {
      method: "PATCH",
      body: JSON.stringify({ properties: form }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "ctx-1" }) });

    expect(res.status).toBe(200);
    expect(mockManagement.mock.calls[1][2].properties).toMatchObject(form);
  });

  it("returns 502 when the control plane is unreachable", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));

    const req = new NextRequest("http://localhost/api/participants/ctx-1", {
      method: "PATCH",
      body: JSON.stringify({ properties: { displayName: "test" } }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "ctx-1" }) });

    expect(res.status).toBe(502);
    const data = await res.json();
    expect(data.error).toBe("Failed to update participant");
  });
});

describe("/api/participants/[id]/credentials GET", () => {
  beforeEach(() => {
    mockManagement.mockReset();
    mockIdentity.mockReset();
  });

  it("returns the context's credentials from IdentityHub", async () => {
    mockManagement.mockResolvedValue(CTX);
    mockIdentity.mockResolvedValue([
      {
        id: "vc-1",
        verifiableCredential: {
          credential: {
            id: "urn:vc:ehds-participant-1",
            type: ["VerifiableCredential", "MembershipCredential"],
            issuer: { id: "did:web:issuerservice%3A10016:issuer" },
            issuanceDate: "2026-11-05T00:00:00Z",
            credentialSubject: [{ participantId: "alpha-klinik" }],
          },
        },
      },
    ]);

    const req = new NextRequest(
      "http://localhost/api/participants/ctx-1/credentials",
    );
    const res = await GetCredentials(req, {
      params: Promise.resolve({ id: "ctx-1" }),
    });
    const data = await res.json();

    expect(mockIdentity).toHaveBeenCalledWith(
      "/v1/participants/ctx-1/credentials",
    );
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({
      profileId: "ctx-1",
      participantContextId: "ctx-1",
      did: "did:web:identityhub:7083:alpha-klinik",
    });
    expect(data[0].credentials[0].type).toContain("MembershipCredential");
  });

  it("carries an IdentityHub error rather than failing the request", async () => {
    mockManagement.mockResolvedValue(CTX);
    mockIdentity.mockRejectedValue(
      new EdcApiError(
        "EDC API error [identity] GET /v1/participants/ctx-1/credentials: 503\nupstream body",
        503,
      ),
    );

    const req = new NextRequest(
      "http://localhost/api/participants/ctx-1/credentials",
    );
    const res = await GetCredentials(req, {
      params: Promise.resolve({ id: "ctx-1" }),
    });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data[0].credentials).toEqual([]);
    // The status, not the IdentityHub's path or body (ADR-137).
    expect(data[0].error).toBe("the connector answered 503");
  });

  it("returns 502, without the connector's error, when the context cannot be read", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));

    const req = new NextRequest(
      "http://localhost/api/participants/ctx-4/credentials",
    );
    const res = await GetCredentials(req, {
      params: Promise.resolve({ id: "ctx-4" }),
    });

    expect(res.status).toBe(502);
    // What a caller may read; the cause itself is in the server's log.
    expect((await res.json()).detail).toBe(
      "the connector could not be reached",
    );
  });
});
