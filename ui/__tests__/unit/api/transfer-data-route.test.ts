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
 * GET /api/transfers/[id]/data: the data a STARTED pull transfer gives
 * access to, through the consumer's siglet and the provider's data plane
 * (#876). Patient resources are pseudonymised for roles without identity
 * (#475).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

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

// The permit register the data route asks again (lib/transfer-permit.ts,
// ADR-137). By default the hub has no record of the transfer and the
// consumer holds one approved permit.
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

import { requireAuth } from "@/lib/auth-guard";
import { recordDspEventAfter } from "@/lib/dsp-audit";
import { GET } from "@/app/api/transfers/[id]/data/route";
import { pseudonymiseFhir } from "@/lib/transfer-data";

const CTX = "3386f049-185a-4b5c-a24a-e5719df88412";
const TP = "824277d3-90cf-4b96-8ad1-ea489ba34775";

const BUNDLE = {
  resourceType: "Bundle",
  type: "searchset",
  entry: [
    {
      fullUrl: "http://fhir/Patient/P1",
      resource: {
        resourceType: "Patient",
        id: "P1",
        name: [{ family: "Musterfrau", given: ["Erika"] }],
        birthDate: "1965-04-12",
        gender: "female",
        address: [{ city: "Berlin" }],
      },
    },
    {
      resource: {
        resourceType: "Observation",
        id: "O1",
        subject: { reference: "Patient/P1" },
        code: { text: "HbA1c" },
      },
    },
  ],
};

function get(id = TP, participantId = CTX) {
  return GET(
    new NextRequest(
      `http://localhost/api/transfers/${id}/data?participantId=${participantId}`,
    ),
    { params: Promise.resolve({ id }) },
  );
}

function asRoles(roles: string[]) {
  const { email, identity } = loginFor(roles);
  contextIdentity.mockResolvedValue(identity);
  vi.mocked(requireAuth).mockResolvedValueOnce({
    session: { user: { id: "u1", email }, roles, accessToken: "t" },
  } as never);
}

const fetchMock = vi.fn();

beforeEach(() => {
  mockManagement.mockReset();
  fetchMock.mockReset();
  permitGraph.mockReset();
  permits(null, [APPROVED]);
  vi.mocked(recordDspEventAfter).mockClear();
  // The operator of the default session acts as PharmaCo's context.
  contextIdentity.mockResolvedValue("did:web:identityhub%3A7083:pharmaco");
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function siglet(token = "tok", endpoint?: string) {
  return new Response(JSON.stringify({ token, endpoint }), { status: 200 });
}
function dataPlane(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/fhir+json" },
  });
}

describe("GET /api/transfers/[id]/data", () => {
  it("asks siglet for the flow's token and the data plane for the data", async () => {
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock
      .mockResolvedValueOnce(siglet("tok-1"))
      .mockResolvedValueOnce(dataPlane(BUNDLE));

    const res = await get();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `http://siglet:8080/tokens/${CTX}/${TP}`,
    );
    expect(fetchMock.mock.calls[1][0]).toBe(
      "http://neo4j-proxy:9090/dataspace/data",
    );
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("tok-1");
    expect(body.assetId).toBe("a1");
    expect(body.data.entry).toHaveLength(2);
    expect(JSON.stringify(body)).not.toContain("tok-1");
  });

  it("calls the endpoint siglet names on EDC 1.0 (#881)", async () => {
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock
      .mockResolvedValueOnce(
        siglet("tok-3", "http://neo4j-proxy:9090/dataspace/data"),
      )
      .mockResolvedValueOnce(dataPlane(BUNDLE));

    const res = await get();

    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[1][0]).toBe(
      "http://neo4j-proxy:9090/dataspace/data",
    );
  });

  it("refuses an endpoint whose host is not in EDR_DATA_HOSTS, before calling it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock.mockResolvedValueOnce(
      siglet("tok-4", "http://169.254.169.254/latest/meta-data"),
    );

    const res = await get();
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(body.step).toBe("token");
    expect(body.detail).toBe(
      "siglet named a data endpoint the hub does not call",
    );
    // The host goes to the server's log, not to the caller (ADR-137).
    expect(JSON.stringify(body)).not.toContain("169.254.169.254");
    expect(log.mock.calls.flat().join(" ")).toMatch(
      /169\.254\.169\.254, which is not in EDR_DATA_HOSTS/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it("refuses the host of a JAD data plane, which left with EDC 0.18 (#927)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock.mockResolvedValueOnce(
      siglet("tok-5", "http://dataplane-fhir:11002/api/public"),
    );

    const res = await get();
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(JSON.stringify(body)).not.toContain("dataplane-fhir");
    expect(log.mock.calls.flat().join(" ")).toMatch(
      /dataplane-fhir, which is not in EDR_DATA_HOSTS/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it("names no internal host when siglet or the data plane does not answer", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock.mockRejectedValueOnce(
      new TypeError("fetch failed: connect ECONNREFUSED siglet:8080"),
    );
    const noSiglet = await (await get()).json();
    expect(noSiglet.detail).toBe("siglet did not answer");

    fetchMock
      .mockResolvedValueOnce(siglet("tok-6"))
      .mockRejectedValueOnce(new TypeError("fetch failed"));
    const noPlane = await (await get()).json();
    expect(noPlane.detail).toBe("the data plane did not answer");

    fetchMock
      .mockResolvedValueOnce(siglet("tok-7"))
      .mockResolvedValueOnce(new Response("", { status: 404 }));
    const notServed = await (await get()).json();
    for (const body of [noSiglet, noPlane, notServed]) {
      expect(JSON.stringify(body)).not.toMatch(/siglet:8080|neo4j-proxy/);
    }
    log.mockRestore();
  });

  it("stops the data once the permit the transfer started under is revoked (ADR-137)", async () => {
    asRoles(["EDC_USER_PARTICIPANT", "DATA_USER"]);
    mockManagement.mockResolvedValue({
      state: "STARTED",
      assetId: "a1",
      contractId: "agr-1",
    });
    // PharmaCo holds another approved permit; it does not stand in.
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

    const res = await get();
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body).toMatchObject({
      error: "No data permit covers this transfer any more",
      permitId: "permit-app-1",
      article: "Regulation (EU) 2025/327, Art. 61(1) and Art. 68",
    });
    expect(body.reason).toContain("revoked on 2026-12-20");
    // Neither siglet nor the data plane is asked.
    expect(fetchMock).not.toHaveBeenCalled();
    expect(recordDspEventAfter).toHaveBeenCalledWith(
      expect.objectContaining({
        process: "transfer-process",
        event: "refused",
        outcome: "refused",
        processId: TP,
        permitId: "permit-app-1",
        consumerId: "did:web:pharmaco.de:research",
      }),
    );
  });

  it("stops the data of a transfer whose consumer holds no permit at all", async () => {
    asRoles(["EDC_USER_PARTICIPANT", "DATA_USER"]);
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    permits(null, []);

    const res = await get();

    expect(res.status).toBe(403);
    expect((await res.json()).reason).toContain("holds no data permit");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 503 and gives no data while the permit register cannot be read", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    permitGraph.mockRejectedValue(new Error("ServiceUnavailable"));

    const res = await get();

    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("permit register");
    expect(fetchMock).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("tries the correlation id when siglet does not know the transfer id", async () => {
    mockManagement.mockResolvedValue({
      state: "STARTED",
      assetId: "a1",
      correlationId: "corr-1",
    });
    fetchMock
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(siglet())
      .mockResolvedValueOnce(dataPlane(BUNDLE));

    const res = await get();

    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[1][0]).toBe(
      `http://siglet:8080/tokens/${CTX}/corr-1`,
    );
  });

  it("retries the data plane with Bearer when the bare token is refused", async () => {
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock
      .mockResolvedValueOnce(siglet("tok-2"))
      .mockResolvedValueOnce(new Response("", { status: 401 }))
      .mockResolvedValueOnce(dataPlane(BUNDLE));

    const res = await get();

    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[2][1].headers.Authorization).toBe(
      "Bearer tok-2",
    );
  });

  it("says what a 404 and a 401 from the data plane mean", async () => {
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock
      .mockResolvedValueOnce(siglet())
      .mockResolvedValueOnce(new Response("", { status: 404 }));
    const notServed = await (await get()).json();
    expect(notServed.detail).toMatch(/serves no data for this asset \(404\)/);

    fetchMock
      .mockResolvedValueOnce(siglet())
      .mockResolvedValueOnce(new Response("", { status: 401 }))
      .mockResolvedValueOnce(new Response("", { status: 401 }));
    const expired = await (await get()).json();
    expect(expired.detail).toMatch(/refused the access token \(401\)/);
    expect(expired.detail).toMatch(/start a new transfer/);
    expect(expired.expired).toBe(true);
    expect(notServed.expired).toBe(false);
  });

  it("calls a token siglet cannot renew expired (#881 finding 23)", async () => {
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock.mockResolvedValueOnce(
      new Response(
        '{"error":"no signing key mapping for participant context ctx"}',
        { status: 500 },
      ),
    );

    const res = await get();
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(body).toMatchObject({ step: "token", expired: true });
    expect(body.detail).toMatch(/expired and could not be renewed/);
  });

  it("does not call another siglet failure expired", async () => {
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock.mockResolvedValueOnce(
      new Response("database down", { status: 500 }),
    );

    const body = await (await get()).json();

    expect(body).toMatchObject({ step: "token", expired: false });
    expect(body.detail).toMatch(/siglet answered 500/);
  });

  it("answers 409 for a transfer that is not STARTED", async () => {
    mockManagement.mockResolvedValue({ state: "TERMINATED" });

    const res = await get();

    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("TERMINATED");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says which step failed when siglet has no token", async () => {
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock.mockResolvedValue(new Response("", { status: 404 }));

    const res = await get();
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(body.step).toBe("token");
    expect(body.detail).toContain("404");
  });

  it("refuses an id siglet would not accept, before asking anyone", async () => {
    const res = await get("../tokens");

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBeDefined();
    expect(mockManagement).not.toHaveBeenCalled();
  });

  it("pseudonymises Patient resources for a data user (#475)", async () => {
    asRoles(["EDC_USER_PARTICIPANT", "DATA_USER"]);
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock
      .mockResolvedValueOnce(siglet())
      .mockResolvedValueOnce(dataPlane(BUNDLE));

    const body = await (await get()).json();
    const text = JSON.stringify(body.data);

    expect(text).not.toContain("Musterfrau");
    expect(text).not.toContain("1965-04-12");
    expect(text).not.toContain("Berlin");
    const patient = body.data.entry[0].resource;
    expect(patient).toMatchObject({ gender: "female", birthDate: "1965" });
    expect(patient.id).toMatch(/^p-[0-9a-f]{8}$/);
    expect(body.data.entry[1].resource.subject.reference).toBe(
      `Patient/${patient.id}`,
    );
    expect(body.data.entry[0].fullUrl).toBe(
      `http://fhir/Patient/${patient.id}`,
    );
  });

  it("keeps identity for the data holder's own staff", async () => {
    asRoles(["DATA_HOLDER"]);
    mockManagement.mockResolvedValue({ state: "STARTED", assetId: "a1" });
    fetchMock
      .mockResolvedValueOnce(siglet())
      .mockResolvedValueOnce(dataPlane(BUNDLE));

    const body = await (await get()).json();

    expect(JSON.stringify(body.data)).toContain("Musterfrau");
  });
});

describe("pseudonymiseFhir", () => {
  it("leaves data without Patient resources as it is", () => {
    const obs = { resourceType: "Observation", subject: "Patient/X" };
    expect(pseudonymiseFhir(obs)).toEqual(obs);
  });

  it("keeps the pseudonym a holder already gave (ADR-128)", () => {
    const bundle = {
      entry: [
        { resource: { resourceType: "Patient", id: "p-0123abcd" } },
        { resource: { subject: { reference: "Patient/p-0123abcd" } } },
      ],
    };
    expect(pseudonymiseFhir(bundle)).toEqual(bundle);
  });

  it("pseudonymises a patient the proxy knows only by its resourceId", () => {
    const out = pseudonymiseFhir({
      resourceType: "Bundle",
      entry: [
        {
          resource: {
            resourceType: "Patient",
            resourceId: "fhir-pat-1001",
            name: "Erika Musterfrau",
            gender: "female",
          },
        },
        {
          resource: {
            resourceType: "Condition",
            subject: { reference: "Patient/fhir-pat-1001" },
          },
        },
      ],
    }) as { entry: Array<{ resource: Record<string, unknown> }> };

    const patient = out.entry[0].resource;
    expect(patient.id).toMatch(/^p-/);
    expect(JSON.stringify(out)).not.toContain("Musterfrau");
    expect(JSON.stringify(out)).not.toContain("fhir-pat-1001");
    expect(out.entry[1].resource.subject).toEqual({
      reference: `Patient/${patient.id}`,
    });
  });
});
