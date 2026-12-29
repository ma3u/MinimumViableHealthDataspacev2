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
 * A registered asset and the dataset it releases (ADR-130): the list the share
 * page offers, and the link POST /api/assets writes. The graph is mocked at
 * runQuery; journey J1138 asks a real one.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/edc", () => ({
  edcClient: { management: vi.fn() },
  EDC_CONTEXT: "https://w3id.org/edc/connector/management/v2",
}));
vi.mock("@/lib/neo4j", () => ({ runQuery: vi.fn() }));
vi.mock("@/lib/edc/own-context", async (original) => ({
  ...(await original<typeof import("@/lib/edc/own-context")>()),
  organisationActingAs: vi.fn(),
}));

import { edcClient } from "@/lib/edc";
import { EdcApiError } from "@/lib/edc/client";
import { runQuery } from "@/lib/neo4j";
import { organisationActingAs } from "@/lib/edc/own-context";
import { POST } from "@/app/api/assets/route";
import { GET } from "@/app/api/assets/datasets/route";

const management = vi.mocked(edcClient.management);
const query = vi.mocked(runQuery);
const actingAs = vi.mocked(organisationActingAs);

const ALPHA = "did:web:alpha-klinik.de:participant";
const OWN = { datasetId: "dataset:cardiology", title: "Cardiology Registry" };
const BODY = {
  participantId: "ctx-alpha",
  assetId: "cardiology-cohort-2026",
  name: "Cardiology Cohort 2026",
  contentType: "application/fhir+json",
  datasetId: OWN.datasetId,
};

/** The graph: what ALPHA publishes, what the asset is linked to, the write. */
function graph(g: {
  linked?: string[];
  write?: () => Promise<unknown[]>;
}): void {
  query.mockImplementation((async (
    cypher: string,
    params: Record<string, unknown>,
  ) => {
    if (cypher.includes("MERGE")) {
      return g.write ? g.write() : [{ datasetId: OWN.datasetId }];
    }
    if (cypher.includes("PUBLISHED_BY")) {
      return params.organisationDid === ALPHA ? [OWN] : [];
    }
    return (g.linked ?? []).map((datasetId) => ({ datasetId }));
  }) as never);
}
const writes = () => query.mock.calls.filter(([c]) => c.includes("MERGE"));

const post = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/assets", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  management.mockReset();
  query.mockReset();
  actingAs.mockReset();
  actingAs.mockResolvedValue(ALPHA);
  management.mockResolvedValue({ "@id": BODY.assetId });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/assets with a dataset", () => {
  it("registers the asset, then links it to the dataset", async () => {
    graph({});
    const res = await post(BODY);

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      "@id": BODY.assetId,
      datasetId: OWN.datasetId,
    });
    expect(management).toHaveBeenCalledTimes(1);
    expect(writes()).toHaveLength(1);
    expect(writes()[0][1]).toMatchObject({
      organisationDid: ALPHA,
      assetId: BODY.assetId,
      datasetId: OWN.datasetId,
      format: "JSON",
      conformsTo: "http://hl7.org/fhir/R4",
      accessURL:
        "https://ehds.mabu.red/data/discover?dataset=dataset%3Acardiology",
    });
  });

  it.each([
    ["text/csv", "CSV"],
    ["application/x-ndjson", "JSON"],
  ])("describes %s as %s with no standard", async (contentType, format) => {
    graph({});
    await post({ ...BODY, contentType });
    expect(writes()[0][1]).toMatchObject({ format, conformsTo: null });
  });

  it("registers without a dataset and never asks the graph", async () => {
    const { datasetId: _datasetId, ...without } = BODY;
    const res = await post(without);
    expect(res.status).toBe(201);
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    ["a dataset another holder publishes", ALPHA, "dataset:not-mine"],
    ["any dataset when no organisation is known", null, OWN.datasetId],
  ])(
    "refuses %s and registers nothing",
    async (_l, organisation, datasetId) => {
      graph({});
      actingAs.mockResolvedValue(organisation);
      const res = await post({ ...BODY, datasetId });
      expect(res.status).toBe(403);
      expect((await res.json()).error).toContain("its holder publishes");
      expect(management).not.toHaveBeenCalled();
      expect(writes()).toHaveLength(0);
    },
  );

  it("refuses a second link, which would stop every transfer of the id", async () => {
    graph({ linked: ["dataset:synthea-fhir-r4-mvd"] });
    const res = await post(BODY);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("already linked");
    expect(management).not.toHaveBeenCalled();
  });

  it("allows an id linked to the same dataset", async () => {
    graph({ linked: [OWN.datasetId] });
    expect((await post(BODY)).status).toBe(201);
  });

  it.each(["dataset:cardiology", "healthdcatap-catalog"])(
    "refuses to link %s, which the gate reads without a link",
    async (assetId) => {
      graph({});
      const res = await post({ ...BODY, assetId });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain("reserved");
      expect(management).not.toHaveBeenCalled();
    },
  );

  it("refuses a dataset id that is not a string", async () => {
    expect((await post({ ...BODY, datasetId: { a: 1 } })).status).toBe(400);
    expect(management).not.toHaveBeenCalled();
  });

  it("registers nothing when the graph does not answer", async () => {
    query.mockRejectedValue(new Error("ServiceUnavailable"));
    const res = await post(BODY);
    expect(res.status).toBe(503);
    expect(management).not.toHaveBeenCalled();
  });

  it("writes no link when the connector refuses the asset", async () => {
    graph({});
    management.mockRejectedValue(new EdcApiError("409 Conflict", 409));
    expect((await post(BODY)).status).toBe(409);
    expect(writes()).toHaveLength(0);
  });

  it.each([
    ["fails", () => Promise.reject(new Error("down"))],
    ["finds the id linked meanwhile", () => Promise.resolve([])],
  ])("takes the asset back when the link %s", async (_l, write) => {
    graph({ write });
    const res = await post(BODY);
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain("it was not registered");
    expect(management.mock.calls[1]).toEqual([
      "/v5/participants/ctx-alpha/assets/cardiology-cohort-2026",
      "DELETE",
    ]);
  });

  it("says so when the asset could not be taken back", async () => {
    graph({ write: async () => [] });
    management
      .mockResolvedValueOnce({ "@id": BODY.assetId })
      .mockRejectedValueOnce(new Error("timeout"));
    const res = await post(BODY);
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain(
      "was registered but could not be linked",
    );
  });
});

describe("GET /api/assets/datasets", () => {
  const list = (search = "?participantId=ctx-alpha") =>
    GET(new NextRequest(`http://localhost/api/assets/datasets${search}`));

  it("lists the datasets the context's organisation publishes", async () => {
    graph({});
    const res = await list();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([OWN]);
  });

  it("is empty for a context no organisation is known for", async () => {
    actingAs.mockResolvedValue(null);
    expect(await (await list()).json()).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it("needs a participantId", async () => {
    expect((await list("")).status).toBe(400);
  });

  it("answers 503 when the graph does not", async () => {
    query.mockRejectedValue(new Error("ServiceUnavailable"));
    expect((await list()).status).toBe(503);
  });
});
