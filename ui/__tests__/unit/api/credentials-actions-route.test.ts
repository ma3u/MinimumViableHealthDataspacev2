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
 * /api/credentials/actions and /close: what the operator may do about an
 * expiring credential, recorded on the admin audit chain first (#1344).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const adminAudit = vi.hoisted(() => ({
  recordAdminEvent: vi.fn(async () => undefined),
  recordAdminEventAfter: vi.fn(async () => undefined),
}));
vi.mock("@/lib/admin-audit", async (orig) => ({
  ...(await orig<typeof import("@/lib/admin-audit")>()),
  ...adminAudit,
}));
const edc = vi.hoisted(() => ({ issuer: vi.fn(), identity: vi.fn() }));
vi.mock("@/lib/edc", () => ({ edcClient: edc }));
vi.mock("@/lib/neo4j", () => ({ runQuery: vi.fn() }));

import { NextRequest, NextResponse } from "next/server";
import { runQuery } from "@/lib/neo4j";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { AuditUnavailableError } from "@/lib/dsp-audit";
import { GET, POST } from "@/app/api/credentials/actions/route";
import { POST as CLOSE } from "@/app/api/credentials/actions/close/route";

const mockRunQuery = vi.mocked(runQuery);
const mockRequireAuth = vi.mocked(requireAuth);
vi.mocked(isAuthError).mockImplementation((r) => r instanceof NextResponse);

const session = (roles: string[], email: string) => ({
  session: { user: { id: email, email }, roles, accessToken: "" },
});
const ADMIN = session(["EDC_ADMIN"], "edcadmin");
const HDAB = session(["HDAB_AUTHORITY"], "regulator");

const post = (url: string, body: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
const act = (body: unknown) => POST(post("/api/credentials/actions", body));

/** The credential lookup, then whatever else the route asks. */
function credential(
  type: string,
  subjectDid = "did:web:identityhub%3A7083:lmc",
) {
  mockRunQuery.mockImplementation(async (query: string) => {
    if (query.includes("RETURN vc.credentialType")) {
      return [{ credentialType: type, subjectDid }] as never;
    }
    if (query.includes("HDABApproval")) {
      return [{ permitId: "hdab-medreg-pharmaco-2026-001" }] as never;
    }
    return [] as never;
  });
}

const stored = () =>
  mockRunQuery.mock.calls.find((c) =>
    String(c[0]).includes("CredentialAction"),
  )?.[1] as { r: Record<string, unknown> } | undefined;

beforeEach(() => {
  mockRunQuery.mockReset();
  edc.issuer.mockReset();
  edc.identity.mockReset();
  adminAudit.recordAdminEvent.mockReset();
  adminAudit.recordAdminEvent.mockResolvedValue(undefined);
  adminAudit.recordAdminEventAfter.mockClear();
  mockRequireAuth.mockResolvedValue(ADMIN as never);
});

describe("POST /api/credentials/actions", () => {
  it("is the operator's, and names the role it needs", async () => {
    mockRequireAuth.mockResolvedValueOnce(
      NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    );
    expect((await act({})).status).toBe(403);
    expect(mockRequireAuth).toHaveBeenCalledWith(["EDC_ADMIN"]);
  });

  it("refuses an unknown credential, an action that does not fit, and no reason", async () => {
    mockRunQuery.mockResolvedValue([] as never);
    expect(
      (await act({ credentialId: "vc:x", action: "snooze", reason: "fine." }))
        .status,
    ).toBe(404);

    credential("DataQualityLabelCredential");
    const wrong = await act({
      credentialId: "vc:q",
      action: "renew",
      reason: "renew it please",
    });
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).error).toContain("does not apply");
    expect(
      (await act({ credentialId: "vc:q", action: "reassess", reason: "no" }))
        .status,
    ).toBe(400);
    expect(adminAudit.recordAdminEvent).not.toHaveBeenCalled();
  });

  it("passes a quality label's reassessment on to the access body, audited first", async () => {
    credential("DataQualityLabelCredential");
    const res = await act({
      credentialId: "vc:data-quality-label:clinic-lmc",
      action: "reassess",
      reason: "The label ran out in September",
    });
    expect(res.status).toBe(201);
    expect(adminAudit.recordAdminEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "credential-reassess",
        target: "vc:data-quality-label:clinic-lmc",
        actorId: "edcadmin",
        actorRole: "EDC_ADMIN",
        reason: "The label ran out in September",
      }),
    );
    expect(stored()?.r).toMatchObject({
      action: "reassess",
      status: "open",
      assigneeRole: "HDAB_AUTHORITY",
    });
  });

  it("flags a purpose credential with the holder's approved permits", async () => {
    credential("DataProcessingPurposeCredential");
    const res = await act({
      credentialId: "vc:data-processing-purpose:cro-pharmaco",
      action: "flag-permit",
      reason: "The purpose credential expired in June",
    });
    expect(res.status).toBe(201);
    expect(stored()?.r).toMatchObject({
      permitIds: ["hdab-medreg-pharmaco-2026-001"],
      status: "open",
    });
  });

  it("takes nothing when the audit trail cannot record it", async () => {
    credential("DataQualityLabelCredential");
    adminAudit.recordAdminEvent.mockRejectedValue(
      new AuditUnavailableError("down"),
    );
    const res = await act({
      credentialId: "vc:q",
      action: "reassess",
      reason: "The label ran out in September",
    });
    expect(res.status).toBe(503);
    expect(stored()).toBeUndefined();
  });

  it("snoozes until a date, at most 90 days out", async () => {
    credential("DataQualityLabelCredential");
    const soon = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const far = new Date(Date.now() + 120 * 86_400_000).toISOString();
    expect(
      (
        await act({
          credentialId: "vc:q",
          action: "snooze",
          reason: "Waiting for the holder",
          until: far,
        })
      ).status,
    ).toBe(400);
    const res = await act({
      credentialId: "vc:q",
      action: "snooze",
      reason: "Waiting for the holder",
      until: soon,
    });
    expect(res.status).toBe(201);
    expect(stored()?.r).toMatchObject({ status: "done", until: soon });
  });

  it("renews a membership through the holder's IdentityHub (DCP)", async () => {
    credential("MembershipCredential", "did:web:identityhub%3A7083:lmc");
    edc.issuer.mockResolvedValue([
      { id: "def-membership", credentialType: "MembershipCredential" },
    ]);
    edc.identity.mockResolvedValue("holder-pid");
    const res = await act({
      credentialId: "vc:membership:lmc",
      action: "renew",
      reason: "Runs out next week",
    });
    expect(res.status).toBe(201);
    expect(edc.identity).toHaveBeenCalledWith(
      "/v1/participants/lmc/credentials/request",
      "POST",
      expect.objectContaining({
        credentials: [
          expect.objectContaining({
            id: "def-membership",
            type: "MembershipCredential",
          }),
        ],
      }),
    );
    expect(stored()?.r).toMatchObject({ status: "done" });
  });

  it("says so when the issuer cannot renew, and records the failure", async () => {
    credential("MembershipCredential");
    edc.issuer.mockResolvedValue([]);
    const res = await act({
      credentialId: "vc:membership:lmc",
      action: "renew",
      reason: "Runs out next week",
    });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain(
      "no MembershipCredential definition",
    );
    expect(adminAudit.recordAdminEventAfter).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "credential-renew",
        outcome: "failure",
      }),
    );
    expect(stored()?.r).toMatchObject({ status: "failed" });
  });

  it("asks nobody for a holder whose DID names no plain context", async () => {
    // The subject DID's last segment goes into an IdentityHub path the hub's
    // service token opens, so it is checked like a caller's id.
    credential(
      "MembershipCredential",
      "did:web:identityhub%3A7083:..%2Fparticipants%23",
    );
    const res = await act({
      credentialId: "vc:membership:lmc",
      action: "renew",
      reason: "Runs out next week",
    });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain("no plain participant context");
    expect(edc.issuer).not.toHaveBeenCalled();
    expect(edc.identity).not.toHaveBeenCalled();
    expect(stored()?.r).toMatchObject({ status: "failed" });
  });

  it("records a malformed subject DID as a failed renewal, not a 500", async () => {
    credential("MembershipCredential", "did:web:identityhub%3A7083:lmc%E0%A4");
    const res = await act({
      credentialId: "vc:membership:lmc",
      action: "renew",
      reason: "Runs out next week",
    });
    expect(res.status).toBe(502);
    expect(edc.identity).not.toHaveBeenCalled();
    expect(stored()?.r).toMatchObject({ status: "failed" });
  });
});

describe("GET /api/credentials/actions", () => {
  it("is for the operator and the access body", async () => {
    mockRunQuery.mockResolvedValue([] as never);
    await GET();
    expect(mockRequireAuth).toHaveBeenCalledWith([
      "EDC_ADMIN",
      "HDAB_AUTHORITY",
    ]);
  });
});

describe("POST /api/credentials/actions/close", () => {
  const close = (body: unknown) =>
    CLOSE(post("/api/credentials/actions/close", body));

  beforeEach(() => {
    mockRequireAuth.mockResolvedValue(HDAB as never);
  });

  it("is the access body's alone, with a written resolution", async () => {
    await close({ actionId: "a1", resolution: "x" });
    expect(mockRequireAuth).toHaveBeenCalledWith(["HDAB_AUTHORITY"]);
    expect((await close({ actionId: "a1", resolution: "x" })).status).toBe(400);
  });

  it("closes an open request, audited first", async () => {
    mockRunQuery.mockResolvedValue([{ credentialId: "vc:q" }] as never);
    const res = await close({
      actionId: "a1",
      resolution: "Reassessed: label renewed for a year",
    });
    expect(res.status).toBe(200);
    expect(adminAudit.recordAdminEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "credential-request-close",
        target: "vc:q",
        detail: "a1",
        actorRole: "HDAB_AUTHORITY",
      }),
    );
  });

  it("refuses one that is not open for the access body", async () => {
    mockRunQuery.mockResolvedValue([] as never);
    expect(
      (await close({ actionId: "a1", resolution: "Done already" })).status,
    ).toBe(409);
    expect(adminAudit.recordAdminEvent).not.toHaveBeenCalled();
  });
});
