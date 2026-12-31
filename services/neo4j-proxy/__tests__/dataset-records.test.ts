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
 * AlphaKlinik Berlin's openEHR records leave the hub over a dataspace transfer
 * only, to a consumer with a data permit for that dataset, pseudonymised and
 * without persons who opted out (#1386 A7, ADR-128).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import supertest from "supertest";

const run = vi.fn();
vi.mock("neo4j-driver", () => ({
  default: {
    driver: vi.fn(() => ({
      session: vi.fn(() => ({ run, close: vi.fn() })),
      getServerInfo: vi.fn().mockResolvedValue({ address: "mock:7687" }),
      close: vi.fn(),
    })),
    auth: { basic: vi.fn() },
    int: vi.fn((n: number) => n),
  },
}));

const HUB = "did:web:identityhub%3A7083";
// The token's text is "<dataset> <consumer DID>"; the signature checks are
// dataspace-token.test.ts's.
vi.mock("../src/dataspace-token.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/dataspace-token.js")>()),
  verifyDataspaceToken: vi.fn(async (token: string) => {
    const [datasetId, consumer] = token.split(" ");
    return {
      datasetId,
      consumer,
      provider: `${HUB}:alpha-klinik`,
      agreementId: "agr-openehr",
    };
  }),
}));

const { app } = await import("../src/index.js");
const { setDriver } = await import("../src/db.js");
const { DATASET_ROUTES } = await import("../src/dataspace-token.js");
const { OPENEHR_DATASET } = await import("../src/dataset-records.js");
const { ASSET_LINKS_CYPHER } = await import("../src/registered-assets.js");
const { patientPseudonym } = await import("../src/pseudonymise.js");
const neo4j = (await import("neo4j-driver")).default;
setDriver(neo4j.driver("bolt://mock:7687", neo4j.auth.basic("u", "p")));
const request = supertest(app);

const PHARMACO = `${HUB}:pharmaco`;
const rows = (list: Array<Record<string, unknown>>) => ({
  records: list.map((r) => ({ get: (k: string) => r[k] })),
});
const node = (labels: string[], properties: Record<string, unknown>) => ({
  labels,
  properties,
});

const PERMIT = {
  consumerDid: "did:web:pharmaco.de:research",
  permitId: "permit-openehr-1",
  purpose: "SCIENTIFIC_RESEARCH",
};

let permits: Array<Record<string, unknown>>;
let people: Array<Record<string, unknown>>;

const isPermitQuery = (c: string) => c.includes("GRANTS_ACCESS_TO");
const isRecordQuery = (c: string) => c.includes("FROM_DATASET");
const isAudit = (c: string) => c.includes("CREATE (te:TransferEvent");
const callsOf = (is: (c: string) => boolean) =>
  run.mock.calls.filter(([c]) => is(String(c)));

const pull = (dataset: string, consumer: string) =>
  request
    .get("/dataspace/data")
    .set("Authorization", `Bearer ${dataset} ${consumer}`);

beforeEach(() => {
  permits = [PERMIT];
  people = [
    {
      p: node(["Patient"], {
        resourceId: "P1",
        name: "Anna Beispiel",
        birthDate: "1965-04-12",
        gender: "female",
      }),
      records: [
        node(["Condition"], {
          id: "cond-p1-38341003",
          code: "38341003",
          display: "Hypertension",
        }),
        node(["Observation", "OptedOut"], { id: "openehr-o1", code: "2089-1" }),
      ],
    },
    {
      p: node(["Patient", "OptedOut"], { resourceId: "P9", name: "Otto Aus" }),
      records: [node(["Condition"], { id: "openehr-c9", code: "44054006" })],
    },
  ];
  run.mockReset();
  run.mockImplementation(async (cypher: string) => {
    if (isPermitQuery(cypher)) return rows(permits);
    if (isRecordQuery(cypher)) return rows(people);
    return rows([]);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /openehr/records", () => {
  it("is the route of the asset that has the dataset's id", () => {
    expect(DATASET_ROUTES[OPENEHR_DATASET]).toMatchObject({
      method: "GET",
      path: "/openehr/records",
      pseudonymise: true,
    });
  });

  it("gives a permit holder the records, pseudonymised, without opted-out persons and records", async () => {
    const res = await pull(OPENEHR_DATASET, PHARMACO);

    expect(res.status).toBe(200);
    const types = res.body.entry.map(
      (e: { resource: { resourceType: string } }) => e.resource.resourceType,
    );
    expect(types).toEqual(["Patient", "Condition"]);
    // The seeds' record ids carry the patient's id.
    expect(res.body.entry[1].resource.id).toMatch(/^r-[0-9a-f]{16}$/);
    const pseudonym = patientPseudonym("P1").replace("Patient ", "p-");
    expect(res.body.entry[0].resource).toEqual({
      resourceType: "Patient",
      id: pseudonym,
      gender: "female",
      birthDate: "1965",
    });
    expect(res.body.entry[1].resource.subject.reference).toBe(
      `Patient/${pseudonym}`,
    );
    const text = JSON.stringify(res.body);
    for (const gone of [
      "Anna",
      "Beispiel",
      "1965-04",
      "P1",
      "p1-",
      "P9",
      "Otto",
    ]) {
      expect(text).not.toContain(gone);
    }
  });

  it("records the access under the permit, its purpose and the agreement", async () => {
    await pull(OPENEHR_DATASET, PHARMACO);
    expect(callsOf(isAudit)).toHaveLength(1);
    expect(callsOf(isAudit)[0][1]).toMatchObject({
      statusCode: 200,
      resultCount: 2,
      permitId: "permit-openehr-1",
      purpose: "SCIENTIFIC_RESEARCH",
      contractId: "agr-openehr",
      datasetId: OPENEHR_DATASET,
    });
  });

  it.each([
    ["no permit is in force", () => (permits = []), PHARMACO],
    ["another participant holds the permit", () => {}, `${HUB}:lmc`],
    [
      "the consumer only shares the permit holder's name at another host",
      () => {},
      "did:web:elsewhere.example:pharmaco",
    ],
  ])(
    "refuses, reads no record and records it when %s",
    async (_n, set, who) => {
      set();
      const res = await pull(OPENEHR_DATASET, who);

      expect(res.status).toBe(403);
      expect(res.body.resourceType).toBe("OperationOutcome");
      expect(JSON.stringify(res.body)).toContain(
        "holds no data permit in force",
      );
      expect(callsOf(isRecordQuery)).toHaveLength(0);
      expect(callsOf(isAudit)[0][1]).toMatchObject({
        statusCode: 403,
        datasetId: OPENEHR_DATASET,
      });
    },
  );

  it("refuses a call that did not come through a transfer", async () => {
    const res = await request.get("/openehr/records");
    expect(res.status).toBe(403);
    expect(run).not.toHaveBeenCalled();
  });

  it("serves nothing in production without a pseudonym key", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PATIENT_PSEUDONYM_KEY", "");
    const res = await pull(OPENEHR_DATASET, PHARMACO);
    expect(res.status).toBe(503);
    // Only the authorisation read the graph, for a holder's link (ADR-141):
    // no permit and no record.
    expect(run.mock.calls.map(([c]) => String(c))).toEqual([
      ASSET_LINKS_CYPHER,
    ]);
  });

  it("asks nothing new of a dataset that does not ask for pseudonyms", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PATIENT_PSEUDONYM_KEY", "");
    const res = await pull("healthdcatap-catalog", PHARMACO);
    expect(res.status).toBe(200);
  });
});
