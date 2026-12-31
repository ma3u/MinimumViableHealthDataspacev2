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
 * What a caller is told when the graph or another service fails (ADR-137):
 * which side failed and its status, never the backend's own message.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  graphErrorSummary,
  isTimeout,
  serviceErrorSummary,
  ServiceAnswerError,
} from "@/lib/backend-error";
import { graphUnavailable } from "@/lib/graph-unavailable";
import { ArmError } from "@/lib/azure-arm";

const MARKER = "bolt://10.42.0.7:7687 MATCH (p:Patient)";

/** A graph driver error: a message and a code, as neo4j-driver throws them. */
function graphError(code: string): Error {
  return Object.assign(new Error(`${MARKER} failed`), { code });
}

function named(name: string): Error {
  const err = new Error(`${MARKER} timed out`);
  err.name = name;
  return err;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("graphErrorSummary", () => {
  it.each([
    ["ServiceUnavailable", "the graph database could not be reached"],
    ["SessionExpired", "the graph database could not be reached"],
    [
      "Neo.ClientError.Statement.SyntaxError",
      "the graph database could not answer the request",
    ],
    [
      "Neo.ClientError.Security.Unauthorized",
      "the graph database could not answer the request",
    ],
    [
      "Neo.ClientError.Transaction.TransactionTimedOutClientConfiguration",
      "the graph database did not answer in time",
    ],
  ])("says what failed for %s and nothing of the message", (code, summary) => {
    const answer = graphErrorSummary(graphError(code));
    expect(answer).toBe(summary);
    expect(answer).not.toContain("10.42.0.7");
  });

  it("calls a timeout signal a timeout", () => {
    expect(graphErrorSummary(named("TimeoutError"))).toBe(
      "the graph database did not answer in time",
    );
  });

  it("calls anything without a code unreachable, a string included", () => {
    expect(graphErrorSummary(new Error(MARKER))).toBe(
      "the graph database could not be reached",
    );
    expect(graphErrorSummary(MARKER)).toBe(
      "the graph database could not be reached",
    );
    expect(graphErrorSummary(undefined)).toBe(
      "the graph database could not be reached",
    );
  });
});

describe("serviceErrorSummary", () => {
  it("names the service and its status, not the upstream body", () => {
    const answer = serviceErrorSummary(
      "Azure",
      new ArmError(`ARM 409: ${MARKER}`, 409),
    );
    expect(answer).toBe("Azure answered 409");
  });

  it("says a service did not answer in time on a timeout or an abort", () => {
    expect(
      serviceErrorSummary("the query service", named("TimeoutError")),
    ).toBe("the query service did not answer in time");
    expect(serviceErrorSummary("the query service", named("AbortError"))).toBe(
      "the query service did not answer in time",
    );
  });

  it("says a failed fetch could not reach the service, without its host", () => {
    const fetchFailed = new TypeError(`fetch failed: connect ${MARKER}`);
    const answer = serviceErrorSummary("the query service", fetchFailed);
    expect(answer).toBe("the query service could not be reached");
  });

  it("ignores a status that is not an HTTP status", () => {
    const odd = Object.assign(new Error(MARKER), { status: "502" });
    expect(serviceErrorSummary("the issuer", odd)).toBe(
      "the issuer could not be reached",
    );
  });
});

describe("isTimeout", () => {
  it("is false for anything that is not an error", () => {
    expect(isTimeout("TimeoutError")).toBe(false);
    expect(isTimeout({ name: "TimeoutError" })).toBe(false);
  });

  it("finds a timeout an error of the hub's wraps as its cause", () => {
    // AuditUnavailableError wraps the fetch error it caught.
    const wrapped = new Error("audit trail unreachable", {
      cause: named("TimeoutError"),
    });
    expect(isTimeout(wrapped)).toBe(true);
    expect(serviceErrorSummary("the audit trail", wrapped)).toBe(
      "the audit trail did not answer in time",
    );
    expect(isTimeout(new Error("x", { cause: new Error("y") }))).toBe(false);
  });

  it("stops after a few causes, even on a cycle", () => {
    const a = new Error("a");
    const b = new Error("b", { cause: a });
    Object.assign(a, { cause: b });
    expect(isTimeout(a)).toBe(false);
  });
});

describe("ServiceAnswerError", () => {
  it("gives the caller the service's status and keeps its body for the log", () => {
    const err = new ServiceAnswerError(`Tenant Manager 409: ${MARKER}`, 409);
    expect(serviceErrorSummary("the Tenant Manager", err)).toBe(
      "the Tenant Manager answered 409",
    );
    expect(err.message).toContain(MARKER);
  });
});

describe("graphUnavailable", () => {
  it("answers 502 with the summary and logs the driver's message", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = graphUnavailable(
      graphError("ServiceUnavailable"),
      "GET /api/example",
    );
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toEqual({
      error: "Neo4j unavailable",
      detail: "the graph database could not be reached",
    });
    expect(JSON.stringify(body)).not.toContain("10.42.0.7");
    // The label is an argument, not part of the format string.
    expect(logged).toHaveBeenCalledWith(
      "%s:",
      "GET /api/example",
      expect.objectContaining({ message: `${MARKER} failed` }),
    );
  });
});
