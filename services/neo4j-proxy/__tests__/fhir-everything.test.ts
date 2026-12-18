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
 * GET /fhir/Patient/:id/$everything carries the whole record (ADR-059): the
 * resources hanging off an Encounter and those hanging off the Patient, and
 * the DiagnosticReports, Immunizations and MedicationStatements the hub
 * seeds beside the laboratory values.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

const mockRun = vi.fn();
const mockSession = { run: mockRun, close: vi.fn() };
const mockGetServerInfo = vi.fn().mockResolvedValue({ address: "mock:7687" });
vi.mock("../src/audit-chain.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/audit-chain.js")>()),
  appendQueryAudit: vi.fn().mockResolvedValue({}),
}));
vi.mock("neo4j-driver", () => ({
  default: {
    driver: vi.fn(() => ({
      session: vi.fn(() => mockSession),
      getServerInfo: mockGetServerInfo,
      close: vi.fn(),
    })),
    auth: { basic: vi.fn() },
    int: (n: number) => n,
  },
}));

const { app, main } = await import("../src/index.js");
import supertest from "supertest";
const request = supertest(app);

const node = (properties: Record<string, unknown>) => ({ properties });

function record(fields: Record<string, unknown>) {
  return {
    has: (key: string) => key in fields,
    get: (key: string) => fields[key],
  };
}

describe("GET /fhir/Patient/:id/$everything", () => {
  beforeAll(async () => {
    vi.spyOn(app, "listen").mockImplementation((_port: any, cb?: any) => {
      if (cb) cb();
      return { close: vi.fn() } as any;
    });
    await main();
  });
  beforeEach(() => {
    mockRun.mockReset();
  });

  it("matches the patient by fhirId, id or resourceId", async () => {
    mockRun.mockResolvedValue({ records: [] });
    const res = await request.get("/fhir/Patient/P1/$everything");
    expect(res.status).toBe(404);
    const cypher: string = mockRun.mock.calls[0][0];
    expect(cypher).toMatch(
      /p\.fhirId = \$patientId OR p\.id = \$patientId OR p\.resourceId = \$patientId/,
    );
    expect(mockRun.mock.calls[0][1]).toEqual({ patientId: "P1" });
  });

  it("carries reports, immunizations and the medication plan beside the rest", async () => {
    mockRun.mockResolvedValue({
      records: [
        record({
          p: node({ resourceId: "P1", name: "Maria Schmidt" }),
          encounters: [node({ resourceId: "enc-p1-2026-02-10" })],
          conditions: [
            node({
              resourceId: "cond-p1-44054006",
              display: "Diabetes mellitus type 2",
            }),
          ],
          observations: [
            node({ resourceId: "obs-p1-4548-4-2026-02-10", code: "4548-4" }),
          ],
          procedures: [],
          medications: [
            node({
              resourceId: "med-p1-860975",
              display: "Metformin 500 mg oral tablet",
            }),
          ],
          reports: [
            node({
              resourceId: "dr-ecg-p1-2026-03-04",
              code: "11524-6",
              category: "EC",
            }),
          ],
          immunizations: [
            node({ resourceId: "imm-p1-2025-10-14-150", vaccineCode: "150" }),
          ],
          statements: [
            node({
              resourceId: "ms-p1-A10BA02",
              medicationCode: "A10BA02",
              dosageText: "1-0-1",
            }),
          ],
        }),
      ],
    });
    const res = await request.get("/fhir/Patient/P1/$everything");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/application\/fhir\+json/);
    const types = res.body.entry.map((e: any) => e.resource.resourceType);
    expect(types).toEqual([
      "Patient",
      "Encounter",
      "Condition",
      "Observation",
      "MedicationRequest",
      "DiagnosticReport",
      "Immunization",
      "MedicationStatement",
    ]);
    expect(res.body.total).toBe(8);
    const report = res.body.entry.find(
      (e: any) => e.resource.resourceType === "DiagnosticReport",
    ).resource;
    expect(report.code.coding).toEqual([
      { system: "http://loinc.org", code: "11524-6" },
    ]);
    expect(report.category[0].coding[0]).toEqual({
      system: "http://terminology.hl7.org/CodeSystem/v2-0074",
      code: "EC",
    });
    expect(report.subject).toEqual({ reference: "Patient/P1" });
    // An Immunization names its patient in `patient`, not `subject` (R4).
    const imm = res.body.entry.find(
      (e: any) => e.resource.resourceType === "Immunization",
    ).resource;
    expect(imm.patient).toEqual({ reference: "Patient/P1" });
    expect(imm).not.toHaveProperty("subject");
    expect(res.body.entry[0].fullUrl).toMatch(/\/fhir\/Patient\/P1$/);
  });

  it("collects procedures hanging off the patient, and lists a record once", async () => {
    mockRun.mockResolvedValue({
      records: [
        record({
          p: node({ id: "patient-2000", name: "Hartmut Becker" }),
          encounters: [],
          conditions: [
            node({ id: "cond-1", code: "40930008" }),
            node({ id: "cond-1", code: "40930008" }),
          ],
          observations: [],
          procedures: [node({ id: "proc-1", code: "173160006" })],
          medications: [],
        }),
      ],
    });
    const res = await request.get("/fhir/Patient/patient-2000/$everything");
    expect(mockRun.mock.calls[0][0]).toMatch(
      /OPTIONAL MATCH \(p\)-\[:HAS_PROCEDURE\]->\(proc:/,
    );
    const ids = res.body.entry.map(
      (e: any) => `${e.resource.resourceType}/${e.resource.id}`,
    );
    expect(ids).toEqual([
      "Patient/patient-2000",
      "Condition/cond-1",
      "Procedure/proc-1",
    ]);
  });

  it("serves the ATC and EDQM codes the graph maps a prescription to (#1219)", async () => {
    mockRun
      .mockResolvedValueOnce({
        records: [
          record({
            p: node({ resourceId: "P1" }),
            encounters: [],
            conditions: [],
            observations: [],
            procedures: [],
            medications: [node({ resourceId: "mr-1", code: "314076" })],
          }),
        ],
      })
      .mockResolvedValueOnce({
        records: [
          record({
            sourceSystem: "http://www.nlm.nih.gov/research/umls/rxnorm",
            sourceCode: "314076",
            element: "code",
            system: "http://www.whocc.no/atc",
            code: "C09AA03",
            display: "lisinopril",
            version: "2026",
          }),
          record({
            sourceSystem: "http://www.nlm.nih.gov/research/umls/rxnorm",
            sourceCode: "314076",
            element: "form",
            system: "http://standardterms.edqm.eu",
            code: "10219000",
            display: "Tablet",
          }),
        ],
      });
    const res = await request.get("/fhir/Patient/P1/$everything");
    expect(res.status).toBe(200);
    // One lookup for the whole answer, right after the record query.
    expect(mockRun.mock.calls[1][0]).toMatch(/MATCH \(cm:CodeMapping/);
    expect(
      mockRun.mock.calls.filter((c) => /CodeMapping/.test(c[0])),
    ).toHaveLength(1);
    const med = res.body.entry.find(
      (e: any) => e.resource.resourceType === "MedicationRequest",
    ).resource.contained[0];
    expect(med.code.coding.map((c: any) => c.code)).toEqual([
      "314076",
      "C09AA03",
    ]);
    expect(med.form.coding[0]).toMatchObject({
      system: "http://standardterms.edqm.eu",
      code: "10219000",
    });
  });

  it("answers a record without the new resources as before", async () => {
    mockRun.mockResolvedValue({
      records: [
        record({
          p: node({ fhirId: "pat-001" }),
          encounters: [],
          conditions: [],
          observations: [],
          procedures: [],
          medications: [],
        }),
      ],
    });
    const res = await request.get("/fhir/Patient/pat-001/$everything");
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.entry[0].resource.resourceType).toBe("Patient");
  });
});

describe("GET /fhir/Observation (#876)", () => {
  beforeEach(() => {
    mockRun.mockReset();
  });

  it("answers observations with their subject, and each patient once as include", async () => {
    mockRun.mockResolvedValue({
      records: [
        record({
          p: node({ resourceId: "P1", gender: "female" }),
          o: node({ resourceId: "O1", display: "HbA1c", valueQuantity: 8.1 }),
        }),
        record({
          p: node({ resourceId: "P1", gender: "female" }),
          o: node({ resourceId: "O2", display: "Glucose" }),
        }),
        record({
          p: {
            labels: ["Patient", "OptedOut"],
            properties: { resourceId: "P2" },
          },
          o: node({ resourceId: "O3", display: "Weight" }),
        }),
      ],
    });

    const res = await request.get("/fhir/Observation?_count=10");

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/fhir\+json/);
    expect(res.body.total).toBe(2);
    const entries = res.body.entry as Array<{
      resource: Record<string, unknown>;
      search: { mode: string };
    }>;
    expect(
      entries.map((e) => [
        e.resource.resourceType,
        e.resource.id,
        e.search.mode,
      ]),
    ).toEqual([
      ["Observation", "O1", "match"],
      ["Observation", "O2", "match"],
      ["Patient", "P1", "include"],
    ]);
    expect(entries[0].resource.subject).toEqual({ reference: "Patient/P1" });
    // An opted-out person's observation is not served (Art. 71).
    expect(JSON.stringify(res.body)).not.toContain("O3");
  });

  it("narrows by code", async () => {
    mockRun.mockResolvedValue({ records: [] });

    await request.get("/fhir/Observation?code=4548-4");

    expect(mockRun.mock.calls[0][0]).toMatch(/all\(g IN \$code WHERE/);
    expect(mockRun.mock.calls[0][1]).toMatchObject({
      code: [[{ code: "4548-4", system: null, anySystem: true }]],
    });
  });
});
