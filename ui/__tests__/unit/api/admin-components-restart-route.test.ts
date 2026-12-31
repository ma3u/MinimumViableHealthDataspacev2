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
 * Unit tests for POST /api/admin/components/[name]/restart.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Run the real requireAuth() against the mocked session, so the 401/403
// cases below pin the gate (__tests__/setup.ts mocks the guard open).
vi.unmock("@/lib/auth-guard");
import { getServerSession } from "next-auth/next";

const mockListContainerApps = vi.fn();
const mockSetMin = vi.fn();
const mockRestart = vi.fn();
const mockIsAzure = vi.fn();
const mockSubId = vi.fn();
const mockRg = vi.fn();

vi.mock("@/lib/azure-arm", () => ({
  azureSubscriptionId: () => mockSubId(),
  azureResourceGroup: () => mockRg(),
  isAzureDeployment: () => mockIsAzure(),
  listContainerApps: (...a: unknown[]) => mockListContainerApps(...a),
  restartContainerApp: (...a: unknown[]) => mockRestart(...a),
  setContainerAppMinReplicas: (...a: unknown[]) => mockSetMin(...a),
}));

import { POST } from "@/app/api/admin/components/[name]/restart/route";

beforeEach(() => {
  vi.clearAllMocks();
  mockSubId.mockReturnValue("sub-123");
  mockRg.mockReturnValue("rg-mvhd-dev");
  mockIsAzure.mockReturnValue(true);
  mockListContainerApps.mockResolvedValue([
    {
      name: "mvhd-controlplane",
      properties: { template: { scale: { minReplicas: 0 } } },
    },
  ]);
  mockSetMin.mockResolvedValue(undefined);
  mockRestart.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function makeReq() {
  return {} as unknown as import("next/server").NextRequest;
}

async function callPost(name: string) {
  const res = await POST(makeReq(), {
    params: Promise.resolve({ name }),
  });
  return { status: res.status, body: await res.json() };
}

describe("POST /api/admin/components/[name]/restart", () => {
  it("returns 401 when not signed in", async () => {
    vi.mocked(getServerSession).mockResolvedValueOnce(null);
    const { status, body } = await callPost("mvhd-controlplane");
    expect(status).toBe(401);
    expect(body).toEqual({ error: "Unauthorized" });
  });

  it("returns 403 when role is missing", async () => {
    vi.mocked(getServerSession).mockResolvedValueOnce({
      user: { name: "x" },
      roles: ["DATA_USER"],
    } as never);
    const { status } = await callPost("mvhd-controlplane");
    expect(status).toBe(403);
  });

  it("returns 400 for an unknown component name", async () => {
    const { status, body } = await callPost("mvhd-not-real");
    expect(status).toBe(400);
    expect(body.error).toMatch(/Unknown component/i);
  });

  // The nine EDC 0.18 apps are deleted (#927): none is restartable.
  it.each([
    "mvhd-dp-fhir",
    "mvhd-dp-omop",
    "mvhd-tenant-mgr",
    "mvhd-provision-mgr",
    "mvhd-cfm-kcagent",
    "mvhd-cfm-edcvagent",
    "mvhd-cfm-regagent",
    "mvhd-cfm-obagent",
    "mvhd-cfm-cp-shim",
  ])("refuses the retired %s", async (name) => {
    const { status, body } = await callPost(name);
    expect(status).toBe(400);
    expect(body.error).toMatch(/Unknown component/i);
    expect(mockRestart).not.toHaveBeenCalled();
  });

  it("restarts siglet, the data plane", async () => {
    mockListContainerApps.mockResolvedValue([
      {
        name: "mvhd-siglet",
        properties: { template: { scale: { minReplicas: 1 } } },
      },
    ]);
    const { status, body } = await callPost("mvhd-siglet");
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(mockRestart).toHaveBeenCalledWith(
      "sub-123",
      "rg-mvhd-dev",
      "mvhd-siglet",
    );
  });

  it("returns 400 when not on Azure", async () => {
    mockIsAzure.mockReturnValue(false);
    const { status, body } = await callPost("mvhd-controlplane");
    expect(status).toBe(400);
    expect(body.error).toMatch(/only available on Azure/i);
  });

  it("returns 500 when subscription/resource-group are unset", async () => {
    mockSubId.mockReturnValue(null);
    const { status } = await callPost("mvhd-controlplane");
    expect(status).toBe(500);
  });

  it("scales up min-replicas before restarting when currently 0", async () => {
    const { status, body } = await callPost("mvhd-controlplane");
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.scaledUp).toBe(true);
    expect(mockSetMin).toHaveBeenCalledWith(
      "sub-123",
      "rg-mvhd-dev",
      "mvhd-controlplane",
      1,
    );
    expect(mockRestart).toHaveBeenCalledWith(
      "sub-123",
      "rg-mvhd-dev",
      "mvhd-controlplane",
    );
  });

  it("does not scale up when min-replicas is already > 0", async () => {
    mockListContainerApps.mockResolvedValue([
      {
        name: "mvhd-controlplane",
        properties: { template: { scale: { minReplicas: 1 } } },
      },
    ]);
    const { status, body } = await callPost("mvhd-controlplane");
    expect(status).toBe(200);
    expect(body.scaledUp).toBe(false);
    expect(mockSetMin).not.toHaveBeenCalled();
    expect(mockRestart).toHaveBeenCalled();
  });

  it("returns 502 when the ARM call throws", async () => {
    mockRestart.mockRejectedValue(
      Object.assign(new Error("ARM 403 AuthorizationFailed"), { status: 403 }),
    );
    const { status, body } = await callPost("mvhd-controlplane");
    expect(status).toBe(502);
    expect(body.error).toBe("Restart failed");
    // Azure's status, not its words, which stay in the log (ADR-137).
    expect(body.detail).toBe("Azure answered 403");
    expect(JSON.stringify(body)).not.toContain("AuthorizationFailed");
  });
});
