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
 * A registered asset is offered once it can be delivered (ADR-141): linked to
 * a dataset its holder publishes and served from a search of the neo4j-proxy.
 * The connector and the graph are mocked; the browser check on the compose
 * stack is in the pull request, and journey 59 asks a real hub.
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
import { STANDARD_POLICIES } from "@/lib/standard-policies";
import { POST } from "@/app/api/assets/route";
import { PUT as PUT_LINK } from "@/app/api/assets/[id]/dataset/route";

const management = vi.mocked(edcClient.management);
const query = vi.mocked(runQuery);
const actingAs = vi.mocked(organisationActingAs);

const ALPHA = "did:web:alpha-klinik.de:participant";
const OWN = { datasetId: "dataset:cardiology", title: "Cardiology Registry" };
const ASSET = "cardiology-cohort-2026";
const BODY = {
  participantId: "ctx-alpha",
  assetId: ASSET,
  name: "Cardiology Cohort 2026",
  contentType: "application/fhir+json",
  datasetId: OWN.datasetId,
  baseUrl: "/fhir/Patient",
};
const OFFER = {
  contractDefinitionId: `offer-${ASSET}`,
  accessPolicyId: "mvhd-open-access",
  contractPolicyId: "mvhd-ehds-permit-spe",
};

/** The graph: ALPHA publishes OWN; `linkedBy` names who linked the asset. */
function graph(linkedBy: string | null = null): void {
  query.mockImplementation((async (
    cypher: string,
    params: Record<string, unknown>,
  ) => {
    if (cypher.includes("MERGE")) return [{ datasetId: OWN.datasetId }];
    if (cypher.includes("DETACH DELETE")) return [];
    if (cypher.includes("PUBLISHED_BY")) {
      return params.organisationDid === ALPHA ? [OWN] : [];
    }
    return linkedBy ? [{ datasetId: OWN.datasetId, linkedBy }] : [];
  }) as never);
}
const writes = () => query.mock.calls.filter(([c]) => c.includes("MERGE"));
const unlinks = () =>
  query.mock.calls.filter(([c]) => c.includes("DETACH DELETE"));

/** The connector: every call succeeds, unless `fail` says otherwise. */
function connector(
  fail: (path: string, method?: string) => unknown = () => null,
) {
  management.mockImplementation((async (path: string, method?: string) => {
    const failure = fail(path, method);
    if (failure) throw failure;
    return path.endsWith(`/assets/${ASSET}`) || path.endsWith("/assets/cohort")
      ? {
          properties: { name: "Cohort", contenttype: "application/fhir+json" },
          dataAddress: {
            "@type": "DataAddress",
            type: "HttpData",
            baseUrl: "http://neo4j-proxy:9090/fhir/Observation",
          },
        }
      : { "@id": "created" };
  }) as never);
}
const calls = (suffix: string, method = "POST") =>
  management.mock.calls.filter(
    ([path, m]) => String(path).endsWith(suffix) && (m ?? "GET") === method,
  );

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
  graph();
  connector();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/assets offers a linked asset served from a proxy search", () => {
  it("creates the asset, the link with its search, then the offer", async () => {
    const res = await post(BODY);

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      datasetId: OWN.datasetId,
      offer: OFFER,
    });
    // The path is resolved against the proxy's address (ADR-137).
    const [asset] = calls("/v5/participants/ctx-alpha/assets");
    expect((asset[2] as { dataAddress: unknown }).dataAddress).toEqual({
      "@type": "DataAddress",
      type: "HttpData",
      baseUrl: "http://neo4j-proxy:9090/fhir/Patient",
    });
    expect(writes()[0][1]).toMatchObject({ servedFrom: "/fhir/Patient" });

    const policies = calls("/v5/participants/ctx-alpha/policydefinitions");
    expect(
      policies.map(([, , body]) => (body as { "@id": string })["@id"]),
    ).toEqual(["mvhd-open-access", "mvhd-ehds-permit-spe"]);
    expect((policies[0][2] as { policy: unknown }).policy).toEqual({
      "@type": "Set",
      permission: [{ action: "use", constraint: [] }],
    });
    // The standard policy as jad/policies holds it, which the seed creates too.
    expect((policies[1][2] as { policy: unknown }).policy).toEqual(
      STANDARD_POLICIES.find((p) => p.id === "mvhd-ehds-permit-spe")?.policy,
    );

    const [definition] = calls(
      "/v5/participants/ctx-alpha/contractdefinitions",
    );
    expect(definition[2]).toEqual({
      "@context": ["https://w3id.org/edc/connector/management/v2"],
      "@type": "ContractDefinition",
      "@id": `offer-${ASSET}`,
      accessPolicyId: "mvhd-open-access",
      contractPolicyId: "mvhd-ehds-permit-spe",
      assetsSelector: [
        {
          "@type": "Criterion",
          operandLeft: "https://w3id.org/edc/v0.0.1/ns/id",
          operator: "=",
          operandRight: ASSET,
        },
      ],
    });
  });

  it("offers it under the AI training terms the form chose", async () => {
    const res = await post({ ...BODY, policyId: "mvhd-ehds-ai-training" });
    expect(res.status).toBe(201);
    expect((await res.json()).offer.contractPolicyId).toBe(
      "mvhd-ehds-ai-training",
    );
  });

  it.each(["mvhd-ehds-anonymised-request", "mvhd-bonus-programme", 7])(
    "refuses the terms %s before anything is made",
    async (policyId) => {
      const res = await post({ ...BODY, policyId });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe(
        "policyId must be one of mvhd-ehds-permit-spe, mvhd-ehds-ai-training",
      );
      expect(management).not.toHaveBeenCalled();
      expect(query).not.toHaveBeenCalled();
    },
  );

  it("serves the observation search an absolute address on the proxy names", async () => {
    const res = await post({
      ...BODY,
      baseUrl: "http://neo4j-proxy:9090/fhir/Observation",
    });
    expect(res.status).toBe(201);
    expect(writes()[0][1]).toMatchObject({ servedFrom: "/fhir/Observation" });
  });

  it("leaves a policy definition the context holds as it is", async () => {
    connector((path) =>
      path.endsWith("/policydefinitions")
        ? new EdcApiError("409 Conflict", 409)
        : null,
    );
    const res = await post(BODY);
    expect(res.status).toBe(201);
    expect(calls("/policydefinitions", "PUT")).toHaveLength(0);
  });

  it("replaces an offer an earlier asset of this id left", async () => {
    connector((path, method) =>
      path.endsWith("/contractdefinitions") && method === "POST"
        ? new EdcApiError("409 Conflict", 409)
        : null,
    );
    const res = await post(BODY);
    expect(res.status).toBe(201);
    const [replaced] = calls(
      "/v5/participants/ctx-alpha/contractdefinitions",
      "PUT",
    );
    expect((replaced[2] as { "@id": string })["@id"]).toBe(`offer-${ASSET}`);
  });

  it.each([
    ["no dataset", { datasetId: undefined }, "no-dataset"],
    [
      "a source with a query",
      { baseUrl: "/fhir/Patient?gender=female" },
      "source-not-served",
    ],
    [
      "a route the proxy does not share",
      { baseUrl: "/omop/cohort" },
      "source-not-served",
    ],
    ["no source", { baseUrl: undefined }, "source-not-served"],
  ])(
    "registers, but does not offer, an asset with %s",
    async (_l, change, reason) => {
      const res = await post({ ...BODY, ...change });
      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({
        offer: null,
        notOffered: reason,
      });
      expect(calls("/policydefinitions")).toHaveLength(0);
      expect(calls("/contractdefinitions")).toHaveLength(0);
    },
  );

  it.each(["//evil.example/fhir/Patient", "/\\evil.example/fhir/Patient"])(
    "refuses %s, another host once resolved",
    async (baseUrl) => {
      const res = await post({ ...BODY, baseUrl });
      expect(res.status).toBe(400);
      expect(management).not.toHaveBeenCalled();
    },
  );

  it("takes back the link and the asset when the offer fails", async () => {
    connector((path) =>
      path.endsWith("/contractdefinitions") ? new Error("timeout") : null,
    );
    const res = await post(BODY);

    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe(
      "The asset could not be offered, so it was not registered",
    );
    expect(unlinks()).toHaveLength(1);
    expect(unlinks()[0][1]).toEqual({ organisationDid: ALPHA, assetId: ASSET });
    // Only the link this holder made, never the seed's or another holder's.
    expect(unlinks()[0][0]).toContain("x.linkedBy = $organisationDid");
    expect(
      calls(`/v5/participants/ctx-alpha/assets/${ASSET}`, "DELETE"),
    ).toHaveLength(1);
  });

  it("says so when what it made could not be taken back", async () => {
    connector((path, method) =>
      path.endsWith("/contractdefinitions") || method === "DELETE"
        ? new Error("timeout")
        : null,
    );
    const res = await post(BODY);
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe(
      `The asset "${ASSET}" was registered but could not be offered, so it cannot be transferred`,
    );
  });
});

describe("PUT /api/assets/[id]/dataset offers the asset it links", () => {
  const link = (body: Record<string, unknown> = {}) =>
    PUT_LINK(
      new NextRequest("http://localhost/api/assets/cohort/dataset", {
        method: "PUT",
        body: JSON.stringify({
          participantId: "ctx-alpha",
          datasetId: OWN.datasetId,
          ...body,
        }),
      }),
      { params: Promise.resolve({ id: "cohort" }) },
    );

  it("links it with the search its address names, then offers it", async () => {
    const res = await link();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      assetId: "cohort",
      datasetId: OWN.datasetId,
      offer: { ...OFFER, contractDefinitionId: "offer-cohort" },
    });
    expect(writes()[0][1]).toMatchObject({ servedFrom: "/fhir/Observation" });
  });

  it("refuses terms that are not an offer's", async () => {
    const res = await link({ policyId: "mvhd-da-device-data" });
    expect(res.status).toBe(400);
    expect(management).not.toHaveBeenCalled();
  });

  it("takes back a new link whose offer fails", async () => {
    connector((path) =>
      path.endsWith("/contractdefinitions") ? new Error("timeout") : null,
    );
    const res = await link();
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe(
      "The asset could not be offered, so it was not linked",
    );
    expect(unlinks()).toHaveLength(1);
    expect(management.mock.calls.flat()).not.toContain("DELETE");
  });

  it("keeps a link the holder had made before", async () => {
    graph(ALPHA);
    connector((path) =>
      path.endsWith("/contractdefinitions") ? new Error("timeout") : null,
    );
    const res = await link();
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe(
      "The asset is linked to its dataset but could not be offered",
    );
    expect(unlinks()).toHaveLength(0);
  });
});
