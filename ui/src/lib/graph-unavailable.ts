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

/** The graph did not answer: 502 with the repository's `{ error }` shape. */
export function graphUnavailable(err: unknown): NextResponse {
  console.error("Neo4j unavailable:", err);
  return NextResponse.json(
    {
      error: "Neo4j unavailable",
      detail: err instanceof Error ? err.message : String(err),
    },
    { status: 502 },
  );
}
