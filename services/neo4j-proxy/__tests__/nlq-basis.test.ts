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
 * The basis of an answer (#1581). Its figures are checked against a real
 * Neo4j in question-set.neo4j.test.ts; here is what needs no database.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { answerBasis, forgetBasis, recordKindsIn } from "../src/nlq/basis.js";

type Session = Parameters<typeof answerBasis>[0];

const COUNT =
  "MATCH (p:Patient)-[:HAS_CONDITION]->(c:Condition) RETURN count(p)";

function fakeSession(values: Record<string, unknown>) {
  const run = vi.fn(async (_cypher: string, _params?: unknown) => ({
    records: [{ get: (key: string) => values[key] }],
  }));
  return { session: { run } as unknown as Session, run };
}

const FIGURES = {
  persons: 40,
  records: 3000,
  coded: 2999,
  newest: "2026-12",
  imported: "2026-12-30",
  optedOut: 3,
  ownUse: 0,
  notRealised: 12,
};

beforeEach(() => forgetBasis());

describe("recordKindsIn", () => {
  it("names the labels a query reads, not its strings or relationships", () => {
    expect(
      recordKindsIn(
        "MATCH (p:Patient)-[:HAS_CONDITION]->(c) RETURN 'Observation', \"Procedure\" // Encounter",
      ),
    ).toEqual([]);
    expect(
      recordKindsIn("MATCH (n:((Condition|Procedure)&!NotRealised)) RETURN n"),
    ).toEqual(["Condition", "Procedure"]);
  });
});

describe("answerBasis", () => {
  it("rounds the coded share down, so 100 means every record", async () => {
    const { session } = fakeSession(FIGURES);
    await expect(
      answerBasis(session, COUNT, { federated: false }),
    ).resolves.toEqual({
      scope: "hub",
      records: [
        {
          kind: "Condition",
          newest: "2026-12",
          imported: "2026-12-30",
          codedPct: 99.9,
        },
      ],
      leftOut: { optedOut: "<5", ownUse: 0, notRealised: 12 },
    });
  });

  it("gives no figure on the records of fewer than five persons", async () => {
    const { session } = fakeSession({ ...FIGURES, persons: 4 });
    const basis = await answerBasis(session, COUNT, { federated: false });
    expect(basis).toMatchObject({
      records: [
        {
          kind: "Condition",
          newest: null,
          imported: null,
          codedPct: null,
          withheldBelow: 5,
        },
      ],
    });
  });

  it("counts without opted-out persons, app accounts and unrealised records", async () => {
    const { session, run } = fakeSession(FIGURES);
    await answerBasis(session, COUNT, { federated: false });
    expect(run.mock.calls[0][0]).toContain(
      "((Condition)&!NotRealised)&!OptedOut&!OwnUseOnly",
    );
  });

  it("says that a permit's exception includes who opted out", async () => {
    const { session } = fakeSession(FIGURES);
    const basis = await answerBasis(session, COUNT, {
      federated: false,
      scope: { art71Exception: true },
    });
    expect(basis).toMatchObject({ leftOut: { optedOut: null } });
  });

  it("reads the records of a kind once, and the opt-outs every time", async () => {
    const { session, run } = fakeSession(FIGURES);
    await answerBasis(session, COUNT, { federated: false });
    await answerBasis(session, COUNT, { federated: false });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("does not describe the hub for an answer from the workspaces", async () => {
    const { session, run } = fakeSession(FIGURES);
    await expect(
      answerBasis(session, COUNT, { federated: true }),
    ).resolves.toEqual({ scope: "workspaces" });
    expect(run).not.toHaveBeenCalled();
  });

  it("says when a query reads no patient records", async () => {
    const { session } = fakeSession(FIGURES);
    await expect(
      answerBasis(session, "MATCH (d:HealthDataset) RETURN d.title", {
        federated: false,
      }),
    ).resolves.toEqual({ scope: "none" });
  });

  it("leaves the basis out when it cannot be read", async () => {
    const session = {
      run: vi.fn().mockRejectedValue(new Error("down")),
    } as unknown as Session;
    await expect(
      answerBasis(session, COUNT, { federated: false }),
    ).resolves.toBeUndefined();
  });
});
