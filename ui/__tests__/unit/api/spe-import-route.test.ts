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
 * POST /api/transfers/[id]/import and GET /api/spe-imports/[id]/graph: a
 * transfer ends in an SPE workspace, SPE-1 unless the user picks another,
 * pseudonymised for roles without identity, and the graph viewer can draw it
 * (#876, #475).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mockManagement = vi.fn();
vi.mock("@/lib/edc", () => ({
  edcClient: { management: (...a: unknown[]) => mockManagement(...a) },
}));

// The context belongs to the session's organisation (lib/edc/own-context.ts):
// asRoles() signs in with a login of the organisation the role acts for.
const contextIdentity = vi.fn();
vi.mock("@/lib/edc/context-lookup", () => ({
  identityOfContext: (...a: unknown[]) => contextIdentity(...a),
  contextIdForDid: vi.fn(),
  forgetContexts: vi.fn(),
}));

/** A login of the organisation a role acts for, and its context's identity. */
function loginFor(roles: string[]): { email: string; identity: string } {
  return roles.includes("DATA_USER")
    ? {
        email: "researcher@pharmaco.de",
        identity: "did:web:identityhub%3A7083:pharmaco",
      }
    : {
        email: "clinic@health-dataspace.local",
        identity: "did:web:identityhub%3A7083:alpha-klinik",
      };
}

// The permit register the import asks again before a workspace starts
// (lib/transfer-permit.ts, ADR-137). By default the hub has no record of the
// transfer and the consumer holds one approved permit.
const permitGraph = vi.fn();
vi.mock("@/lib/neo4j", () => ({
  runQuery: (...a: unknown[]) => permitGraph(...a),
}));
const APPROVED = {
  permitId: "permit-app-1",
  status: "APPROVED",
  datasetId: "dataset:synthea-fhir-r4-mvd",
  datasetTitle: "Synthea Synthetic FHIR R4 Patient Cohort",
  validUntil: "2099-12-31T23:59:59Z",
  purpose: "SCIENTIFIC_RESEARCH",
  applicationId: "app-1",
};
function permits(
  recorded: { consumerDid: string; permitId: string } | null,
  rows: Array<Record<string, unknown>>,
) {
  permitGraph.mockImplementation(async (cypher: string) =>
    cypher.includes("DataTransfer")
      ? recorded
        ? [recorded]
        : []
      : // The dataset the transfer's asset releases (ADR-130).
        cypher.includes("HAS_DISTRIBUTION")
        ? [{ datasetId: APPROVED.datasetId }]
        : rows,
  );
}

// On Azure the workspaces start on demand (ADR-072); off it, nothing to gate.
const coldStartGate = vi.fn();
const powerAvailable = vi.fn();
const notUp = vi.fn();
vi.mock("@/lib/spe-power", async (orig) => ({
  ...(await orig<typeof import("@/lib/spe-power")>()),
  speColdStartGate: (...a: unknown[]) => coldStartGate(...a),
  spePowerAvailable: () => powerAvailable(),
  speNotUp: (...a: unknown[]) => notUp(...a),
}));

import { requireAuth } from "@/lib/auth-guard";
import { keptTaskList, keptTransferPage } from "@/lib/edc/kept-reads";
import { __resetCacheForTests } from "@/lib/server-cache";
import { POST } from "@/app/api/transfers/[id]/import/route";
import { GET } from "@/app/api/spe-imports/[id]/graph/route";
import { GET as LIST } from "@/app/api/spe-imports/route";

const CTX = "3386f049-185a-4b5c-a24a-e5719df88412";
const TP = "824277d3-90cf-4b96-8ad1-ea489ba34775";

const BUNDLE = {
  resourceType: "Bundle",
  type: "searchset",
  entry: [
    {
      resource: {
        resourceType: "Patient",
        id: "P1",
        name: [{ family: "Musterfrau", given: ["Erika"] }],
        birthDate: "1965-04-12",
        gender: "female",
      },
    },
  ],
};

function post(body: Record<string, unknown>, id = TP) {
  return POST(
    new NextRequest(`http://localhost/api/transfers/${id}/import`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

function asRoles(roles: string[]) {
  const { email, identity } = loginFor(roles);
  contextIdentity.mockResolvedValue(identity);
  vi.mocked(requireAuth).mockResolvedValueOnce({
    session: {
      user: { id: "u1", name: "researcher", email },
      roles,
      accessToken: "t",
    },
  } as never);
}

const fetchMock = vi.fn();
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

beforeEach(() => {
  mockManagement.mockReset();
  fetchMock.mockReset();
  permitGraph.mockReset();
  permits(null, [APPROVED]);
  // The operator of the default session acts as PharmaCo's context.
  contextIdentity.mockResolvedValue("did:web:identityhub%3A7083:pharmaco");
  coldStartGate.mockReset();
  coldStartGate.mockResolvedValue(null);
  powerAvailable.mockReset();
  powerAvailable.mockReturnValue(false);
  notUp.mockReset();
  notUp.mockResolvedValue([]);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("POST /api/transfers/[id]/import", () => {
  it("pulls the data and has the proxy write it into SPE-1 by default", async () => {
    asRoles(["DATA_USER"]);
    mockManagement.mockResolvedValue({
      state: "STARTED",
      assetId: "fhir-patient-search",
      contractId: "agr-1",
      counterPartyId: "did:web:alpha",
    });
    fetchMock
      .mockResolvedValueOnce(json({ token: "tok" }))
      .mockResolvedValueOnce(json(BUNDLE))
      .mockResolvedValueOnce(
        json({
          datasetId: TP,
          speId: "SPE-1",
          records: 1,
          relationships: 0,
          byType: { Patient: 1 },
          importedAt: "2026-11-05T19:00:00.000Z",
        }),
      );

    const res = await post({ participantId: CTX });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[2][0]).toBe(
      "http://localhost:9090/spe/SPE-1/import",
    );
    const sent = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(sent).toMatchObject({
      datasetId: TP,
      agreementId: "agr-1",
      assetId: "fhir-patient-search",
      provider: "did:web:alpha",
      consumer: CTX,
      pseudonymised: true,
    });
    expect(JSON.stringify(sent.bundle)).not.toContain("Musterfrau");
    expect(sent).not.toHaveProperty("token");
    expect(body).toMatchObject({
      speId: "SPE-1",
      records: 1,
      pseudonymised: true,
      untilStopped: false,
      closed: true,
      graphUrl: `/overview?import=${TP}&spe=SPE-1`,
    });
    // The data is in the SPE: the access to the provider's data ends. EDC
    // lets a consumer terminate a transfer, not complete it.
    expect(mockManagement).toHaveBeenLastCalledWith(
      `/v5/participants/${CTX}/transferprocesses/${TP}/terminate`,
      "POST",
      expect.objectContaining({
        "@type": "TerminateTransfer",
        reason: "Closed after import into SPE-1",
      }),
    );
  });

  it("drops the participant's kept transfer lists, so the page and the task list see the closed transfer", async () => {
    // GET /api/transfers and GET /api/tasks keep the control plane's lists a
    // few seconds (lib/edc/kept-reads.ts, #1451); both read them again after
    // an import.
    __resetCacheForTests();
    const page = { limit: 50, offset: 0 };
    await keptTransferPage(CTX, page, async () => ["read before the import"]);
    await keptTaskList(CTX, "transfers", async () => ["read before"]);
    await keptTaskList(CTX, "negotiations", async () => ["negotiations"]);
    asRoles(["DATA_USER"]);
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock
      .mockResolvedValueOnce(json({ token: "tok" }))
      .mockResolvedValueOnce(json(BUNDLE))
      .mockResolvedValueOnce(json({ datasetId: TP, records: 1 }));

    expect((await post({ participantId: CTX })).status).toBe(200);
    expect(
      await keptTransferPage(CTX, page, async () => ["read after the import"]),
    ).toEqual(["read after the import"]);
    expect(
      await keptTaskList(CTX, "transfers", async () => ["read after"]),
    ).toEqual(["read after"]);
    // The import changes no negotiation: those stay kept.
    expect(
      await keptTaskList(CTX, "negotiations", async () => ["read again"]),
    ).toEqual(["negotiations"]);
  });

  it("keeps an import that could not close the transfer, and says so", async () => {
    asRoles(["DATA_USER"]);
    mockManagement.mockImplementation((path: string) =>
      path.endsWith("/terminate")
        ? Promise.reject(new Error("409 Conflict"))
        : Promise.resolve({ state: "STARTED", assetId: "a1" }),
    );
    fetchMock
      .mockResolvedValueOnce(json({ token: "tok" }))
      .mockResolvedValueOnce(json(BUNDLE))
      .mockResolvedValueOnce(json({ datasetId: TP, records: 1 }));

    const res = await post({ participantId: CTX });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ records: 1, closed: false });
  });

  it("leaves the transfer open when the SPE refused the import", async () => {
    asRoles(["DATA_USER"]);
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock
      .mockResolvedValueOnce(json({ token: "tok" }))
      .mockResolvedValueOnce(json(BUNDLE))
      .mockResolvedValueOnce(json({ error: "SPE-1 is stopped" }, 503));

    const res = await post({ participantId: CTX });

    expect(res.status).toBe(503);
    expect(
      mockManagement.mock.calls.some(([p]) => String(p).endsWith("/terminate")),
    ).toBe(false);
  });

  it("on Azure, starts a stopped workspace once the permit holds, and answers 503 before pulling", async () => {
    asRoles(["DATA_USER"]);
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    coldStartGate.mockResolvedValueOnce(
      NextResponse.json(
        {
          error: "SPE-2 is starting",
          spe: { id: "SPE-2", state: "starting", etaSeconds: 240 },
          started: true,
        },
        { status: 503 },
      ),
    );

    const res = await post({ participantId: CTX, speId: "SPE-2" });
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body.spe).toMatchObject({ state: "starting", etaSeconds: 240 });
    // Only the chosen workspace is asked about, and nothing is pulled.
    expect(coldStartGate).toHaveBeenCalledWith(
      ["DATA_USER"],
      expect.any(Number),
      ["SPE-2"],
    );
    // The transfer is read and its permit checked; nothing is pulled.
    expect(mockManagement).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses an import whose permit was revoked, before a workspace starts or data is pulled (ADR-137)", async () => {
    asRoles(["DATA_USER"]);
    mockManagement.mockResolvedValue({
      state: "STARTED",
      assetId: "a1",
      contractId: "agr-1",
    });
    permits(
      { consumerDid: "did:web:pharmaco.de:research", permitId: "permit-app-1" },
      [
        { ...APPROVED, permitId: "permit-app-2" },
        {
          ...APPROVED,
          status: "REVOKED",
          revokedAt: "2026-12-20T09:00:00Z",
        },
      ],
    );

    const res = await post({ participantId: CTX, speId: "SPE-2" });
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body).toMatchObject({ permitId: "permit-app-1" });
    expect(body.reason).toContain("revoked on 2026-12-20");
    expect(coldStartGate).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    // The refusal changes nothing at the connector.
    expect(
      mockManagement.mock.calls.some(([p]) => String(p).endsWith("/terminate")),
    ).toBe(false);
  });

  it("on Azure, says the import lasts until the workspace stops", async () => {
    powerAvailable.mockReturnValue(true);
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock
      .mockResolvedValueOnce(json({ token: "tok" }))
      .mockResolvedValueOnce(json(BUNDLE))
      .mockResolvedValueOnce(json({ datasetId: TP, records: 1 }));

    const res = await post({ participantId: CTX });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ untilStopped: true });
  });

  it("imports into the SPE the user picked, identified for a data holder", async () => {
    asRoles(["DATA_HOLDER"]);
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock
      .mockResolvedValueOnce(json({ token: "tok" }))
      .mockResolvedValueOnce(json(BUNDLE))
      .mockResolvedValueOnce(json({ datasetId: TP, records: 1 }));

    const res = await post({ participantId: CTX, speId: "SPE-2" });

    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[2][0]).toBe(
      "http://localhost:9090/spe/SPE-2/import",
    );
    const sent = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(sent.pseudonymised).toBe(false);
    expect(JSON.stringify(sent.bundle)).toContain("Musterfrau");
  });

  it("takes the provider from the agreement when the transfer names none", async () => {
    asRoles(["DATA_USER"]);
    mockManagement
      .mockResolvedValueOnce({
        state: "STARTED",
        assetId: "a1",
        contractId: "agr-2",
      })
      .mockResolvedValueOnce({ providerId: "did:web:alpha-from-agreement" });
    fetchMock
      .mockResolvedValueOnce(json({ token: "tok" }))
      .mockResolvedValueOnce(json(BUNDLE))
      .mockResolvedValueOnce(json({ datasetId: TP, records: 1 }));

    const res = await post({ participantId: CTX });

    expect(res.status).toBe(200);
    expect(mockManagement.mock.calls[1][0]).toBe(
      `/v5/participants/${CTX}/contractagreements/agr-2`,
    );
    const sent = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(sent.provider).toBe("did:web:alpha-from-agreement");
  });

  it("refuses an SPE that does not exist, before reading anything", async () => {
    const res = await post({ participantId: CTX, speId: "SPE-9" });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Unknown SPE/);
    expect(mockManagement).not.toHaveBeenCalled();
  });

  it("says the SPE did not answer, without the proxy's address (ADR-137)", async () => {
    asRoles(["DATA_USER"]);
    mockManagement.mockResolvedValue({
      state: "STARTED",
      assetId: "fhir-patient-search",
      contractId: "agr-1",
      counterPartyId: "did:web:alpha",
    });
    fetchMock
      .mockResolvedValueOnce(json({ token: "tok" }))
      .mockResolvedValueOnce(json(BUNDLE))
      .mockRejectedValueOnce(
        new TypeError("fetch failed: connect ECONNREFUSED 10.0.4.7:9090"),
      );

    const res = await post({ participantId: CTX });
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(body).toMatchObject({
      error: "SPE-1 did not answer",
      step: "import",
      detail: "the request did not reach it",
    });
    expect(JSON.stringify(body)).not.toContain("10.0.4.7");
  });

  it("answers 409 for a transfer that is not STARTED", async () => {
    mockManagement.mockResolvedValue({ state: "COMPLETED" });

    const res = await post({ participantId: CTX });

    expect(res.status).toBe(409);
    expect((await res.json()).state).toBe("COMPLETED");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("passes overwrite on, and the import an SPE holds already as 409", async () => {
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    const existing = {
      datasetId: TP,
      speId: "SPE-1",
      records: 100,
      importedAt: "2026-11-05T20:12:36.622Z",
    };
    fetchMock
      .mockResolvedValueOnce(json({ token: "tok" }))
      .mockResolvedValueOnce(json(BUNDLE))
      .mockResolvedValueOnce(json({ error: "SPE-1 holds it", existing }, 409));

    const res = await post({ participantId: CTX });
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.existing).toEqual(existing);
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).overwrite).toBe(false);

    fetchMock
      .mockResolvedValueOnce(json({ token: "tok" }))
      .mockResolvedValueOnce(json(BUNDLE))
      .mockResolvedValueOnce(json({ datasetId: TP, records: 1 }));
    const again = await post({ participantId: CTX, overwrite: true });

    expect(again.status).toBe(200);
    expect(JSON.parse(fetchMock.mock.calls[5][1].body).overwrite).toBe(true);
  });

  it("passes on a stopped SPE as 503 with the proxy's reason", async () => {
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock
      .mockResolvedValueOnce(json({ token: "tok" }))
      .mockResolvedValueOnce(json(BUNDLE))
      .mockResolvedValueOnce(
        json({ error: "SPE-2 is not connected to the hub" }, 503),
      );

    const res = await post({ participantId: CTX, speId: "SPE-2" });
    const body = await res.json();

    expect(res.status).toBe(503);
    // A 503 without Retry-After reads as a server error (bruno collection.bru).
    expect(res.headers.get("Retry-After")).toBe("60");
    expect(body).toMatchObject({ step: "import" });
    expect(body.error).toMatch(/not connected/);
  });

  it("says which step failed when the data cannot be pulled", async () => {
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));

    const res = await post({ participantId: CTX });

    expect(res.status).toBe(502);
    expect((await res.json()).step).toBe("token");
  });
});

describe("GET /api/spe-imports/[id]/graph", () => {
  const get = (spe = "SPE-1") =>
    GET(
      new NextRequest(
        `http://localhost/api/spe-imports/${TP}/graph?spe=${spe}`,
      ),
      { params: Promise.resolve({ id: TP }) },
    );

  it("gives the proxy's nodes a layer and a colour for the viewer", async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        dataset: { datasetId: TP },
        nodes: [
          { id: `import:${TP}`, label: "ImportedDataset", name: "Transfer" },
          { id: "spe:SPE-1", label: "SpeWorkspace", name: "SPE-1" },
        ],
        links: [
          { source: `import:${TP}`, target: "spe:SPE-1", type: "LOADED_INTO" },
        ],
        truncated: false,
      }),
    );

    const res = await get();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `http://localhost:9090/spe/SPE-1/import/${TP}/graph`,
    );
    expect(body.nodes[0]).toMatchObject({ label: "ImportedDataset", layer: 2 });
    expect(body.nodes[0].color).toMatch(/^#/);
    expect(body.links).toHaveLength(1);
  });

  it("answers 503 with Retry-After while ARM reports the workspace starting, and asks no proxy", async () => {
    notUp.mockResolvedValueOnce([
      { id: "SPE-1", state: "starting", etaSeconds: 120 },
    ]);

    const res = await get();
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("120");
    expect(notUp).toHaveBeenCalledWith(["SPE-1"]);
    expect(body.spe).toEqual({
      id: "SPE-1",
      state: "starting",
      etaSeconds: 120,
    });
    expect(body.started).toBe(false);
    expect(body.error).toBe(
      "SPE-1 is starting. An import lasts only while its workspace runs; import the transfer again once SPE-1 runs.",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("passes on the proxy's 503 for a workspace that does not answer, with its Retry-After", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: "SPE-1 does not answer; it may be starting" }),
        {
          status: 503,
          headers: { "content-type": "application/json", "retry-after": "45" },
        },
      ),
    );

    const res = await get();

    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("45");
    expect((await res.json()).error).toBe(
      "SPE-1 does not answer; it may be starting",
    );
  });

  it("answers 404 for a dataset the SPE does not hold", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "Not found" }, 404));

    const res = await get();

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Not found");
  });

  it("refuses an unknown SPE", async () => {
    const res = await get("SPE-7");

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBeDefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("GET /api/spe-imports", () => {
  it("asks the proxy which SPE holds which transfer", async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        imports: [
          {
            datasetId: TP,
            speId: "SPE-2",
            records: 7,
            importedAt: "2026-11-05",
          },
        ],
        unreachable: ["SPE-1"],
      }),
    );

    const res = await LIST(
      new NextRequest(`http://localhost/api/spe-imports?ids=${TP},bad id`),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `http://localhost:9090/spe/imports?datasetIds=${TP}`,
    );
    expect(body.imports[0]).toMatchObject({ speId: "SPE-2", records: 7 });
    expect(body.unreachable).toEqual(["SPE-1"]);
    expect(body.notUp).toEqual([]);
  });

  it("does not have the proxy wait for a workspace ARM reports stopped", async () => {
    const stopped = { id: "SPE-2", state: "stopped", etaSeconds: 240 };
    notUp.mockResolvedValueOnce([stopped]);
    fetchMock.mockResolvedValueOnce(json({ imports: [], unreachable: [] }));

    const res = await LIST(
      new NextRequest(`http://localhost/api/spe-imports?ids=${TP}`),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `http://localhost:9090/spe/imports?datasetIds=${TP}&skip=SPE-2`,
    );
    expect(body).toEqual({
      imports: [],
      staged: [],
      unreachable: ["SPE-2"],
      notUp: [stopped],
    });
  });

  it("answers that no workspace holds the transfer, without the proxy, while none is up", async () => {
    // 2026-11-06 on Azure: SPE-1 starting, the proxy waited for it and this
    // route gave up after 5 s with a 502. A workspace that is not up holds
    // no import: the store is in memory and went when it stopped.
    notUp.mockResolvedValueOnce([
      { id: "SPE-1", state: "starting", etaSeconds: 120 },
      { id: "SPE-2", state: "stopped", etaSeconds: 240 },
    ]);

    const res = await LIST(
      new NextRequest(`http://localhost/api/spe-imports?ids=${TP}`),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.imports).toEqual([]);
    expect(body.unreachable).toEqual(["SPE-1", "SPE-2"]);
    expect(body.notUp.map((e: { state: string }) => e.state)).toEqual([
      "starting",
      "stopped",
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("needs at least one transfer id", async () => {
    const res = await LIST(new NextRequest("http://localhost/api/spe-imports"));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/ids is required/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
