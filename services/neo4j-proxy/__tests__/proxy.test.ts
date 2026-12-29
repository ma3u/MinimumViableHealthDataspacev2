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
 * Integration tests for the Neo4j Query Proxy (services/neo4j-proxy)
 *
 * Uses Supertest to hit Express routes with a mocked Neo4j driver.
 */
import { readFileSync } from "node:fs";
import {
  describe,
  it,
  expect,
  vi,
  afterEach,
  beforeAll,
  beforeEach,
} from "vitest";

// Mock neo4j-driver BEFORE importing the app
const mockRun = vi.fn();
const mockClose = vi.fn();
const mockSession = { run: mockRun, close: mockClose };
const mockGetServerInfo = vi.fn().mockResolvedValue({ address: "mock:7687" });
const mockDriverClose = vi.fn();
const mockDriver = {
  session: vi.fn(() => mockSession),
  getServerInfo: mockGetServerInfo,
  close: mockDriverClose,
};

// These tests are about query logic; the audit trail has its own tests in
// audit-chain.test.ts. Every answer now waits for its audit record (fail
// closed, ADR-045), which this mock driver cannot write.
vi.mock("../src/audit-chain.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/audit-chain.js")>()),
  appendQueryAudit: vi.fn().mockResolvedValue({}),
}));

vi.mock("neo4j-driver", () => ({
  default: {
    driver: vi.fn(() => mockDriver),
    auth: {
      basic: vi.fn(),
    },
    int: vi.fn((n: number) => n),
    isInt: vi.fn(() => false),
  },
}));

// Import app and main AFTER mocking
const { app, main } = await import("../src/index.js");
import supertest from "supertest";

const request = supertest(app);

describe("Neo4j Proxy API", () => {
  // Initialize the driver by calling main() — this sets the module-level `driver`
  // The mock getServerInfo already resolves, so main() succeeds.
  // We mock app.listen to prevent actual port binding.
  beforeAll(async () => {
    vi.spyOn(app, "listen").mockImplementation((_port: any, cb?: any) => {
      if (cb) cb(); // trigger the callback without binding
      return { close: vi.fn() } as any;
    });
    await main();
  });

  beforeEach(() => {
    // Only clear mocks that are per-test; preserve driver setup
    mockRun.mockReset();
    mockGetServerInfo.mockReset();
  });

  // ── Health Check ─────────────────────────────────────────────────────────
  describe("GET /health", () => {
    it("should return 200 OK when Neo4j is reachable", async () => {
      mockGetServerInfo.mockResolvedValue({ address: "localhost:7687" });

      const res = await request.get("/health");

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        status: "ok",
        neo4j: "localhost:7687",
      });
    });

    it("should return 503 when Neo4j is unreachable", async () => {
      mockGetServerInfo.mockRejectedValue(new Error("Connection refused"));

      const res = await request.get("/health");

      expect(res.status).toBe(503);
      expect(res.body.status).toBe("error");
    });
  });

  // ── FHIR Patient ────────────────────────────────────────────────────────
  describe("GET /fhir/Patient", () => {
    it("should return a FHIR Bundle with patient entries", async () => {
      mockRun.mockResolvedValue({
        records: [
          {
            get: vi.fn((key: string) => {
              if (key === "p")
                return {
                  properties: {
                    fhirId: "pat-001",
                    firstName: "Alice",
                    lastName: "Smith",
                    gender: "female",
                  },
                };
            }),
          },
          {
            get: vi.fn((key: string) => {
              if (key === "p")
                return {
                  properties: {
                    fhirId: "pat-002",
                    firstName: "Bob",
                    lastName: "Jones",
                    gender: "male",
                  },
                };
            }),
          },
        ],
      });

      const res = await request
        .get("/fhir/Patient")
        .expect("Content-Type", /fhir\+json/);

      expect(res.status).toBe(200);
      expect(res.body.resourceType).toBe("Bundle");
      expect(res.body.type).toBe("searchset");
      expect(res.body.total).toBe(2);
      expect(res.body.entry).toHaveLength(2);
      // R4 Bundle.entry.fullUrl is absolute, under the facade's base (#1144).
      expect(res.body.entry[0].fullUrl).toMatch(
        /^http:\/\/[^/]+\/fhir\/Patient\/pat-001$/,
      );
      expect(res.body.entry[0].resource.resourceType).toBe("Patient");
      expect(res.body.entry[0].resource.name).toEqual([
        { text: "Alice Smith", family: "Smith", given: ["Alice"] },
      ]);
      expect(res.body.entry[0].resource).not.toHaveProperty("firstName");
    });

    it("should support _count query parameter", async () => {
      mockRun.mockResolvedValue({ records: [] });

      await request.get("/fhir/Patient?_count=5");

      expect(mockRun).toHaveBeenCalledWith(
        expect.stringContaining("LIMIT $limit"),
        expect.objectContaining({ limit: 5 }),
      );
    });

    it("should support gender filter", async () => {
      mockRun.mockResolvedValue({ records: [] });

      await request.get("/fhir/Patient?gender=female");

      expect(mockRun).toHaveBeenCalledWith(
        expect.stringContaining("all(g IN $gender WHERE"),
        expect.objectContaining({
          gender: [[{ code: "female", system: null, anySystem: true }]],
        }),
      );
    });

    it("should return empty bundle when no patients found", async () => {
      mockRun.mockResolvedValue({ records: [] });

      const res = await request.get("/fhir/Patient");

      expect(res.status).toBe(200);
      expect(res.body.total).toBe(0);
      expect(res.body.entry).toEqual([]);
    });
  });

  // ── OMOP Cohort ─────────────────────────────────────────────────────────
  describe("POST /omop/cohort", () => {
    it("should return cohort statistics grouped by concept", async () => {
      mockRun.mockResolvedValue({
        records: [
          {
            toObject: () => ({ group: "Diabetes", count: 42 }),
            get: vi.fn((key: string) => {
              if (key === "group") return "Diabetes";
              if (key === "count") return 42;
            }),
            keys: ["group", "count"],
          },
        ],
      });

      const res = await request
        .post("/omop/cohort")
        .send({ groupBy: "concept" });

      expect(res.status).toBe(200);
    });

    it("should support gender grouping", async () => {
      mockRun.mockResolvedValue({ records: [] });

      await request.post("/omop/cohort").send({ groupBy: "gender" });

      expect(mockRun).toHaveBeenCalledWith(
        expect.stringMatching(
          /CASE p\.genderConceptId\s+WHEN 8507 THEN 'male'\s+WHEN 8532 THEN 'female'\s+ELSE 'unknown'/,
        ),
        expect.any(Object),
      );
      // No writer sets it, so grouping by it put everyone in one null group.
      expect(mockRun).not.toHaveBeenCalledWith(
        expect.stringContaining("genderSourceValue"),
        expect.any(Object),
      );
    });
  });

  // ── OMOP person timeline (ADR-098) ──────────────────────────────────────
  describe("GET /omop/person/:id/timeline", () => {
    const event = {
      type: "OMOPMeasurement",
      id: 492964230173955,
      date: "2024-09-12",
      name: "HbA1c",
      conceptId: 0,
      sourceValue: "4548-4",
      valueAsNumber: 6.4,
      unit: "%",
    };
    const record = (values: Record<string, unknown>) => ({
      get: (key: string) => values[key],
      keys: Object.keys(values),
    });

    it("finds the person by personId and reads only its OMOP rows", async () => {
      mockRun.mockResolvedValue({
        records: [
          record({
            personId: 2933907311533648,
            yearOfBirth: 1971,
            genderConceptId: 8532,
            events: [event],
          }),
        ],
      });

      const res = await request.get("/omop/person/2933907311533648/timeline");

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        person: {
          personId: 2933907311533648,
          yearOfBirth: 1971,
          genderConceptId: 8532,
        },
        timeline: [event],
      });
      const [cypher, params] = mockRun.mock.calls[0];
      expect(cypher).toContain(
        "(p:(OMOPPerson)&!OptedOut&!OwnUseOnly {personId: $personId})",
      );
      expect(cypher).toContain(
        "|OMOPProcedureOccurrence)&!OptedOut&!OwnUseOnly",
      );
      expect(cypher).not.toMatch(
        /Patient|personSourceValue|MAPS_TO_OMOP_PERSON/,
      );
      expect(params).toEqual({ personId: "2933907311533648" });
    });

    it("refuses an id that is not an OMOP personId", async () => {
      const res = await request.get("/omop/person/omop-person-P1/timeline");

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/personId/);
      expect(mockRun).not.toHaveBeenCalled();
    });

    it("answers 404 for a person who is not there or opted out", async () => {
      mockRun.mockResolvedValue({ records: [] });

      const res = await request.get("/omop/person/12/timeline");

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "OMOP Person 12 not found" });
    });
  });

  // ── Catalog Datasets ────────────────────────────────────────────────────
  describe("GET /catalog/datasets", () => {
    it("should return HealthDCAT-AP datasets as JSON-LD", async () => {
      mockRun.mockResolvedValue({
        records: [
          {
            get: vi.fn((key: string) => {
              switch (key) {
                case "ds":
                  return {
                    datasetId: "ds-001",
                    title: "FHIR Cohort Alpha",
                    description: "Test dataset",
                    license: "CC-BY-4.0",
                  };
                case "distributions":
                  return [];
                case "publisher":
                  return { name: "SPE-1" };
                default:
                  return null;
              }
            }),
          },
        ],
      });

      const res = await request.get("/catalog/datasets");

      expect(res.status).toBe(200);
      expect(res.body["@context"].healthdcatap).toBe(
        "https://data.health.europa.eu/healthdcat-ap/ns/health/",
      );
      expect(res.body["dcat:dataset"][0]["dct:identifier"]).toBe("ds-001");
    });
  });

  // ── Metadata quality (hdeu-mqa-evaluator, ADR-118) ──────────────────────
  describe("GET /catalog/quality", () => {
    const dataset = {
      get: vi.fn((key: string) => {
        switch (key) {
          case "ds":
            return {
              datasetId: "ds-001",
              title: "FHIR Cohort Alpha",
              description: "Test dataset",
            };
          case "distributions":
            return [];
          default:
            return null;
        }
      }),
    };
    const assessment = JSON.parse(
      readFileSync(
        new URL("./fixtures/mqa-assessment.json", import.meta.url),
        "utf8",
      ),
    );

    afterEach(() => {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    });

    it("says no evaluator is configured rather than inventing a score", async () => {
      vi.stubEnv("MQA_EVALUATOR_URL", "");
      const res = await request.get("/catalog/quality");
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ available: false, datasets: [] });
      expect(res.body.reason).toContain("MQA_EVALUATOR_URL");
    });

    it("passes on the evaluator's score with the top three improvements", async () => {
      vi.stubEnv("MQA_EVALUATOR_URL", "http://mqa-test-1:8080");
      mockRun.mockResolvedValue({ records: [dataset] });
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(
          new Response(JSON.stringify(assessment), { status: 200 }),
        );

      const res = await request.get("/catalog/quality");

      expect(res.status).toBe(200);
      expect(res.body.available).toBe(true);
      expect(res.body.methodology.version).toBe("1.0");
      const [d] = res.body.datasets;
      expect(d.id).toBe("ds-001");
      expect(d.aliases).toContain("ds-001");
      expect(d.display).toBe(assessment.final.display);
      expect(d.rating).toBe(assessment.final.rating);
      expect(d.improvements).toHaveLength(3);
      expect(d.improvementsTotal).toBe(assessment.improvements.length);
      const [url] = fetchSpy.mock.calls[0] as unknown as [string];
      expect(url).toMatch(/^http:\/\/mqa-test-1:8080\/evaluations\?dataset=/);
    });

    it("gives one dataset every improvement", async () => {
      vi.stubEnv("MQA_EVALUATOR_URL", "http://mqa-test-2:8080");
      mockRun.mockResolvedValue({ records: [dataset] });
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify(assessment), { status: 200 }),
      );

      const res = await request.get("/catalog/datasets/ds-001/quality");

      expect(res.status).toBe(200);
      expect(res.body.improvements).toHaveLength(
        assessment.improvements.length,
      );
      expect(res.body.preconditions.met).toBe(true);
    });

    it("answers 404 for a dataset the catalogue does not hold", async () => {
      mockRun.mockResolvedValue({ records: [] });
      const res = await request.get("/catalog/datasets/nope/quality");
      expect(res.status).toBe(404);
      expect(res.body.error).toContain("nope");
    });
  });

  // ── NLQ Templates ──────────────────────────────────────────────────────
  describe("GET /nlq/templates", () => {
    it("should return available query templates", async () => {
      const res = await request.get("/nlq/templates");

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty("templates");
      expect(Array.isArray(res.body.templates)).toBe(true);
      expect(res.body.templates.length).toBeGreaterThan(0);
      expect(res.body.templates[0]).toHaveProperty("name");
      expect(res.body.templates[0]).toHaveProperty("description");
      expect(res.body).toHaveProperty("llmAvailable");
    });
  });

  // ── NLQ Template Matching (Tier 1) ────────────────────────────────────
  describe("POST /nlq — template matching", () => {
    it("should match 'how many patients' to patient_count template", async () => {
      const record = {
        keys: ["patientCount"],
        get: vi.fn((key: string) => (key === "patientCount" ? 174 : null)),
      };
      // forEach used by keys iteration in the handler
      record.keys.forEach = Array.prototype.forEach.bind(record.keys);
      mockRun.mockResolvedValue({ records: [record] });

      const res = await request
        .post("/nlq")
        .send({ question: "How many patients are in the database?" });

      expect(res.status).toBe(200);
      expect(res.body.method).toBe("template");
      expect(res.body.templateName).toBe("patient_count");
      expect(res.body.results).toBeDefined();
      expect(res.body.totalRows).toBeGreaterThanOrEqual(0);
    });

    it("should match 'top conditions' to top_conditions template", async () => {
      const record = {
        keys: ["condition", "patients"],
        get: vi.fn((key: string) => {
          if (key === "condition") return "Hypertension";
          if (key === "patients") return 42;
          return null;
        }),
      };
      record.keys.forEach = Array.prototype.forEach.bind(record.keys);
      mockRun.mockResolvedValue({ records: [record] });

      const res = await request
        .post("/nlq")
        .send({ question: "What are the top 5 conditions?" });

      expect(res.status).toBe(200);
      expect(res.body.method).toBe("template");
      expect(res.body.templateName).toBe("top_conditions");
    });

    it("should match 'patients by gender' template", async () => {
      const record = {
        keys: ["gender", "count"],
        get: vi.fn((key: string) => {
          if (key === "gender") return "female";
          if (key === "count") return 80;
          return null;
        }),
      };
      record.keys.forEach = Array.prototype.forEach.bind(record.keys);
      mockRun.mockResolvedValue({ records: [record] });

      const res = await request
        .post("/nlq")
        .send({ question: "Show me patients by gender" });

      expect(res.status).toBe(200);
      expect(res.body.method).toBe("template");
      expect(res.body.templateName).toBe("patient_by_gender");
    });

    it("should return 400 when question is missing", async () => {
      const res = await request.post("/nlq").send({});

      expect(res.status).toBe(400);
      expect(res.body.error).toContain("Missing");
    });

    it("should return method=none when no template matches and no LLM configured", async () => {
      // No fulltext indexes in mock, no LLM configured
      mockRun.mockRejectedValue(new Error("no such index"));

      const res = await request
        .post("/nlq")
        .send({ question: "xyzzy foobar nonsense" });

      expect(res.status).toBe(200);
      expect(res.body.method).toBe("none");
      expect(res.body.availableTemplates).toBeDefined();
    });
  });

  // ── NLQ Write Guard (Safety) ──────────────────────────────────────────
  describe("POST /nlq — write guard", () => {
    it("should return structured error on query execution failure", async () => {
      // Force template match but execution failure
      mockRun.mockRejectedValue(
        new Error("Neo.ClientError.Statement.SyntaxError"),
      );

      const res = await request
        .post("/nlq")
        .send({ question: "How many patients are in the database?" });

      expect(res.status).toBe(200);
      expect(res.body.error).toBeDefined();
      expect(res.body.results).toEqual([]);
      expect(res.body.totalRows).toBe(0);
      expect(res.body.method).toBeDefined();
    });
  });

  // ── NLQ Response Structure ────────────────────────────────────────────
  describe("POST /nlq — response structure", () => {
    it("should always include question, cypher, method, results, totalRows", async () => {
      const record = {
        keys: ["patientCount"],
        get: vi.fn(() => 100),
      };
      record.keys.forEach = Array.prototype.forEach.bind(record.keys);
      mockRun.mockResolvedValue({ records: [record] });

      const res = await request
        .post("/nlq")
        .send({ question: "How many patients?" });

      expect(res.status).toBe(200);
      const body = res.body;
      expect(body).toHaveProperty("question");
      expect(body).toHaveProperty("cypher");
      expect(body).toHaveProperty("method");
      expect(body).toHaveProperty("results");
      expect(body).toHaveProperty("totalRows");
      expect(typeof body.question).toBe("string");
      expect(typeof body.cypher).toBe("string");
      expect(Array.isArray(body.results)).toBe(true);
    });

    it("should include odrlEnforced field in response", async () => {
      const record = {
        keys: ["patientCount"],
        get: vi.fn(() => 50),
      };
      record.keys.forEach = Array.prototype.forEach.bind(record.keys);
      mockRun.mockResolvedValue({ records: [record] });

      const res = await request
        .post("/nlq")
        .send({ question: "How many patients?" });

      expect(res.body).toHaveProperty("odrlEnforced");
    });
  });

  // ── Rate Limiting ─────────────────────────────────────────────────────
  describe("Rate limiting", () => {
    it("should include rate limit headers", async () => {
      mockGetServerInfo.mockResolvedValue({ address: "localhost:7687" });

      const res = await request.get("/health");

      // express-rate-limit standardHeaders returns these
      expect(res.headers).toHaveProperty("ratelimit-limit");
    });
  });
});
