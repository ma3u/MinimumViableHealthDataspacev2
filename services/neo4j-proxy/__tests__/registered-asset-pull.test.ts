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
 * A pull of an asset a holder registered on the hub (ADR-141). The link the
 * token's provider made decides first: one of the proxy's own searches, for
 * the patients of the linked dataset, pseudonymised. Without such a link the
 * route table decides, as it did. The proxy never fetches an address.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import supertest from "supertest";

process.env.RATE_LIMIT_PARTICIPANT_MAX = "10000";
process.env.RATE_LIMIT_PARTICIPANT_HEAVY_MAX = "10000";

const run = vi.fn();
vi.mock("neo4j-driver", () => ({
  default: {
    driver: vi.fn(() => ({
      session: vi.fn(() => ({ run, close: vi.fn() })),
      getServerInfo: vi.fn().mockResolvedValue({ address: "mock:7687" }),
      close: vi.fn(),
    })),
    auth: { basic: vi.fn() },
    int: (n: number) => n,
  },
}));

// The signature checks are dataspace-token.test.ts's; here a token's text is
// "<asset> <provider slug>", and PharmaCo is the consumer.
vi.mock("../src/dataspace-token.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/dataspace-token.js")>()),
  verifyDataspaceToken: vi.fn(async (token: string) => {
    const [datasetId, provider] = token.split(" ");
    return {
      datasetId,
      consumer: "did:web:identityhub%3A7083:pharmaco",
      provider: `did:web:identityhub%3A7083:${provider}`,
    };
  }),
}));

const { app } = await import("../src/index.js");
const { setDriver } = await import("../src/db.js");
const { ASSET_LINKS_CYPHER, SHARED_ROUTES } = await import(
  "../src/registered-assets.js"
);
const neo4j = (await import("neo4j-driver")).default;
setDriver(neo4j.driver("bolt://mock:7687", neo4j.auth.basic("u", "p")));
const request = supertest(app);

const DATASET = "dataset:synthea-fhir-r4-mvd";
const ALPHA = "did:web:alpha-klinik.de:participant";
const LMC = "did:web:lmc.nl:clinic";

const row = (o: Record<string, unknown>) => ({ get: (k: string) => o[k] });
const PATIENT = {
  labels: ["Patient"],
  properties: {
    resourceId: "pt-1001",
    name: "Erika Muster",
    birthDate: "1965-04-12",
    gender: "female",
    city: "Berlin",
  },
};
const OBSERVATION = {
  labels: ["Observation"],
  properties: { resourceId: "obs-1", code: "4548-4", display: "HbA1c" },
};

/** The graph: the links holders made, and one patient with one observation. */
function graph(links: Array<Record<string, unknown>>) {
  run.mockImplementation(async (cypher: string) => {
    if (cypher === ASSET_LINKS_CYPHER) return { records: links.map(row) };
    if (cypher.includes("HAS_OBSERVATION")) {
      return cypher.includes("count(o)")
        ? { records: [row({ total: 1 })] }
        : { records: [row({ p: PATIENT, o: OBSERVATION })] };
    }
    if (cypher.includes("count(p)")) return { records: [row({ total: 1 })] };
    if (cypher.includes("RETURN p ORDER BY")) {
      return { records: [row({ p: PATIENT })] };
    }
    return { records: [] };
  });
}

const pull = (asset: string, provider: string, path = "") =>
  request
    .get(`/dataspace/data${path}`)
    .set("Authorization", `Bearer ${asset} ${provider}`);

/** The searches that ran, with their parameters. */
const searches = () =>
  run.mock.calls.filter(
    ([cypher]) =>
      String(cypher).includes("MATCH (p:") && cypher !== ASSET_LINKS_CYPHER,
  ) as Array<[string, Record<string, unknown>]>;

beforeEach(() => {
  run.mockReset();
  graph([]);
});

describe("a pull of an asset a holder registered", () => {
  it("serves the patients of the linked dataset, pseudonymised by the holder", async () => {
    graph([
      { datasetId: DATASET, linkedBy: ALPHA, servedFrom: "/fhir/Patient" },
    ]);
    const res = await pull("ward-cohort", "alpha-klinik");

    expect(res.status).toBe(200);
    expect(res.body.resourceType).toBe("Bundle");
    const patient = res.body.entry[0].resource;
    expect(patient.resourceType).toBe("Patient");
    expect(patient.id).toMatch(/^p-[0-9a-f]{8}$/);
    expect(res.text).not.toContain("Erika");
    expect(res.text).not.toContain("pt-1001");
    expect(res.text).not.toContain("Berlin");

    // Both the page and the count are limited to the dataset, and still
    // leave out persons who opted out (ADR-062).
    const ran = searches();
    expect(ran.length).toBeGreaterThan(0);
    for (const [cypher, params] of ran) {
      expect(params.dataset).toBe(DATASET);
      expect(cypher).toContain(
        "EXISTS { (p)-[:FROM_DATASET]->(:HealthDataset {datasetId: $dataset}) }",
      );
      expect(cypher).toContain("(p:(Patient)&!OptedOut&!OwnUseOnly)");
    }
    expect(run).toHaveBeenCalledWith(ASSET_LINKS_CYPHER, {
      assetId: "ward-cohort",
    });
  });

  it("serves the observations of the dataset's patients, with the patients", async () => {
    graph([
      { datasetId: DATASET, linkedBy: ALPHA, servedFrom: "/fhir/Observation" },
    ]);
    const res = await pull("ward-labs", "alpha-klinik");

    expect(res.status).toBe(200);
    const types = res.body.entry.map(
      (e: { resource: { resourceType: string } }) => e.resource.resourceType,
    );
    expect(types).toEqual(["Observation", "Patient"]);
    expect(res.text).not.toContain("pt-1001");
    const ran = searches();
    expect(ran.length).toBeGreaterThan(0);
    for (const [cypher, params] of ran) {
      expect(cypher).toContain("HAS_OBSERVATION");
      expect(params.dataset).toBe(DATASET);
    }
  });

  it("serves a holder's own link of a seeded id from its search, not from the seeded route", async () => {
    graph([{ datasetId: DATASET, linkedBy: LMC, servedFrom: "/fhir/Patient" }]);
    const res = await pull("fhir-patient-search", "lmc");

    expect(res.status).toBe(200);
    expect(res.body.entry[0].resource.id).toMatch(/^p-[0-9a-f]{8}$/);
    for (const [, params] of searches()) {
      expect(params.dataset).toBe(DATASET);
    }
  });

  it("leaves another holder's link out: the seeded route serves the seeded offer as before", async () => {
    graph([{ datasetId: DATASET, linkedBy: LMC, servedFrom: "/fhir/Patient" }]);
    const res = await pull("fhir-patient-search", "alpha-klinik");

    expect(res.status).toBe(200);
    // The seeded route is not pseudonymised here; the UI does that by role.
    expect(res.body.entry[0].resource.id).toBe("pt-1001");
    for (const [, params] of searches()) {
      expect(params.dataset).toBeNull();
    }
  });

  it("answers 404 for an asset only another holder linked", async () => {
    graph([{ datasetId: DATASET, linkedBy: LMC, servedFrom: "/fhir/Patient" }]);
    const res = await pull("ward-cohort", "alpha-klinik");

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("No data is served for dataset ward-cohort");
    expect(searches()).toHaveLength(0);
  });

  it.each([
    ["no search", null],
    ["a route that is not shared", "/omop/cohort"],
    ["an address", "http://neo4j-proxy:9090/fhir/Patient"],
    ["a name every object has", "constructor"],
  ])(
    "answers 404 for a link that names %s",
    async (_what, servedFrom: string | null) => {
      graph([{ datasetId: DATASET, linkedBy: ALPHA, servedFrom }]);
      const res = await pull("ward-cohort", "alpha-klinik");

      expect(res.status).toBe(404);
      expect(searches()).toHaveLength(0);
    },
  );

  it("refuses a path after the endpoint: a registered asset is read as a search", async () => {
    graph([
      { datasetId: DATASET, linkedBy: ALPHA, servedFrom: "/fhir/Patient" },
    ]);
    const res = await pull("ward-cohort", "alpha-klinik", "/pt-1001");

    expect(res.status).toBe(400);
    expect(res.body.error).toBe(
      "Dataset ward-cohort is read as a search, with no path after its endpoint",
    );
    expect(searches()).toHaveLength(0);
  });

  it("refuses a method the search is not read with", async () => {
    graph([
      { datasetId: DATASET, linkedBy: ALPHA, servedFrom: "/fhir/Patient" },
    ]);
    const res = await request
      .post("/dataspace/data")
      .set("Authorization", "Bearer ward-cohort alpha-klinik");

    expect(res.status).toBe(405);
    expect(res.body.error).toBe("Dataset ward-cohort is read with GET");
  });

  it("answers 503 when the links cannot be read, and serves nothing", async () => {
    run.mockImplementation(async (cypher: string) => {
      if (cypher === ASSET_LINKS_CYPHER) throw new Error("graph down");
      return { records: [] };
    });
    const res = await pull("fhir-patient-search", "alpha-klinik");

    expect(res.status).toBe(503);
    expect(res.body.error).toBe("The dataset catalogue could not be read");
    expect(searches()).toHaveLength(0);
  });

  it("leaves a search that did not come through a pull unlimited", async () => {
    const res = await request.get("/fhir/Patient");

    expect(res.status).toBe(200);
    for (const [, params] of searches()) {
      expect(params.dataset).toBeNull();
    }
  });

  it("shares two GET searches, each pseudonymised", () => {
    expect([...SHARED_ROUTES.keys()]).toEqual([
      "/fhir/Patient",
      "/fhir/Observation",
    ]);
    for (const route of SHARED_ROUTES.values()) {
      expect(route).toMatchObject({ method: "GET", pseudonymise: true });
    }
  });
});
