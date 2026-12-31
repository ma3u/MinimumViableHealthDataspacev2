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
 * What a caller is told when a backend other than the connector fails
 * (ADR-137): which side failed and, when it answered, its status.
 *
 * Never the backend's own message: the graph driver's names the database's
 * address or quotes the query, a failed fetch names an internal host, and an
 * HTTP error carries the upstream body. The route writes that message to the
 * server log before it answers. The connector's errors go through
 * `connectorErrorSummary()` in lib/edc/caller-error.ts.
 */

/** The code the graph driver puts on its errors, or "". */
function graphCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "";
}

/** True for a request that ran out of time: a timeout signal, an abort, the graph's own limit. */
export function isTimeout(err: unknown): boolean {
  // An error the hub wraps around one (AuditUnavailableError) is one too.
  for (let e = err, hops = 0; e instanceof Error && hops < 4; hops++) {
    if (e.name === "TimeoutError" || e.name === "AbortError") return true;
    const code = graphCode(e);
    if (code.startsWith("Neo.ClientError.Transaction.TransactionTimedOut")) {
      return true;
    }
    e = e.cause;
  }
  return false;
}

/** The graph database: anything `runQuery()` from lib/neo4j.ts throws. */
export function graphErrorSummary(err: unknown): string {
  if (isTimeout(err)) return "the graph database did not answer in time";
  // A `Neo.` code is the database's own answer: it was reached and refused
  // the request (the query, a constraint, the hub's credentials). Anything
  // else, ServiceUnavailable and SessionExpired included, did not reach it.
  if (graphCode(err).startsWith("Neo.")) {
    return "the graph database could not answer the request";
  }
  return "the graph database could not be reached";
}

/**
 * A service answered with an error status. The status is for the caller,
 * the message, which may quote the answer's body, for the log.
 */
export class ServiceAnswerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ServiceAnswerError";
  }
}

/** The HTTP status a hub client puts on its error (ArmError, EdcApiError), if any. */
function statusOf(err: unknown): number | undefined {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 100 && status <= 599
    ? status
    : undefined;
}

/**
 * Any other service the hub calls: the neo4j-proxy, a workspace, the issuer,
 * the identity hub, Keycloak, Azure. `service` is the subject of the
 * sentence, for example "the query service".
 */
export function serviceErrorSummary(service: string, err: unknown): string {
  if (isTimeout(err)) return `${service} did not answer in time`;
  const status = statusOf(err);
  if (status) return `${service} answered ${status}`;
  return `${service} could not be reached`;
}
