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
 * A transfer's data into an SPE workspace (#876): the bundle becomes one
 * dataset of records and references, written into the SPE the user chose.
 */
import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";

// A workspace that hangs is given up on after SPE_CONNECT_TIMEOUT_MS; short
// here, so the test does not wait the real 5 s. Read when config.ts loads.
const connectTimeoutBefore = vi.hoisted(() => {
  const before = process.env.SPE_CONNECT_TIMEOUT_MS;
  process.env.SPE_CONNECT_TIMEOUT_MS = "50";
  return before;
});
afterAll(() => {
  if (connectTimeoutBefore === undefined) {
    delete process.env.SPE_CONNECT_TIMEOUT_MS;
  } else {
    process.env.SPE_CONNECT_TIMEOUT_MS = connectTimeoutBefore;
  }
});

import {
  bundleToRecords,
  MAX_RECORDS,
  recordFacts,
} from "../src/spe-import.js";
import { resetSpeActivity, speLastQueriedAt } from "../src/spe-status.js";

const speDrivers = vi.fn();
vi.mock("../src/db.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/db.js")>()),
  getSpeDrivers: () => speDrivers(),
}));
vi.mock("neo4j-driver", () => ({
  default: {
    driver: vi.fn(),
    auth: { basic: vi.fn() },
    int: vi.fn((n: number) => n),
    isInt: vi.fn(() => false),
  },
}));

const appendAdminAudit = vi.fn();
vi.mock("../src/admin-audit.js", () => ({
  ADMIN_CHAIN: "admin",
  appendAdminAudit: (...a: unknown[]) => appendAdminAudit(...a),
  adminAuditInput: () => null,
}));

const { app } = await import("../src/index.js");
import supertest from "supertest";
const request = supertest(app);

const BUNDLE = {
  resourceType: "Bundle",
  type: "searchset",
  entry: [
    {
      resource: {
        resourceType: "Patient",
        id: "p-3f2a",
        gender: "female",
        birthDate: "1971",
      },
    },
    {
      resource: {
        resourceType: "Condition",
        id: "c1",
        code: { coding: [{ display: "Type 2 diabetes mellitus" }] },
        subject: { reference: "Patient/p-3f2a" },
      },
    },
    {
      resource: {
        resourceType: "Observation",
        id: "o1",
        code: { text: "HbA1c" },
        subject: { reference: "urn:x/Patient/p-3f2a" },
        hasMember: [{ reference: "Observation/elsewhere" }],
      },
    },
  ],
};

describe("bundleToRecords", () => {
  it("keys each record on the dataset and keeps references inside the bundle", () => {
    const { records, references } = bundleToRecords("tp-1", BUNDLE);

    expect(records.map((r) => r.recordKey)).toEqual([
      "tp-1/Patient/p-3f2a",
      "tp-1/Condition/c1",
      "tp-1/Observation/o1",
    ]);
    expect(records[1].name).toBe("Condition: Type 2 diabetes mellitus");
    expect(records[0].name).toBe("Patient p-3f2a, female, 1971");
    expect(JSON.parse(records[2].resource).code.text).toBe("HbA1c");
    expect(references).toEqual([
      {
        from: "tp-1/Condition/c1",
        to: "tp-1/Patient/p-3f2a",
        path: "subject",
      },
      {
        from: "tp-1/Observation/o1",
        to: "tp-1/Patient/p-3f2a",
        path: "subject",
      },
    ]);
  });

  it("names a prescription and a vaccination by the code element R4 gives them", () => {
    const { records } = bundleToRecords("tp-1", {
      resourceType: "Bundle",
      type: "searchset",
      entry: [
        {
          resource: {
            resourceType: "MedicationRequest",
            id: "m1",
            medicationCodeableConcept: { text: "Metformin 500 mg" },
          },
        },
        {
          resource: {
            resourceType: "Immunization",
            id: "i1",
            vaccineCode: { coding: [{ code: "208" }] },
          },
        },
      ],
    });
    expect(records.map((r) => r.name)).toEqual([
      "MedicationRequest: Metformin 500 mg",
      "Immunization: 208",
    ]);
  });

  it("refuses data that is not a FHIR Bundle", () => {
    expect(() => bundleToRecords("tp-1", { datasets: [] })).toThrow(
      /Only a FHIR Bundle/,
    );
  });

  it("refuses a bundle too large to import at once", () => {
    const entry = Array.from({ length: MAX_RECORDS + 1 }, (_, i) => ({
      resource: { resourceType: "Patient", id: `p${i}` },
    }));
    expect(() =>
      bundleToRecords("tp-1", { resourceType: "Bundle", entry }),
    ).toThrow(/at most/);
  });
});

function fakeDriver() {
  const run = vi.fn().mockResolvedValue({ records: [] });
  const session = {
    executeWrite: vi.fn(async (work: (tx: { run: typeof run }) => unknown) =>
      work({ run }),
    ),
    run,
    close: vi.fn(),
  };
  return { driver: { session: vi.fn(() => session) }, session, run };
}

const row = (o: Record<string, unknown>) => ({ get: (k: string) => o[k] });

/** What neo4j-driver throws when a workspace does not take the connection. */
const serviceUnavailable = () =>
  Object.assign(
    new Error(
      "Failed to connect to server. Caused by: Failed to establish connection in 5000ms",
    ),
    { code: "ServiceUnavailable" },
  );

describe("POST /spe/:speId/import", () => {
  beforeEach(() => {
    speDrivers.mockReset();
    resetSpeActivity();
    appendAdminAudit.mockReset();
    appendAdminAudit.mockResolvedValue({ chain: "admin", seq: 1, hash: "h" });
  });

  it("stages the data in the chosen SPE for the access body, audited first (#1236)", async () => {
    const spe1 = fakeDriver();
    const spe2 = fakeDriver();
    speDrivers.mockReturnValue([
      { label: "SPE-1", driver: spe1.driver },
      { label: "SPE-2", driver: spe2.driver },
    ]);

    const res = await request.post("/spe/SPE-2/import").send({
      datasetId: "tp-1",
      transferId: "tp-1",
      assetId: "fhir-patient-search",
      importedBy: "researcher@pharmaco.de",
      actorRole: "DATA_USER",
      pseudonymised: true,
      bundle: BUNDLE,
    });

    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({
      staged: true,
      datasetId: "tp-1",
      speId: "SPE-2",
      records: 3,
      byType: { Patient: 1, Condition: 1, Observation: 1 },
    });
    expect(spe1.run).not.toHaveBeenCalled();
    const cyphers = spe2.run.mock.calls.map(([c]: [string]) => c);
    expect(
      cyphers.some((c: string) => c.includes("CREATE (s:StagedImport")),
    ).toBe(true);
    // Nothing joins the workspace's graph before the review.
    expect(cyphers.some((c: string) => c.includes("LOADED_INTO"))).toBe(false);
    expect(appendAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "spe-import",
        outcome: "success",
        actorId: "researcher@pharmaco.de",
        actorRole: "DATA_USER",
        target: res.body.importId,
      }),
    );
    expect(speLastQueriedAt("SPE-2")).not.toBeNull();
    expect(speLastQueriedAt("SPE-1")).toBeNull();
  });

  it("stages nothing when the import cannot be audited", async () => {
    const spe1 = fakeDriver();
    speDrivers.mockReturnValue([{ label: "SPE-1", driver: spe1.driver }]);
    appendAdminAudit.mockRejectedValueOnce(new Error("chain down"));
    const res = await request
      .post("/spe/SPE-1/import")
      .send({ datasetId: "tp-1", bundle: BUNDLE });
    expect(res.status).toBe(503);
    expect(spe1.run).not.toHaveBeenCalled();
  });

  it("refuses a second import into the same SPE unless asked to overwrite", async () => {
    const spe1 = fakeDriver();
    spe1.run.mockImplementation(async (cypher: string) =>
      cypher.includes("WHERE d.datasetId IN $datasetIds")
        ? {
            records: [
              row({
                datasetId: "tp-1",
                records: 3,
                importedAt: "2026-11-05T19:00:00Z",
              }),
            ],
          }
        : { records: [] },
    );
    speDrivers.mockReturnValue([{ label: "SPE-1", driver: spe1.driver }]);

    const refused = await request
      .post("/spe/SPE-1/import")
      .send({ datasetId: "tp-1", bundle: BUNDLE });

    expect(refused.status).toBe(409);
    expect(refused.body.existing).toEqual({
      datasetId: "tp-1",
      speId: "SPE-1",
      records: 3,
      importedAt: "2026-11-05T19:00:00Z",
    });

    spe1.run.mockClear();
    const replaced = await request
      .post("/spe/SPE-1/import")
      .send({ datasetId: "tp-1", bundle: BUNDLE, overwrite: true });
    expect(replaced.status).toBe(202);
    expect(replaced.body.overwrite).toBe(true);
  });

  it("writes a staged import into the workspace once the access body approves it", async () => {
    const spe1 = fakeDriver();
    spe1.run.mockImplementation(async (cypher: string) =>
      cypher.includes("RETURN s {.*} AS s")
        ? {
            records: [
              row({
                s: {
                  importId: "imp-12345678",
                  speId: "SPE-1",
                  datasetId: "tp-1",
                  transferId: "tp-1",
                  pseudonymised: true,
                  overwrite: false,
                  bundle: JSON.stringify(BUNDLE),
                },
              }),
            ],
          }
        : { records: [] },
    );
    speDrivers.mockReturnValue([{ label: "SPE-1", driver: spe1.driver }]);

    const res = await request.post("/spe/SPE-1/staged/imp-12345678/approve");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      approved: true,
      records: 3,
      speId: "SPE-1",
    });
    const cyphers = spe1.run.mock.calls.map(([c]: [string]) => c);
    expect(cyphers.some((c: string) => c.includes("LOADED_INTO"))).toBe(true);
    expect(cyphers.some((c: string) => /DELETE s/.test(c))).toBe(true);
  });

  it("removes a staged import the access body refuses, and answers 404 for an unknown one", async () => {
    const spe1 = fakeDriver();
    spe1.run.mockImplementation(async (cypher: string) =>
      cypher.includes("RETURN s {.*} AS s")
        ? { records: [row({ s: { importId: "imp-12345678" } })] }
        : { records: [] },
    );
    speDrivers.mockReturnValue([{ label: "SPE-1", driver: spe1.driver }]);
    const res = await request.post("/spe/SPE-1/staged/imp-12345678/reject");
    expect(res.status).toBe(200);
    expect(res.body.rejected).toBe(true);
    expect(
      spe1.run.mock.calls.some(([c]: [string]) => c.includes("LOADED_INTO")),
    ).toBe(false);

    spe1.run.mockResolvedValue({ records: [] });
    const missing = await request.post(
      "/spe/SPE-1/staged/imp-87654321/approve",
    );
    expect(missing.status).toBe(404);
  });

  it("answers 422 when the data is not a bundle, and writes nothing", async () => {
    const spe1 = fakeDriver();
    speDrivers.mockReturnValue([{ label: "SPE-1", driver: spe1.driver }]);

    const res = await request
      .post("/spe/SPE-1/import")
      .send({ datasetId: "tp-1", bundle: { total: 3 } });

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/FHIR Bundle/);
    expect(spe1.run).not.toHaveBeenCalled();
  });

  it("answers 503 for an SPE that is not connected", async () => {
    speDrivers.mockReturnValue([
      { label: "SPE-1", driver: fakeDriver().driver },
    ]);

    const res = await request
      .post("/spe/SPE-2/import")
      .send({ datasetId: "tp-1", bundle: BUNDLE });

    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/SPE-2 is not connected/);
    expect(res.headers["retry-after"]).toBe("60");
  });

  it("answers 503 with Retry-After, not 500, when the workspace does not take the connection", async () => {
    const spe1 = fakeDriver();
    spe1.run.mockRejectedValue(serviceUnavailable());
    speDrivers.mockReturnValue([{ label: "SPE-1", driver: spe1.driver }]);

    const res = await request
      .post("/spe/SPE-1/import")
      .send({ datasetId: "tp-1", bundle: BUNDLE });

    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe("60");
    expect(res.body.error).toBe("SPE-1 does not answer; it may be starting");
  });

  it("refuses an unknown SPE", async () => {
    const res = await request
      .post("/spe/SPE-9/import")
      .send({ datasetId: "tp-1", bundle: BUNDLE });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Unknown SPE/);
  });
});

describe("GET /spe/:speId/import/:datasetId/graph", () => {
  beforeEach(() => {
    speDrivers.mockReset();
  });

  it("draws the dataset, its workspace, its records and their references", async () => {
    const spe1 = fakeDriver();
    spe1.run
      .mockResolvedValueOnce({
        records: [
          row({
            d: {
              datasetId: "tp-1",
              name: "Transfer of x",
              provider: "did:web:alpha",
              agreementId: "agr-1",
              records: 2,
            },
            speId: "SPE-1",
          }),
        ],
      })
      .mockResolvedValueOnce({
        records: [
          row({ key: "tp-1/Patient/p1", type: "Patient", name: "Patient p1" }),
          row({
            key: "tp-1/Condition/c1",
            type: "Condition",
            name: "Condition: x",
          }),
        ],
      })
      .mockResolvedValueOnce({
        records: [row({ from: "tp-1/Condition/c1", to: "tp-1/Patient/p1" })],
      });
    speDrivers.mockReturnValue([{ label: "SPE-1", driver: spe1.driver }]);

    const res = await request.get("/spe/SPE-1/import/tp-1/graph");

    expect(res.status).toBe(200);
    expect(res.body.nodes.map((n: { id: string }) => n.id)).toEqual([
      "import:tp-1",
      "spe:SPE-1",
      "import-provider:did:web:alpha",
      "import-agreement:agr-1",
      "import:tp-1/Patient/p1",
      "import:tp-1/Condition/c1",
    ]);
    expect(res.body.nodes[0].properties).toMatchObject({
      provider: "did:web:alpha",
      agreementId: "agr-1",
      records: 2,
    });
    expect(res.body.nodes[4].properties).toEqual({
      resourceType: "Patient",
      resourceId: "p1",
    });
    expect(res.body.links.map((l: { type: string }) => l.type)).toEqual(
      expect.arrayContaining(["PROVIDED_BY", "UNDER_AGREEMENT"]),
    );
    expect(res.body.links).toContainEqual({
      source: "import:tp-1/Condition/c1",
      target: "import:tp-1/Patient/p1",
      type: "REFERS_TO",
    });
    expect(res.body.truncated).toBe(false);
  });

  it("answers 404 for a dataset the workspace does not hold", async () => {
    speDrivers.mockReturnValue([
      { label: "SPE-1", driver: fakeDriver().driver },
    ]);

    const res = await request.get("/spe/SPE-1/import/nope/graph");

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Not found");
  });

  it("answers 503 with Retry-After, not 500, while the workspace does not answer", async () => {
    // 2026-11-06 on Azure: SPE-1 starting, the driver gave up after 5 s and
    // the error handler answered 500, which the UI passed on as 502.
    const spe1 = fakeDriver();
    spe1.run.mockRejectedValue(serviceUnavailable());
    speDrivers.mockReturnValue([{ label: "SPE-1", driver: spe1.driver }]);

    const res = await request.get("/spe/SPE-1/import/tp-1/graph");

    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe("60");
    expect(res.body.error).toBe("SPE-1 does not answer; it may be starting");
    expect(spe1.session.close).toHaveBeenCalled();
  });

  it("still answers 500 for a failure that is not the workspace being away", async () => {
    const spe1 = fakeDriver();
    spe1.run.mockRejectedValue(
      Object.assign(new Error("Invalid input"), {
        code: "Neo.ClientError.Statement.SyntaxError",
      }),
    );
    speDrivers.mockReturnValue([{ label: "SPE-1", driver: spe1.driver }]);

    const res = await request.get("/spe/SPE-1/import/tp-1/graph");

    expect(res.status).toBe(500);
  });
});

describe("GET /spe/imports", () => {
  beforeEach(() => {
    speDrivers.mockReset();
  });

  it("says which SPE holds which transfer, and which SPE did not answer", async () => {
    const spe1 = fakeDriver();
    spe1.run.mockResolvedValue({
      records: [
        row({
          datasetId: "tp-1",
          records: 100,
          importedAt: "2026-11-05T19:00:00Z",
        }),
      ],
    });
    const spe2 = fakeDriver();
    spe2.run.mockRejectedValue(new Error("connection refused"));
    speDrivers.mockReturnValue([
      { label: "SPE-1", driver: spe1.driver },
      { label: "SPE-2", driver: spe2.driver },
    ]);

    const res = await request.get("/spe/imports?datasetIds=tp-1,tp-2");

    expect(res.status).toBe(200);
    expect(res.body.imports).toEqual([
      {
        datasetId: "tp-1",
        speId: "SPE-1",
        records: 100,
        importedAt: "2026-11-05T19:00:00Z",
      },
    ]);
    expect(res.body.unreachable).toEqual(["SPE-2"]);
    expect(spe1.run.mock.calls[0][1]).toEqual({ datasetIds: ["tp-1", "tp-2"] });
  });

  it("lists the transfers waiting in a staging area, without their data or who sent them", async () => {
    const spe1 = fakeDriver();
    spe1.run.mockImplementation(async (query: string) =>
      query.includes("StagedImport")
        ? {
            records: [
              row({
                s: {
                  importId: "imp-1",
                  speId: "SPE-1",
                  datasetId: "tp-1",
                  consumer: "ctx-pharmaco",
                  records: 42,
                  byType: "{}",
                  stagedAt: "2026-12-07T07:31:00Z",
                },
              }),
              row({
                s: {
                  importId: "imp-2",
                  speId: "SPE-1",
                  datasetId: "tp-other",
                  records: 5,
                  byType: "{}",
                  stagedAt: "2026-12-07T07:32:00Z",
                },
              }),
            ],
          }
        : { records: [] },
    );
    speDrivers.mockReturnValue([{ label: "SPE-1", driver: spe1.driver }]);

    const res = await request.get("/spe/imports?datasetIds=tp-1");

    expect(res.status).toBe(200);
    expect(res.body.imports).toEqual([]);
    expect(res.body.staged).toEqual([
      {
        datasetId: "tp-1",
        speId: "SPE-1",
        records: 42,
        stagedAt: "2026-12-07T07:31:00Z",
      },
    ]);
  });

  it("does not ask a workspace the UI names in skip, and lists it unreachable", async () => {
    const spe1 = fakeDriver();
    const spe2 = fakeDriver();
    speDrivers.mockReturnValue([
      { label: "SPE-1", driver: spe1.driver },
      { label: "SPE-2", driver: spe2.driver },
    ]);

    const res = await request.get("/spe/imports?datasetIds=tp-1&skip=SPE-2");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      imports: [],
      staged: [],
      unreachable: ["SPE-2"],
    });
    // What it holds, and what waits in its staging area.
    expect(spe1.run).toHaveBeenCalledTimes(2);
    expect(spe2.driver.session).not.toHaveBeenCalled();
  });

  it("answers within the connect timeout when a workspace hangs, asking the others meanwhile", async () => {
    const spe1 = fakeDriver();
    spe1.run.mockReturnValue(new Promise(() => undefined));
    const spe2 = fakeDriver();
    spe2.run.mockResolvedValue({
      records: [
        row({
          datasetId: "tp-1",
          records: 7,
          importedAt: "2026-11-06T12:00:00Z",
        }),
      ],
    });
    speDrivers.mockReturnValue([
      { label: "SPE-1", driver: spe1.driver },
      { label: "SPE-2", driver: spe2.driver },
    ]);

    const res = await request.get("/spe/imports?datasetIds=tp-1");

    expect(res.status).toBe(200);
    expect(res.body.imports.map((i: { speId: string }) => i.speId)).toEqual([
      "SPE-2",
    ]);
    expect(res.body.unreachable).toEqual(["SPE-1"]);
  });

  it("needs at least one dataset id", async () => {
    const res = await request.get("/spe/imports");

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/datasetIds/);
  });
});

describe("recordFacts", () => {
  it("lists a record's plain values, not its ids or references", () => {
    const facts = recordFacts(
      "Observation",
      "tp-1/Observation/o1",
      JSON.stringify({
        resourceType: "Observation",
        id: "o1",
        resourceId: "fhir-obs-1",
        display: "HbA1c",
        valueQuantity: 8.1,
        valueUnit: "%",
        subject: { reference: "Patient/p-1" },
        code: { text: "nested" },
      }),
    );
    expect(facts).toEqual({
      resourceType: "Observation",
      resourceId: "o1",
      display: "HbA1c",
      valueQuantity: 8.1,
      valueUnit: "%",
    });
  });

  it("reads an R4 resource's code and value out of their structures", () => {
    const facts = recordFacts(
      "Observation",
      "tp-1/Observation/o1",
      JSON.stringify({
        resourceType: "Observation",
        id: "o1",
        status: "final",
        code: {
          coding: [{ system: "http://loinc.org", code: "4548-4" }],
          text: "HbA1c",
        },
        valueQuantity: { value: 8.1, unit: "%", code: "%" },
        effectiveDateTime: "2023-06-15T10:15:00Z",
      }),
    );
    expect(facts).toEqual({
      resourceType: "Observation",
      resourceId: "o1",
      code: "4548-4",
      display: "HbA1c",
      value: "8.1 %",
      status: "final",
      effectiveDateTime: "2023-06-15T10:15:00Z",
    });
  });

  it("keeps type and id when the stored resource is not JSON", () => {
    expect(recordFacts("Patient", "tp-1/Patient/p1", "{oops")).toEqual({
      resourceType: "Patient",
      resourceId: "p1",
    });
  });
});
