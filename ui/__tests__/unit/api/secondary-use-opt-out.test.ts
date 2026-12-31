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
 * opted out of secondary use; care reads (operator, data holder) do not. An
 * app account is a real person's record: nobody but that person and the
 * operator reads it, a data holder and another patient neither (ADR-142).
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
import { GET as graph } from "@/app/api/graph/route";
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

  it("keep the opted-out persons for the data holder, not the app accounts", async () => {
    vi.mocked(getServerSession).mockResolvedValue(
      as(["EDC_USER_PARTICIPANT", "DATA_HOLDER"], "clinic"),
    );
    await analytics();
    for (const q of ran()) expect(q).not.toContain("OptedOut");
    expect(personQueries().length).toBeGreaterThan(3);
    for (const q of personQueries()) expect(q).toContain("&!OwnUseOnly");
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
    for (const q of ran()) expect(q).not.toMatch(/OptedOut|OwnUseOnly/);
  });

  it.each([["DATA_HOLDER"], ["EDC_USER_PARTICIPANT"]])(
    "holds no app account for %s (ADR-142)",
    async (role) => {
      vi.mocked(getServerSession).mockResolvedValue(as([role]));
      await patients(new Request("http://localhost/api/patient"));
      const list = ran().filter((q) => q.includes("Patient"));
      expect(list.length).toBeGreaterThan(0);
      for (const q of list) expect(q).toContain("(p:(Patient)&!OwnUseOnly)");
    },
  );
});

describe("one patient's timeline, read by the record's id", () => {
  const timeline = async (roles: string[], id = "KB-ABCDEFGH") => {
    vi.mocked(getServerSession).mockResolvedValue(as(roles));
    await patients(new Request(`http://localhost/api/patient?patientId=${id}`));
    return ran().find((q) => q.includes("HAS_OBSERVATION")) ?? "";
  };

  it("is empty for an app account, whoever knows its id, but for the operator", async () => {
    expect(await timeline(["DATA_HOLDER"])).toContain(
      "(p:(Patient)&!OwnUseOnly)",
    );
    mockRunQuery.mockClear();
    expect(await timeline(["DATA_USER"])).toContain(
      "(p:(Patient)&!OptedOut&!OwnUseOnly)",
    );
    mockRunQuery.mockClear();
    expect(await timeline(["EDC_ADMIN"])).toContain("(p:Patient)");
  });

  it("is the whole timeline for the person whose record it is", async () => {
    vi.mocked(getServerSession).mockResolvedValue(
      as(["PATIENT"], "kb-abcdefgh"),
    );
    mockRunQuery.mockResolvedValueOnce([{ id: "KB-ABCDEFGH" }]);
    const res = await patients(
      new Request("http://localhost/api/patient?patientId=KB-ABCDEFGH"),
    );
    expect(res.status).toBe(200);
    expect(mockRunQuery.mock.calls[0][1]).toEqual({ owned: "KB-ABCDEFGH" });
    expect(ran()[1]).toContain("(p:Patient)");
  });

  it("a patient's login that owns no record never falls back to an app account", async () => {
    vi.mocked(getServerSession).mockResolvedValue(as(["PATIENT"], "someone"));
    await patients(new Request("http://localhost/api/patient"));
    expect(ran()[0]).toContain("OR NOT p:OwnUseOnly");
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

  it("a node of someone who opted out is not there for research, and is for care", async () => {
    expect(await node(["DATA_USER"], "OptedOut")).toBe(404);
    expect(await node(["HDAB_AUTHORITY"], "OptedOut")).toBe(404);
    expect(await node(["DATA_HOLDER"], "OptedOut")).toBe(200);
    expect(await node(["DATA_USER"], "Embedded")).toBe(200);
  });

  it("a node of an app account is there for the operator only (ADR-142)", async () => {
    for (const role of [
      "DATA_USER",
      "HDAB_AUTHORITY",
      "TRUST_CENTER_OPERATOR",
      "DATA_HOLDER",
      "PATIENT",
      "EDC_USER_PARTICIPANT",
    ])
      expect(await node([role], "OwnUseOnly"), role).toBe(404);
    expect(await node(["EDC_ADMIN"], "OwnUseOnly")).toBe(200);
  });

  it("the neighbour query gets the labels to hide for the role", async () => {
    vi.mocked(getServerSession).mockResolvedValue(as(["DATA_USER"]));
    await graphExpand(get("expand?id=x"));
    vi.mocked(getServerSession).mockResolvedValue(as(["DATA_HOLDER"]));
    await graphExpand(get("expand?id=x"));
    vi.mocked(getServerSession).mockResolvedValue(as(["EDC_ADMIN"]));
    await graphExpand(get("expand?id=x"));
    const hidden = mockRunQuery.mock.calls.map((c) => c[1].hidden);
    expect(hidden).toEqual([
      ["OptedOut", "OwnUseOnly"],
      ["OptedOut", "OwnUseOnly"],
      ["OwnUseOnly"],
      ["OwnUseOnly"],
      [],
      [],
    ]);
    for (const q of ran()) expect(q).toContain("WHERE l IN $hidden");
  });

  it("no persona's graph holds a node of an app account, the operator's neither", async () => {
    vi.mocked(getServerSession).mockResolvedValue(as(["EDC_ADMIN"]));
    mockRunQuery.mockImplementation(async (q: string) =>
      /AS labels/.test(q)
        ? [
            { id: "1", labels: ["Patient", "OwnUseOnly"], name: "app" },
            { id: "2", labels: ["Patient"], name: "demo" },
          ]
        : [],
    );
    for (const persona of ["default", "patient", "hospital", "edc-admin"]) {
      const res = await graph(get(`?persona=${persona}`));
      const { nodes } = (await res.json()) as { nodes: { id: string }[] };
      expect(
        nodes.map((n) => n.id),
        persona,
      ).toEqual(["2"]);
    }
  });
});
