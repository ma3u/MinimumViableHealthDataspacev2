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
 * A route that fails answers in the hub's words; what the backend said goes to
 * the server log (ADR-137). The graph driver's message names the database's
 * address or quotes the query, a failed fetch names an internal host, so each
 * backend here fails with a marker, and the marker must reach the log and
 * never the answer.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/neo4j", () => ({
  runQuery: vi.fn(),
}));

import { runQuery } from "@/lib/neo4j";
import {
  AuditUnavailableError,
  auditUnavailableResponse,
} from "@/lib/dsp-audit";
import { stepErrorDetail } from "@/lib/edc/provision";
import { EdcApiError } from "@/lib/edc/client";

const mockRunQuery = vi.mocked(runQuery);

const MARKER = "10.77.0.9:7687 MATCH (p:Patient) RETURN p.name";

/** What neo4j-driver throws when the database cannot be reached. */
function driverError(): Error {
  return Object.assign(new Error(`Failed to connect to server at ${MARKER}`), {
    code: "ServiceUnavailable",
  });
}

/** What fetch throws when the proxy or a service cannot be reached. */
function fetchFailed(): TypeError {
  return new TypeError(`fetch failed: connect ECONNREFUSED ${MARKER}`);
}

const get = (path: string) => new NextRequest(`http://localhost${path}`);
const post = (path: string, body: unknown) =>
  new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

let logged: ReturnType<typeof vi.spyOn>;

/** Everything the route wrote to console.error, as one string. */
function log(): string {
  return logged.mock.calls
    .flat()
    .map((a: unknown) =>
      a instanceof Error
        ? `${a.message} ${String(a.cause ?? "")}`
        : typeof a === "object" && a !== null
          ? JSON.stringify(a)
          : String(a),
    )
    .join(" ");
}

beforeEach(() => {
  mockRunQuery.mockReset();
  mockRunQuery.mockRejectedValue(driverError());
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(fetchFailed()));
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Call = () => Promise<Response>;

/** Routes whose graph reads fail: 502 and the graph's summary. */
const GRAPH: [string, Call][] = [
  [
    "GET /api/activity-report",
    async () =>
      (await import("@/app/api/activity-report/route")).GET(
        get("/api/activity-report"),
      ),
  ],
  [
    "GET /api/information",
    async () => (await import("@/app/api/information/route")).GET(),
  ],
  [
    "GET /api/admin/audit/retention",
    async () => (await import("@/app/api/admin/audit/retention/route")).GET(),
  ],
  [
    "GET /api/admin/audit",
    async () =>
      (await import("@/app/api/admin/audit/route")).GET(
        get("/api/admin/audit"),
      ),
  ],
  [
    "GET /api/compliance/results",
    async () => (await import("@/app/api/compliance/results/route")).GET(),
  ],
  [
    "GET /api/compliance/requests",
    async () => (await import("@/app/api/compliance/requests/route")).GET(),
  ],
  [
    "GET /api/permits",
    async () => (await import("@/app/api/permits/route")).GET(),
  ],
  [
    "GET /api/graph",
    async () => (await import("@/app/api/graph/route")).GET(get("/api/graph")),
  ],
  [
    "GET /api/overview",
    async () =>
      (await import("@/app/api/overview/route")).GET(get("/api/overview")),
  ],
  [
    "GET /api/patient/opt-out",
    async () =>
      (await import("@/app/api/patient/opt-out/route")).GET(
        get("/api/patient/opt-out?patientId=P1"),
      ),
  ],
  [
    "GET /api/patient/observations",
    async () =>
      (await import("@/app/api/patient/observations/route")).GET(
        get("/api/patient/observations?patientId=P1"),
      ),
  ],
  [
    "GET /api/patient/documents",
    async () =>
      (await import("@/app/api/patient/documents/route")).GET(
        get("/api/patient/documents?patientId=P1"),
      ),
  ],
];

/** Routes whose proxy or service call fails: 502 and the service's summary. */
const SERVICES: [string, string, Call][] = [
  [
    "GET /api/catalog/quality",
    "the catalogue service could not be reached",
    async () =>
      (await import("@/app/api/catalog/quality/route")).GET(
        get("/api/catalog/quality"),
      ),
  ],
  [
    "GET /api/catalog/jsonld",
    "the catalogue service could not be reached",
    async () =>
      (await import("@/app/api/catalog/jsonld/route")).GET(
        get("/api/catalog/jsonld"),
      ),
  ],
  [
    "POST /api/nlq",
    "the query service could not be reached",
    async () =>
      (await import("@/app/api/nlq/route")).POST(
        post("/api/nlq", { question: "How many patients have diabetes?" }),
      ),
  ],
  [
    "GET /api/nlq",
    "the query service could not be reached",
    async () => (await import("@/app/api/nlq/route")).GET(),
  ],
  [
    "GET /api/nlq/backend",
    "the query service could not be reached",
    async () => (await import("@/app/api/nlq/backend/route")).GET(),
  ],
  [
    "GET /api/federated",
    "the query service could not be reached",
    async () =>
      (await import("@/app/api/federated/route")).GET(get("/api/federated")),
  ],
  [
    "GET /api/spe-imports/staged",
    "the workspaces could not be reached",
    async () => (await import("@/app/api/spe-imports/staged/route")).GET(),
  ],
];

describe("a failed graph read answers in the hub's words", () => {
  it.each(GRAPH)("%s", async (_route, call) => {
    const res = await call();
    const text = await res.text();

    expect(res.status).toBe(502);
    expect(text).toContain("the graph database could not be reached");
    expect(text).not.toContain("10.77.0.9");
    expect(text).not.toContain("MATCH");
    expect(log()).toContain(MARKER);
  });
});

describe("a failed service call answers in the hub's words", () => {
  it.each(SERVICES)("%s", async (_route, summary, call) => {
    const res = await call();
    const text = await res.text();

    expect(res.status).toBe(502);
    expect(text).toContain(summary);
    expect(text).not.toContain("10.77.0.9");
    expect(log()).toContain(MARKER);
  });
});

describe("the TCK's own checks", () => {
  it("report the summary for the proxy and the graph, not their messages", async () => {
    const { GET } = await import("@/app/api/compliance/tck/route");
    const res = await GET();
    const text = await res.text();

    expect(text).toContain("neo4j-proxy could not be reached");
    expect(text).toContain("the graph database could not be reached");
    expect(text).not.toContain("10.77.0.9");
    expect(log()).toContain(MARKER);
  });
});

describe("shared answers", () => {
  it("an unwritten audit record answers 503 with the audit trail's status", async () => {
    const res = auditUnavailableResponse(
      new AuditUnavailableError(
        `audit trail unreachable: ${MARKER}`,
        undefined,
        {
          cause: fetchFailed(),
        },
      ),
    );
    const body = await res.json();
    expect(res.status).toBe(503);
    expect(body.detail).toBe("the audit trail could not be reached");
    expect(JSON.stringify(body)).not.toContain("10.77.0.9");
    expect(log()).toContain(MARKER);

    const answered = auditUnavailableResponse(
      new AuditUnavailableError("audit trail answered 500", 500),
    );
    expect((await answered.json()).detail).toBe("the audit trail answered 500");
  });

  it("a failed provisioning step keeps the hub's own sentence and drops the connector's", () => {
    expect(
      stepErrorDetail(
        "siglet signing key (Vault transit)",
        new Error("Vault answered 403 creating participant-ctx-1"),
      ),
    ).toBe("Vault answered 403 creating participant-ctx-1");

    const connector = new EdcApiError(
      `EDC API error: POST /v5/participants failed: 409 Conflict ${MARKER}`,
      409,
    );
    expect(stepErrorDetail("control plane context", connector)).toBe(
      "the service answered 409",
    );
    expect(stepErrorDetail("issuer holder", fetchFailed())).toBe(
      "the service could not be reached",
    );
    expect(log()).toContain(MARKER);
  });
});
