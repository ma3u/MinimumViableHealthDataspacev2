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
 * GET /api/admin/spe (#774, ADR-068): the confidential SPEs for the operator
 * and the access body.
 *
 * Passes the proxy's /spe/status through; when the proxy has none yet (404)
 * or cannot be reached, it answers from what the UI knows, asks the proxy
 * nothing else, and never claims an attestation it was not told about. The
 * real requireAuth() runs here, against the mocked getServerSession, so the
 * role gate is pinned.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getServerSession } from "next-auth/next";

vi.unmock("@/lib/auth-guard");

const mockRunQuery = vi.fn();
vi.mock("@/lib/neo4j", () => ({
  runQuery: (...args: unknown[]) => mockRunQuery(...args),
}));

import { GET } from "@/app/api/admin/spe/route";
import type { SpeStatusResponse } from "@/lib/spe";

const mockFetch = vi.fn();

const ADMIN = {
  user: { id: "admin-1", name: "Test Admin", email: "admin@test.example" },
  roles: ["EDC_ADMIN"],
};

const PROXY_STATUS: SpeStatusResponse = {
  environment: "azure",
  trustee: {
    url: "https://trustee.example",
    operator: "MedReg DE (access body)",
    verifier: "snp",
    reachable: true,
  },
  spes: [
    {
      id: "SPE-1",
      holder: "AlphaKlinik Berlin",
      runsOn: "ACI confidential container group mvhd-spe-1 (westeurope)",
      teeType: "AMD SEV-SNP",
      attestationScope: "workload",
      simulated: false,
      label: "Attested: confidential workload",
      attestedAt: "2026-10-30T07:00:00Z",
      keyReleasedAt: "2026-10-30T07:00:01Z",
      permitId: "hdab-medreg-pharmaco-2026-001",
      policyHash: "sha256:" + "a".repeat(64),
      policyCheckedByHardware: true,
      patients: 108,
      status: "ready",
    },
  ],
  residualTrust: [
    "AMD root of trust",
    "Microsoft utility VM image (measurement endorsed by Microsoft)",
  ],
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function proxyAnswers(routes: Record<string, () => Response | never>) {
  mockFetch.mockImplementation(async (url: string) => {
    for (const [path, answer] of Object.entries(routes)) {
      if (url.endsWith(path)) return answer();
    }
    throw new Error(`unexpected fetch ${url}`);
  });
}

describe("GET /api/admin/spe", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockRunQuery.mockReset();
    mockRunQuery.mockResolvedValue([]);
    vi.stubGlobal("fetch", mockFetch);
    vi.mocked(getServerSession).mockResolvedValue(ADMIN as never);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("passes the proxy's /spe/status through, with each SPE's power state (ADR-072)", async () => {
    proxyAnswers({ "/spe/status": () => json(PROXY_STATUS) });
    const res = await GET();
    expect(res.status).toBe(200);
    // Off Azure there is no ARM: the proxy's read decides, and nobody may
    // start or stop a workspace from the hub.
    expect(await res.json()).toEqual({
      ...PROXY_STATUS,
      spes: PROXY_STATUS.spes.map((s) => ({
        ...s,
        powerState: "running",
        armState: null,
        lastQueriedAt: null,
      })),
      power: {
        available: false,
        reason: "Starting and stopping needs the Azure deployment",
      },
      permits: [],
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("names the caller to the proxy", async () => {
    proxyAnswers({ "/spe/status": () => json(PROXY_STATUS) });
    await GET();
    const init = mockFetch.mock.calls[0][1] as {
      headers: Record<string, string>;
    };
    expect(init.headers["X-Participant"]).toMatch(/^did:web:/);
    expect(init.headers["X-Caller"]).toMatch(/^[0-9a-f]{32}$/);
  });

  it("falls back without asking the proxy anything else when it has no /spe/status (404)", async () => {
    proxyAnswers({ "/spe/status": () => json({ error: "Not found" }, 404) });
    const body = (await (await GET()).json()) as SpeStatusResponse;
    expect(body.fallback?.reason).toBe(
      "The query proxy has no /spe/status yet",
    );
    expect(body.environment).toBe("local");
    expect(body.trustee).toBeNull();
    expect(body.residualTrust).toEqual([]);
    expect(body.spes.map((s) => [s.id, s.holder, s.status])).toEqual([
      ["SPE-1", "AlphaKlinik Berlin", "unreachable"],
    ]);
    // No /federated/stats: it would write a TransferEvent per page visit.
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(String(mockFetch.mock.calls[0][0])).toMatch(/\/spe\/status$/);
  });

  it("lists SPE-2 in the fallback only when NEO4J_SPE2_CONFIGURED says so", async () => {
    proxyAnswers({ "/spe/status": () => json({}, 404) });
    for (const [value, ids] of [
      ["true", ["SPE-1", "SPE-2"]],
      ["1", ["SPE-1", "SPE-2"]],
      ["false", ["SPE-1"]],
      ["", ["SPE-1"]],
    ] as const) {
      vi.stubEnv("NEO4J_SPE2_CONFIGURED", value);
      const body = (await (await GET()).json()) as SpeStatusResponse;
      expect(
        body.spes.map((s) => s.id),
        `"${value}"`,
      ).toEqual(ids);
    }
    vi.stubEnv("NEO4J_SPE2_CONFIGURED", "true");
    const body = (await (await GET()).json()) as SpeStatusResponse;
    expect(body.spes[1].holder).toBe("Limburg Medical Centre");
  });

  it("never invents attested state in the fallback", async () => {
    vi.stubEnv("NEO4J_SPE2_CONFIGURED", "true");
    proxyAnswers({ "/spe/status": () => json({}, 404) });
    const body = (await (await GET()).json()) as SpeStatusResponse;
    expect(body.spes).toHaveLength(2);
    for (const spe of body.spes) {
      expect(spe.label).toBe("Simulated attestation");
      expect(spe.simulated).toBe(true);
      expect(spe.teeType).toBe("none");
      expect(spe.attestationScope).toBe("none");
      expect(spe.attestedAt).toBeNull();
      expect(spe.keyReleasedAt).toBeNull();
      expect(spe.permitId).toBeNull();
      expect(spe.policyHash).toBeNull();
      expect(spe.policyCheckedByHardware).toBe(false);
      expect(spe.patients).toBeNull();
      expect(spe.attestation).toBeNull();
    }
  });

  it("lists SPE-1 as unreachable when the proxy cannot be reached", async () => {
    mockFetch.mockRejectedValue(new TypeError("fetch failed"));
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as SpeStatusResponse;
    expect(body.fallback?.reason).toBe("The query proxy is unreachable");
    expect(body.spes).toHaveLength(1);
    expect(body.spes[0]).toMatchObject({
      id: "SPE-1",
      status: "unreachable",
      label: "Simulated attestation",
    });
  });

  it("says the proxy was slow, not unreachable, when it does not answer in time", async () => {
    mockFetch.mockRejectedValue(
      new DOMException(
        "The operation was aborted due to timeout",
        "TimeoutError",
      ),
    );
    const body = (await (await GET()).json()) as SpeStatusResponse;
    expect(body.fallback?.reason).toBe(
      "The query proxy did not answer within 15 s",
    );
  });

  it("waits longer for the proxy than the proxy waits for a booting workspace", async () => {
    // The proxy reads a workspace for up to 10 s and closes the session for
    // up to 2 s (SPE_READ_TIMEOUT_MS): a shorter wait here took the whole
    // status down while SPE-1 was starting (2026-11-30).
    const timeout = vi.spyOn(AbortSignal, "timeout");
    proxyAnswers({ "/spe/status": () => json(PROXY_STATUS) });
    await GET();
    expect(timeout).toHaveBeenCalledWith(15_000);
    timeout.mockRestore();
  });

  it("falls back when /spe/status answers in a shape it does not know", async () => {
    proxyAnswers({ "/spe/status": () => json({ hello: "world" }) });
    const body = (await (await GET()).json()) as SpeStatusResponse;
    expect(body.fallback?.reason).toMatch(/unknown shape/);
    expect(body.spes[0].status).toBe("unreachable");
  });

  it("says azure in the fallback on the Azure deployment", async () => {
    vi.stubEnv("DEPLOYMENT_TARGET", "azure");
    proxyAnswers({ "/spe/status": () => json({}, 503) });
    const body = (await (await GET()).json()) as SpeStatusResponse;
    expect(body.environment).toBe("azure");
    expect(body.fallback?.reason).toBe(
      "The query proxy's /spe/status answered 503",
    );
  });

  describe("the data permits from the hub (#833)", () => {
    const hash1 = `sha256:${"1".repeat(64)}`;
    const hash2 = `sha256:${"2".repeat(64)}`;

    it("adds each permit with its hash per workspace and its Trustee resources", async () => {
      mockRunQuery.mockResolvedValue([
        {
          permitId: "hdab-medreg-spe-2026-001",
          name: "Data permit for the SPE workspaces (PharmaCo Research AG)",
          status: "APPROVED",
          policyHash: hash2,
          policyHashBySpe: [`SPE-1=${hash1}`, `SPE-2=${hash2}`, "junk"],
          speWorkspaces: ["SPE-1", "SPE-2"],
          trusteeResources: [
            "default/spe-1/extract-key",
            "default/spe-2/extract-key",
          ],
          recordedAt: "2026-11-02T10:00:00Z",
        },
        { permitId: null },
      ]);
      proxyAnswers({ "/spe/status": () => json(PROXY_STATUS) });
      const body = (await (await GET()).json()) as SpeStatusResponse;
      expect(body.permits).toEqual([
        {
          permitId: "hdab-medreg-spe-2026-001",
          name: "Data permit for the SPE workspaces (PharmaCo Research AG)",
          status: "APPROVED",
          policyHash: hash2,
          policyHashBySpe: { "SPE-1": hash1, "SPE-2": hash2 },
          speWorkspaces: ["SPE-1", "SPE-2"],
          trusteeResources: [
            "default/spe-1/extract-key",
            "default/spe-2/extract-key",
          ],
          recordedAt: "2026-11-02T10:00:00Z",
        },
      ]);
      // Only permits the SPEs recorded something on, never a write.
      const [cypher] = mockRunQuery.mock.calls[0] as [string];
      expect(cypher).toContain("MATCH (a:HDABApproval)");
      expect(cypher).not.toMatch(/\b(MERGE|SET|CREATE|DELETE)\b/);
    });

    it("adds them in the fallback too", async () => {
      mockRunQuery.mockResolvedValue([
        { permitId: "p-1", policyHash: hash1, speWorkspaces: ["SPE-1"] },
      ]);
      proxyAnswers({ "/spe/status": () => json({}, 404) });
      const body = (await (await GET()).json()) as SpeStatusResponse;
      expect(body.fallback).toBeDefined();
      expect(body.permits?.[0]).toMatchObject({
        permitId: "p-1",
        policyHash: hash1,
        policyHashBySpe: {},
        trusteeResources: [],
      });
    });

    it("answers without permits when the hub fails", async () => {
      mockRunQuery.mockRejectedValue(new Error("ServiceUnavailable"));
      proxyAnswers({ "/spe/status": () => json(PROXY_STATUS) });
      const res = await GET();
      expect(res.status).toBe(200);
      const body = (await res.json()) as SpeStatusResponse;
      expect(body.permits).toEqual([]);
      expect(body.spes[0].id).toBe("SPE-1");
    });
  });

  describe("the role gate", () => {
    it("answers 401 with { error } without a session", async () => {
      vi.mocked(getServerSession).mockResolvedValue(null);
      const res = await GET();
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "Unauthorized" });
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("answers 403 to a data user", async () => {
      vi.mocked(getServerSession).mockResolvedValue({
        user: { id: "r", email: "researcher@health-dataspace.local" },
        roles: ["DATA_USER"],
      } as never);
      const res = await GET();
      expect(res.status).toBe(403);
      expect(await res.json()).toHaveProperty("error");
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("lets the access body in", async () => {
      vi.mocked(getServerSession).mockResolvedValue({
        user: { id: "h", email: "regulator@health-dataspace.local" },
        roles: ["HDAB_AUTHORITY"],
      } as never);
      proxyAnswers({ "/spe/status": () => json(PROXY_STATUS) });
      const res = await GET();
      expect(res.status).toBe(200);
      expect((await res.json()).spes[0].id).toBe("SPE-1");
    });
  });
});
