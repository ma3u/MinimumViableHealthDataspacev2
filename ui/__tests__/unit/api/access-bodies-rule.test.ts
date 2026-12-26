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
 * The information page (Art. 58) and the activity report (Art. 59) name the
 * same access bodies, also those a seed marks by DID only (#1074).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/neo4j", () => ({ runQuery: vi.fn() }));

import { runQuery } from "@/lib/neo4j";
import { IS_ACCESS_BODY } from "@/lib/access-bodies";
import { GET as information } from "@/app/api/information/route";
import { GET as activityReport } from "@/app/api/activity-report/route";

const mockRunQuery = vi.mocked(runQuery);

describe("who is an access body", () => {
  beforeEach(() => {
    mockRunQuery.mockReset();
    mockRunQuery.mockResolvedValue([]);
  });

  it.each([
    ["information", () => information()],
    [
      "activity-report",
      () =>
        activityReport(new NextRequest("http://localhost/api/activity-report")),
    ],
  ])("/api/%s asks with the shared rule", async (_name, call) => {
    await call();
    const queries = mockRunQuery.mock.calls.map(([cypher]) => cypher);
    expect(queries.some((q) => q.includes(IS_ACCESS_BODY))).toBe(true);
  });
});
