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
import {
  GET as GET_LINK,
  PUT as PUT_LINK,
} from "@/app/api/assets/[id]/dataset/route";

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
  linkedBy?: string;
  write?: () => Promise<unknown[]>;
}): void {
  query.mockImplementation((async (
    cypher: string,
    params: Record<string, unknown>,
  ) => {
    if (cypher.includes("MERGE")) {
      return g.write ? g.write() : [{ datasetId: OWN.datasetId }];
    }
    if (cypher.includes("IN $ids")) {
      return (params.ids as string[]).map((datasetId) => ({
        datasetId,
        title: datasetId,
      }));
    }
    if (cypher.includes("PUBLISHED_BY")) {
      return params.organisationDid === ALPHA ? [OWN] : [];
    }
    return (g.linked ?? []).map((datasetId) => ({
      datasetId,
      linkedBy: g.linkedBy ?? null,
    }));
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
    // No data source is the proxy itself, no search of it: not offered
    // (ADR-141, assets-offer.test.ts).
    expect(await res.json()).toEqual({
      "@id": BODY.assetId,
      datasetId: OWN.datasetId,
      offer: null,
      notOffered: "source-not-served",
    });
    expect(management).toHaveBeenCalledTimes(1);
    expect(writes()).toHaveLength(1);
    expect(writes()[0][1]).toMatchObject({
      organisationDid: ALPHA,
      assetId: BODY.assetId,
      datasetId: OWN.datasetId,
      servedFrom: null,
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

  it("allows an id the holder linked to the same dataset", async () => {
    graph({ linked: [OWN.datasetId], linkedBy: ALPHA });
    expect((await post(BODY)).status).toBe(201);
  });

  // The hub would offer the seeded asset under the holder's terms (ADR-141).
  it("refuses an id the seed linked, to the same dataset too", async () => {
    graph({ linked: [OWN.datasetId] });
    const res = await post(BODY);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("by the catalogue");
    expect(management).not.toHaveBeenCalled();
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

describe("GET /api/assets/[id]/dataset", () => {
  const read = async (id = "cohort") => {
    const res = await GET_LINK(
      new NextRequest(
        `http://localhost/api/assets/${id}/dataset?participantId=ctx-alpha`,
      ),
      { params: Promise.resolve({ id }) },
    );
    return { status: res.status, body: await res.json() };
  };

  it.each([
    ["an asset without a dataset", {}, [], true],
    ["a seeded link", { linked: [OWN.datasetId] }, [OWN.datasetId], false],
    [
      "the holder's own link",
      { linked: [OWN.datasetId], linkedBy: ALPHA },
      [OWN.datasetId],
      false,
    ],
    // The gate counts it for the other holder only.
    [
      "another holder's link of the same id",
      { linked: ["dataset:other"], linkedBy: "did:web:lmc.nl:clinic" },
      [],
      false,
    ],
  ])("reads %s", async (_l, links, ids, linkable) => {
    graph(links);
    const { status, body } = await read();
    expect(status).toBe(200);
    expect(body.linkable).toBe(linkable);
    expect(
      body.datasets.map((d: { datasetId: string }) => d.datasetId),
    ).toEqual(ids);
  });

  it("knows the ids the gate reads without a link", async () => {
    graph({});
    expect((await read("dataset:cardiology")).body).toEqual({
      datasets: [
        { datasetId: "dataset:cardiology", title: "dataset:cardiology" },
      ],
      linkable: false,
    });
    expect((await read("healthdcatap-catalog")).body).toEqual({
      datasets: [],
      linkable: false,
    });
  });

  it("answers 503 when the graph does not", async () => {
    query.mockRejectedValue(new Error("ServiceUnavailable"));
    expect((await read()).status).toBe(503);
  });
});

describe("PUT /api/assets/[id]/dataset", () => {
  const link = (body: unknown = {}, id = "cohort") =>
    PUT_LINK(
      new NextRequest(`http://localhost/api/assets/${id}/dataset`, {
        method: "PUT",
        body: JSON.stringify({
          participantId: "ctx-alpha",
          datasetId: OWN.datasetId,
          ...(body as object),
        }),
      }),
      { params: Promise.resolve({ id }) },
    );

  it("links an asset the connector holds, as the connector describes it", async () => {
    graph({});
    management.mockResolvedValue({
      properties: { name: "Cohort", contenttype: "text/csv" },
    });
    const res = await link();
    expect(res.status).toBe(200);
    // An address that names no search of the proxy: linked, not offered.
    expect(await res.json()).toEqual({
      assetId: "cohort",
      datasetId: OWN.datasetId,
      offer: null,
      notOffered: "source-not-served",
    });
    expect(management.mock.calls).toEqual([
      ["/v5/participants/ctx-alpha/assets/cohort"],
    ]);
    expect(writes()[0][1]).toMatchObject({
      organisationDid: ALPHA,
      assetId: "cohort",
      name: "Cohort",
      format: "CSV",
    });
  });

  it.each([
    ["an asset the connector does not hold", new EdcApiError("404", 404), 404],
    ["any asset while the connector is down", new Error("timeout"), 502],
  ])("does not link %s", async (_l, failure, status) => {
    graph({});
    management.mockRejectedValue(failure);
    expect((await link()).status).toBe(status);
    expect(writes()).toHaveLength(0);
  });

  it.each([
    [
      "a dataset the holder does not publish",
      { datasetId: "dataset:x" },
      {},
      403,
    ],
    ["an id linked to another dataset", {}, { linked: ["dataset:x"] }, 409],
    [
      "an id another holder linked to the same dataset",
      {},
      { linked: [OWN.datasetId], linkedBy: "did:web:lmc.nl:clinic" },
      409,
    ],
    ["no dataset", { datasetId: "" }, {}, 400],
  ])(
    "refuses %s before asking the connector",
    async (_l, body, links, status) => {
      graph(links);
      expect((await link(body)).status).toBe(status);
      expect(management).not.toHaveBeenCalled();
    },
  );

  // #1618: the nightly's request broke both rules, because its dataset was not
  // seeded, and expected the 409. The dataset's holder is checked first, so a
  // caller that does not publish the dataset learns nothing about the asset's links.
  it("answers 403, not 409, when the dataset is not the holder's and the id is linked", async () => {
    graph({ linked: ["dataset:synthea-fhir-r4-mvd"] });
    const res = await link({ datasetId: "dataset:not-mine" });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain("its holder publishes");
    expect(management).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(0);
  });

  it("never deletes the asset when the link fails", async () => {
    graph({ write: async () => [] });
    expect((await link()).status).toBe(409);
    graph({ write: () => Promise.reject(new Error("down")) });
    expect((await link()).status).toBe(503);
    expect(management.mock.calls.flat()).not.toContain("DELETE");
  });
});
