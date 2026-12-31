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
 * GET /api/activity-report: the public activity report (Art. 59). Issue #206, M6.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/neo4j", () => ({
  runQuery: vi.fn(),
}));

import { runQuery } from "@/lib/neo4j";
import { requireAuth } from "@/lib/auth-guard";
import { GET } from "@/app/api/activity-report/route";

const mockRunQuery = vi.mocked(runQuery);

/** Answer each of the route's queries from the label it matches on. */
function graphAnswers() {
  mockRunQuery.mockImplementation(async (cypher: string) => {
    if (cypher.includes("'HDAB'")) {
      return [
        { name: "MedReg DE", did: "did:web:medreg.de:hdab", country: "DE" },
      ];
    }
    if (cypher.includes("AccessApplication")) {
      return [
        {
          applicationId: "app-lmc-irs-2026-001",
          applicant: "Limburg Medical Centre",
          applicantType: "CLINIC",
          purpose: "SCIENTIFIC_RESEARCH",
          submittedAt: "2026-02-01T08:30:00.000000000Z",
          permitId: "hdab-irs-lmc-2026-001",
          permitStatus: "APPROVED",
          decidedAt: "2026-02-20T11:00:00.000000000Z",
          revokedAt: null,
          revocationReason: null,
          datasetId: "dataset:synthea-fhir-r4-mvd",
          datasetTitle: "Synthea Synthetic FHIR R4 Patient Cohort",
          firstAccessAt: "2026-02-15T09:30:00.000000000Z",
        },
        {
          applicationId: "app-pharmaco-medreg-2026-002",
          applicant: "PharmaCo Research AG",
          applicantType: "CRO",
          purpose: "SCIENTIFIC_RESEARCH",
          submittedAt: "2026-09-01T09:00:00.000000000Z",
          permitId: null,
          permitStatus: null,
          decidedAt: null,
          revokedAt: null,
          revocationReason: null,
          datasetId: "dataset:synthea-fhir-r4-mvd",
          datasetTitle: "Synthea Synthetic FHIR R4 Patient Cohort",
          firstAccessAt: null,
        },
      ];
    }
    if (cypher.includes("HealthDataRequest")) {
      return [
        {
          requestId: "req-1",
          status: "PENDING",
          purpose: "STATISTICS",
          submittedAt: "2026-09-01T09:30:00Z",
        },
      ];
    }
    if (cypher.includes("TransferEvent")) {
      return [
        {
          consumer: "did:web:pharmaco.de:research",
          consumerName: "PharmaCo Research AG",
          events: 41,
          underPermit: 7,
          refused: 1,
          permits: 1,
        },
      ];
    }
    if (cypher.includes("DataQualityLabelCredential")) {
      return [
        {
          credentialId: "vc:data-quality-label:clinic-alphaklinik",
          datasetId: "dataset:synthea-fhir-r4-mvd",
          holder: "AlphaKlinik Berlin",
          completeness: 0.95,
          conformance: 0.92,
          timeliness: 0.98,
          coverage: "partial",
          assessmentDate: "2025-07-24",
          status: "active",
        },
      ];
    }
    if (cypher.includes("ResultCommunication")) {
      return [
        {
          resultId: "result-lmc-irs-2026-001-20260901",
          permitId: "hdab-irs-lmc-2026-001",
          applicant: "Limburg Medical Centre",
          kind: "PUBLICATION",
          title: "Readmission after cardiac surgery",
          url: "https://example.org/lmc/readmission",
          communicatedAt: "2026-09-01T10:00:00.000000000Z",
          onTime: true,
        },
      ];
    }
    if (cypher.includes("NonComplianceFinding")) {
      return [
        {
          findingId: "finding-1",
          party: "PharmaCo Research AG",
          measure: "FINE",
          note: "Late reporting",
          fineEur: 25000,
          closedAt: "2026-09-20T10:00:00.000000000Z",
        },
      ];
    }
    if (cypher.includes("OptOutRecord")) {
      // Art. 71 (#1032): one opt-out reversed a day later, one still open
      return [
        {
          optedOutAt: "2026-09-02T10:00:00.000000000Z",
          reversedAt: "2026-09-03T10:00:00.000000000Z",
        },
        { optedOutAt: "2026-09-04T10:00:00.000000000Z", reversedAt: null },
      ];
    }
    throw new Error(`unexpected query: ${cypher.slice(0, 60)}`);
  });
}

function req(query = "") {
  return new NextRequest(`http://localhost:3000/api/activity-report${query}`);
}

describe("GET /api/activity-report", () => {
  beforeEach(() => {
    mockRunQuery.mockReset();
    vi.mocked(requireAuth).mockClear();
  });

  it("asks for a session (ADR-044) and returns the eleven items with the period", async () => {
    graphAnswers();
    const res = await GET(req());
    const body = await res.json();

    expect(res.status).toBe(200);
    // Public until #404; every API route needs a session since (ADR-044).
    // The 401 itself is pinned in every-route-needs-a-session.test.ts.
    expect(requireAuth).toHaveBeenCalledWith();
    expect(Object.keys(body.items)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
      "f",
      "g",
      "h",
      "i",
      "j",
      "k",
    ]);
    expect(body.article).toContain("Art. 59(1)");
    expect(body.period.months).toBe(24);
    expect(body.accessBodies[0].name).toBe("MedReg DE");
    expect(body.items.a.applications).toBe(2);
    expect(body.items.a.permitsIssued).toBe(1);
    expect(body.items.a.pending).toBe(1);
    expect(body.items.a.healthDataRequests).toBe(1);
    expect(body.items.c.accessEvents).toBe(41);
    expect(body.items.h.averageDays).toBe(14);
    expect(body.items.i.total).toBe(1);
    expect(body.items.e).toMatchObject({
      requests: 3,
      optOuts: 2,
      reversals: 1,
      openAtEnd: 1,
    });
    expect(mockRunQuery).toHaveBeenCalledTimes(8);
  });

  it("reads a permit's first access in one subquery, so its transfers and audit events never multiply", async () => {
    graphAnswers();
    await GET(req());
    const applications = mockRunQuery.mock.calls.find(([c]) =>
      c.trimStart().startsWith("MATCH (app:AccessApplication)"),
    )?.[0];

    expect(applications).toBeDefined();
    // Two OPTIONAL MATCHes side by side gave a row for each pair: 8,000,000
    // for a permit with 1,000 transfers and 8,000 audit events, and the
    // report answered 502 on the hub (2026-12-29). The real query runs in
    // __tests__/unit/lib/activity-report.neo4j.test.ts.
    expect(applications).not.toMatch(/OPTIONAL MATCH \(\w+:DataTransfer\)/);
    expect(applications).not.toMatch(/OPTIONAL MATCH \(\w+:TransferEvent\)/);
    expect(applications).toMatch(
      /head\(COLLECT \{\s*MATCH \(x\)-\[:UNDER_PERMIT\]->\(permit\)/,
    );
  });

  it("passes the period to the access-event query and honours ?from and ?to", async () => {
    graphAnswers();
    const res = await GET(req("?from=2026-01-01&to=2026-06-30"));
    const body = await res.json();

    expect(body.period.from).toBe("2026-01-01T00:00:00.000Z");
    expect(body.period.to).toBe("2026-06-30T00:00:00.000Z");
    // The applications query also matches TransferEvent (its first-access
    // lookup, an OPTIONAL MATCH); the access-event query is the one that
    // starts with it.
    const accessCall = mockRunQuery.mock.calls.find(([c]) =>
      c.trimStart().startsWith("MATCH (te:TransferEvent)"),
    );
    expect(accessCall?.[1]).toEqual({
      from: "2026-01-01T00:00:00.000Z",
      to: "2026-06-30T00:00:00.000Z",
    });
    // The PharmaCo application of September falls outside this period.
    expect(body.items.a.applications).toBe(1);
  });

  it("renders Markdown on ?format=md", async () => {
    graphAnswers();
    const res = await GET(req("?format=md"));
    const text = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/markdown");
    expect(text).toContain("# Activity report of the health data access body");
    expect(text).toContain("## (a) ");
    expect(text).toContain("## (k) ");
    expect(text).toContain("- Applications received: 2");
  });

  it("exports a biennial period for DG SANTE's Assistant on ?format=biennial", async () => {
    graphAnswers();
    const res = await GET(req("?format=biennial&period=2025-2026"));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain(
      "biennial-report-2025-2026.json",
    );
    expect(res.headers.get("x-submission-window")).toBe(
      "2027-01-01/2027-06-30",
    );
    expect(body.reportingPeriod).toBe("2025-2026");
    expect(Object.keys(body.biennialReport)).toHaveLength(11);
    expect(body.biennialReport.overviewOfHealthData.dataAccess).toMatchObject({
      applicationsSubmitted: 2,
      permitsIssued: 1,
    });
    // The whole period, not the last 24 months.
    const access = mockRunQuery.mock.calls.find(([c]) =>
      c.trimStart().startsWith("MATCH (te:TransferEvent)"),
    );
    expect(access?.[1]).toMatchObject({
      from: "2025-01-01T00:00:00.000Z",
      to: "2026-12-31T23:59:59.999Z",
    });
  });

  it("refuses a period that is not a biennial block", async () => {
    graphAnswers();
    const res = await GET(req("?format=biennial&period=2026-2027"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("2025-2026");
  });

  it("answers 502 with the hub's summary when the graph is unreachable", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mockRunQuery.mockRejectedValue(new Error("Bolt down"));
    const res = await GET(req());
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(body.error).toBe("Neo4j unavailable");
    // The driver's message stays in the server log (ADR-137).
    expect(body.detail).toBe("the graph database could not be reached");
    expect(JSON.stringify(body)).not.toContain("Bolt down");
    expect(logged).toHaveBeenCalledWith(
      "%s:",
      "GET /api/activity-report",
      expect.objectContaining({ message: "Bolt down" }),
    );
    logged.mockRestore();
  });
});
