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
 * Who may call the routes ADR-137 narrows, with the real guard (setup.ts
 * mocks it open, so a route test would pass without its gate):
 *
 * - POST /api/assets: a health data holder or the operator.
 * - PUT /api/assets/[id]/dataset, which offers the asset: the same (ADR-141).
 * - POST /api/participants: the operator, as the onboarding page it serves.
 * - DELETE /api/credentials/[id], a revocation: the operator.
 * - GET /api/credentials: the dataspace's participants, not a patient.
 * - POST /api/credentials/request: the same, for a context of its own.
 *
 * Each refusal is the guard's 403, `{ error: "Forbidden" }` without the
 * `reason` a refused context carries, and asks no backend. Each caller names
 * a context of its own organisation, so the role is all that refuses it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { getServerSession } from "next-auth/next";
import { NextRequest } from "next/server";

// The real requireAuth(), against the mocked session.
vi.unmock("@/lib/auth-guard");

const mockManagement = vi.fn();
const mockIdentity = vi.fn();
const mockIssuer = vi.fn();
vi.mock("@/lib/edc", async (orig) => ({
  ...(await orig<typeof import("@/lib/edc")>()),
  edcClient: {
    management: (...a: unknown[]) => mockManagement(...a),
    identity: (...a: unknown[]) => mockIdentity(...a),
    issuer: (...a: unknown[]) => mockIssuer(...a),
  },
}));

const mockRunQuery = vi.fn();
vi.mock("@/lib/neo4j", () => ({
  runQuery: (...a: unknown[]) => mockRunQuery(...a),
}));

const IDENTITIES: Record<string, string> = {
  "ctx-alpha": "did:web:identityhub%3A7083:alpha-klinik",
  "ctx-pharmaco": "did:web:identityhub%3A7083:pharmaco",
  "ctx-medreg": "did:web:identityhub%3A7083:medreg",
};
vi.mock("@/lib/edc/context-lookup", () => ({
  identityOfContext: vi.fn(async (id: string) => IDENTITIES[id] ?? null),
  contextIdForDid: vi.fn(),
  forgetContexts: vi.fn(),
}));

import { POST as createAsset } from "@/app/api/assets/route";
import { PUT as linkAssetDataset } from "@/app/api/assets/[id]/dataset/route";
import { POST as registerParticipant } from "@/app/api/participants/route";
import { DELETE as revokeCredential } from "@/app/api/credentials/[id]/route";
import { GET as credentialRegister } from "@/app/api/credentials/route";
import { POST as requestCredential } from "@/app/api/credentials/request/route";

const session = (email: string, roles: string[]) => ({
  user: { id: email, name: email, email },
  roles,
});
const PATIENT = session("patient1@demo.ehds", ["PATIENT"]);
const RESEARCHER = session("researcher@pharmaco.de", [
  "EDC_USER_PARTICIPANT",
  "DATA_USER",
]);
const CLINIC = session("clinic@health-dataspace.local", [
  "EDC_USER_PARTICIPANT",
  "DATA_HOLDER",
]);
const REGULATOR = session("regulator@health-dataspace.local", [
  "HDAB_AUTHORITY",
]);
const ADMIN = session("admin@health-dataspace.local", ["EDC_ADMIN"]);

function signIn(s: object) {
  vi.mocked(getServerSession).mockResolvedValue(s as never);
}

const post = (p: string, body: object) =>
  new NextRequest(`http://localhost${p}`, {
    method: "POST",
    body: JSON.stringify(body),
  });

const callers = {
  "POST /api/assets": (ctx: string) =>
    createAsset(
      post("/api/assets", {
        participantId: ctx,
        assetId: "asset-1",
        name: "Asset",
      }),
    ),
  "PUT /api/assets/[id]/dataset": (ctx: string, extra: object = {}) =>
    linkAssetDataset(
      new NextRequest("http://localhost/api/assets/asset-1/dataset", {
        method: "PUT",
        body: JSON.stringify({
          participantId: ctx,
          datasetId: "dataset:cardiology",
          ...extra,
        }),
      }),
      { params: Promise.resolve({ id: "asset-1" }) },
    ),
  "POST /api/participants": () =>
    registerParticipant(post("/api/participants", {})),
  "DELETE /api/credentials/[id]": () =>
    revokeCredential(
      new NextRequest("http://localhost/api/credentials/vc-1", {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: "vc-1" }) },
    ),
  "GET /api/credentials": () => credentialRegister(),
  "POST /api/credentials/request": (ctx: string) =>
    requestCredential(
      post("/api/credentials/request", {
        participantContextId: ctx,
        credentialType: "MembershipCredential",
      }),
    ),
};
type Caller = keyof typeof callers;

/** Each route with the sessions it refuses, and the context they name. */
const REFUSALS: [Caller, string, object, string][] = [
  ["POST /api/assets", "a patient", PATIENT, "ctx-alpha"],
  ["POST /api/assets", "a data user", RESEARCHER, "ctx-pharmaco"],
  ["POST /api/assets", "an access body", REGULATOR, "ctx-medreg"],
  ["PUT /api/assets/[id]/dataset", "a patient", PATIENT, "ctx-alpha"],
  ["PUT /api/assets/[id]/dataset", "a data user", RESEARCHER, "ctx-pharmaco"],
  ["PUT /api/assets/[id]/dataset", "an access body", REGULATOR, "ctx-medreg"],
  ["POST /api/participants", "a data user", RESEARCHER, ""],
  ["POST /api/participants", "a data holder", CLINIC, ""],
  ["POST /api/participants", "an access body", REGULATOR, ""],
  ["DELETE /api/credentials/[id]", "a data user", RESEARCHER, ""],
  ["DELETE /api/credentials/[id]", "a data holder", CLINIC, ""],
  ["DELETE /api/credentials/[id]", "an access body", REGULATOR, ""],
  ["GET /api/credentials", "a patient", PATIENT, ""],
  ["POST /api/credentials/request", "a patient", PATIENT, "ctx-alpha"],
];

beforeEach(() => {
  mockManagement.mockReset();
  mockIdentity.mockReset();
  mockIssuer.mockReset();
  mockRunQuery.mockReset().mockResolvedValue([]);
});

describe("routes narrowed to the roles that use them (ADR-137)", () => {
  it.each(REFUSALS)(
    "%s refuses %s by role and asks no backend",
    async (name, _who, s, ctx) => {
      signIn(s);
      const res = await callers[name](ctx);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "Forbidden" });
      expect(mockManagement).not.toHaveBeenCalled();
      expect(mockIdentity).not.toHaveBeenCalled();
      expect(mockIssuer).not.toHaveBeenCalled();
      expect(mockRunQuery).not.toHaveBeenCalled();
    },
  );

  it("lets a data holder register an asset in its own organisation's context", async () => {
    signIn(CLINIC);
    mockManagement.mockResolvedValue({ "@id": "asset-1" });
    const res = await callers["POST /api/assets"]("ctx-alpha");
    expect(res.status).toBe(201);
    expect(mockManagement).toHaveBeenCalledWith(
      "/v5/participants/ctx-alpha/assets",
      "POST",
      expect.anything(),
    );
  });

  it("lets a data holder link in its own context, to the route's own check", async () => {
    signIn(CLINIC);
    const res = await callers["PUT /api/assets/[id]/dataset"]("ctx-alpha", {
      policyId: "mvhd-bonus-programme",
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("policyId must be one of");
    expect(mockManagement).not.toHaveBeenCalled();
  });

  it("lets the operator past the registration gate to the form's own check", async () => {
    signIn(ADMIN);
    const res = await callers["POST /api/participants"]();
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("displayName");
  });

  it("lets the operator revoke, here a credential the register does not hold", async () => {
    signIn(ADMIN);
    const res = await callers["DELETE /api/credentials/[id]"]();
    expect(res.status).toBe(404);
    expect(mockRunQuery).toHaveBeenCalledTimes(1);
  });

  it("shows the register to a data user", async () => {
    signIn(RESEARCHER);
    const res = await callers["GET /api/credentials"]();
    expect(res.status).toBe(200);
  });
});
