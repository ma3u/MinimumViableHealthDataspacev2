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
 * Art. 71 (ADR-062): the UI's own research reads leave out the persons who
 * opted out of secondary use; care reads (operator, data holder) do not.
 *
 * The real requireAuth() runs against a mocked session per role.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { getServerSession } from "next-auth/next";

vi.unmock("@/lib/auth-guard");

const mockRunQuery = vi.fn();
vi.mock("@/lib/neo4j", () => ({
  runQuery: (...args: unknown[]) => mockRunQuery(...args),
}));
// The permit gate is pinned elsewhere; here it lets the data user through.
vi.mock("@/lib/permit-gate", () => ({
  gateSecondaryUse: vi.fn().mockResolvedValue({ allowed: true, check: null }),
}));

import { GET as analytics } from "@/app/api/analytics/route";
import { GET as patients } from "@/app/api/patient/route";
import { GET as graphNode } from "@/app/api/graph/node/route";
import { GET as graphExpand } from "@/app/api/graph/expand/route";
import { __resetCacheForTests } from "@/lib/server-cache";

type Session = Awaited<ReturnType<typeof getServerSession>>;
const as = (roles: string[], username = "someone") =>
  ({
    user: { id: username, name: username, email: `${username}@test.example` },
    roles,
    preferredUsername: username,
  }) as unknown as Session;

const ran = () => mockRunQuery.mock.calls.map((c) => String(c[0]));
const personQueries = () =>
  ran().filter((q) => /:\s*\(?\s*(Patient|OMOP)/.test(q));

beforeEach(() => {
  mockRunQuery.mockReset();
  mockRunQuery.mockResolvedValue([]);
  __resetCacheForTests();
});

describe("the OMOP analytics", () => {
  it("leave out the persons who opted out for a data user", async () => {
    vi.mocked(getServerSession).mockResolvedValue(
      as(["EDC_USER_PARTICIPANT", "DATA_USER"], "researcher"),
    );
    await analytics();
    expect(personQueries().length).toBeGreaterThan(3);
    for (const q of personQueries())
      expect(q).toContain("&!OptedOut&!OwnUseOnly");
  });

  it("leave out the persons who opted out for a patient (#951, J313)", async () => {
    vi.mocked(getServerSession).mockResolvedValue(
      as(["EDC_USER_PARTICIPANT", "PATIENT"], "patient1"),
    );
    const res = await analytics();
    expect(res.status).toBe(200);
    expect(personQueries().length).toBeGreaterThan(3);
    for (const q of personQueries())
      expect(q).toContain("&!OptedOut&!OwnUseOnly");
  });

  it("are the holder's own figures for the data holder", async () => {
    vi.mocked(getServerSession).mockResolvedValue(
      as(["EDC_USER_PARTICIPANT", "DATA_HOLDER"], "clinic"),
    );
    await analytics();
    for (const q of ran()) expect(q).not.toContain("OptedOut");
  });
});

describe("the patient list", () => {
  it("leaves out the persons who opted out for an access body", async () => {
    vi.mocked(getServerSession).mockResolvedValue(
      as(["EDC_USER_PARTICIPANT", "HDAB_AUTHORITY"], "regulator"),
    );
    await patients(new Request("http://localhost/api/patient"));
    const list = ran().filter((q) => q.includes("Patient"));
    expect(list.length).toBeGreaterThan(0);
    for (const q of list)
      expect(q).toContain("(p:(Patient)&!OptedOut&!OwnUseOnly)");
  });

  it("is the full list for the operator", async () => {
    vi.mocked(getServerSession).mockResolvedValue(as(["EDC_ADMIN"], "admin"));
    await patients(new Request("http://localhost/api/patient"));
    for (const q of ran()) expect(q).not.toContain("OptedOut");
  });
});

describe("the graph explorer's node and neighbours, read by id (ADR-133)", () => {
  const get = (path: string) =>
    new Request(`http://localhost/api/graph/${path}`);
  const node = async (roles: string[], label: string) => {
    vi.mocked(getServerSession).mockResolvedValue(as(roles));
    mockRunQuery.mockResolvedValue([
      { labels: ["Observation", label], props: { code: "718-7" } },
    ]);
    return (await graphNode(get("node?id=x"))).status;
  };

  it.each(["OptedOut", "OwnUseOnly"])(
    "a node marked %s is not there for research, and is for care",
    async (label) => {
      expect(await node(["DATA_USER"], label)).toBe(404);
      expect(await node(["HDAB_AUTHORITY"], label)).toBe(404);
      expect(await node(["DATA_HOLDER"], label)).toBe(200);
      expect(await node(["DATA_USER"], "Embedded")).toBe(200);
    },
  );

  it("the neighbour query gets the labels to hide for research only", async () => {
    vi.mocked(getServerSession).mockResolvedValue(as(["DATA_USER"]));
    await graphExpand(get("expand?id=x"));
    vi.mocked(getServerSession).mockResolvedValue(as(["DATA_HOLDER"]));
    await graphExpand(get("expand?id=x"));
    const hidden = mockRunQuery.mock.calls.map((c) => c[1].hidden);
    expect(hidden).toEqual([
      ["OptedOut", "OwnUseOnly"],
      ["OptedOut", "OwnUseOnly"],
      [],
      [],
    ]);
    for (const q of ran()) expect(q).toContain("WHERE l IN $hidden");
  });
});
