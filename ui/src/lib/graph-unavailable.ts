/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { NextResponse } from "next/server";
import { graphErrorSummary } from "@/lib/backend-error";

/**
 * The graph did not answer: 502 with the repository's `{ error, detail }`
 * shape. The detail is the hub's summary; the driver's message, which can
 * name the database's address or quote the query, goes to the log under
 * `where` (ADR-137).
 */
export function graphUnavailable(
  err: unknown,
  where = "Neo4j unavailable",
): NextResponse {
  console.error("%s:", where, err);
  return NextResponse.json(
    { error: "Neo4j unavailable", detail: graphErrorSummary(err) },
    { status: 502 },
  );
}
