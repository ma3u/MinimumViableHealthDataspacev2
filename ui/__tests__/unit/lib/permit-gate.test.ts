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
 * The data permit gate (Regulation (EU) 2025/327, Art. 61(1) and 68).
 * Issue #206, M3.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/neo4j", () => ({
  runQuery: vi.fn(),
}));

import { runQuery } from "@/lib/neo4j";
import {
  checkPermit,
  didFromCounterParty,
  gateSecondaryUse,
  needsPermit,
  personIsNamed,
  recordPermittedTransfer,
  type PermitRow,
} from "@/lib/permit-gate";

const mockRunQuery = vi.mocked(runQuery);
const NOW = new Date("2026-09-17T12:00:00Z");
const PHARMACO = "did:web:pharmaco.de:research";
const SYNTHEA = "dataset:synthea-fhir-r4-mvd";

function permit(over: Partial<PermitRow> = {}): PermitRow {
  return {
    permitId: "permit-app-1",
    status: "APPROVED",
    datasetId: SYNTHEA,
    datasetTitle: "Synthea Synthetic FHIR R4 Patient Cohort",
    validUntil: "2027-09-17T23:59:59Z",
    purpose: "SCIENTIFIC_RESEARCH",
    applicationId: "app-1",
    ...over,
  };
}

/** The graph: these permits, and these datasets for each asset (ADR-130). */
function graph(permits: PermitRow[], links: Record<string, string[]> = {}) {
  mockRunQuery.mockImplementation((async (
    cypher: string,
    params?: Record<string, unknown>,
  ) =>
    cypher.includes("assetIds")
      ? (links[String(params?.assetId)] ?? []).map((datasetId) => ({
          datasetId,
        }))
      : permits) as never);
}

// Braces matter in these hooks: mockReset() returns the mock, and vitest 4
// runs a function a hook returns as the test's teardown. A bare arrow hook
// therefore called runQuery() after every test, which is harmless until a
// test gives it a throwing implementation.
describe("checkPermit", () => {
  beforeEach(() => {
    mockRunQuery.mockReset();
  });

  it("refuses when the consumer cannot be identified, without asking the graph", async () => {
    const r = await checkPermit({ consumerDid: null, now: NOW });
    expect(r.allowed).toBe(false);
    expect(r.article).toContain("Art. 61(1)");
    expect(mockRunQuery).not.toHaveBeenCalled();
  });

  it("refuses a consumer no access body has decided on", async () => {
    mockRunQuery.mockResolvedValue([]);
    const r = await checkPermit({ consumerDid: PHARMACO, now: NOW });
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("holds no data permit");
    expect(mockRunQuery.mock.calls[0][1]).toEqual({ consumerDid: PHARMACO });
  });

  it("refuses when the only decision is a refusal", async () => {
    mockRunQuery.mockResolvedValue([
      permit({ status: "REJECTED", permitId: "permit-app-1" }),
    ]);
    const r = await checkPermit({ consumerDid: PHARMACO, now: NOW });
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("refused");
    expect(r.permitId).toBe("permit-app-1");
  });

  it("refuses a revoked permit and says when and why (Art. 63(3))", async () => {
    mockRunQuery.mockResolvedValue([
      permit({
        status: "REVOKED",
        revokedAt: "2026-09-18T05:20:00Z",
        revocationReason: "Output left the SPE with direct identifiers.",
      }),
    ]);
    const r = await checkPermit({ consumerDid: PHARMACO, now: NOW });
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("revoked on 2026-09-18");
    expect(r.reason).toContain("Art. 63(3)");
    expect(r.reason).toContain("direct identifiers");
  });

  it("names the revoked permit for the dataset even when other permits stand", async () => {
    mockRunQuery.mockResolvedValue([
      permit({ permitId: "permit-other", datasetId: "dataset:other" }),
      permit({
        permitId: "permit-j41",
        datasetId: "dataset:journey41-x",
        status: "REVOKED",
        revokedAt: "2026-09-18T05:20:00Z",
        revocationReason: "Output left the SPE.",
      }),
    ]);
    const r = await checkPermit({
      consumerDid: PHARMACO,
      datasetId: "dataset:journey41-x",
      now: NOW,
    });
    expect(r.allowed).toBe(false);
    expect(r.permitId).toBe("permit-j41");
    expect(r.reason).toContain("revoked on 2026-09-18 (Art. 63(3))");
  });

  it("refuses an expired permit", async () => {
    mockRunQuery.mockResolvedValue([
      permit({ validUntil: "2026-01-01T00:00:00Z" }),
    ]);
    const r = await checkPermit({ consumerDid: PHARMACO, now: NOW });
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("expired on 2026-01-01");
  });

  it("allows a valid permit for the named dataset", async () => {
    mockRunQuery.mockResolvedValue([permit()]);
    const r = await checkPermit({
      consumerDid: PHARMACO,
      datasetId: SYNTHEA,
      now: NOW,
    });
    expect(r.allowed).toBe(true);
    expect(r.permitId).toBe("permit-app-1");
    expect(r.datasetMatched).toBe(true);
    expect(r.validUntil).toBe("2027-09-17T23:59:59Z");
  });

  it("refuses when the named dataset is not the one the permit grants", async () => {
    mockRunQuery.mockResolvedValue([permit()]);
    const r = await checkPermit({
      consumerDid: PHARMACO,
      datasetId: "dataset:omop-cdm-v54-analytics",
      now: NOW,
    });
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("none for dataset:omop-cdm-v54-analytics");
  });

  const OMOP = "dataset:omop-cdm-v54-analytics";
  const OMOP_PERMIT = permit({ permitId: "permit-omop", datasetId: OMOP });

  it("refuses an asset whose dataset no permit covers, though another permit is valid (ADR-130)", async () => {
    graph([OMOP_PERMIT], { "fhir-cohort-bundle": [SYNTHEA] });
    // Naming a dataset the consumer does hold a permit for changes nothing.
    for (const datasetId of [undefined, OMOP]) {
      const r = await checkPermit({
        consumerDid: PHARMACO,
        assetId: "fhir-cohort-bundle",
        datasetId,
        now: NOW,
      });
      expect(r).toMatchObject({ allowed: false, datasetId: SYNTHEA });
      expect(r.reason).toContain(`none for ${SYNTHEA}`);
    }
  });

  it("chooses the permit for the asset's dataset", async () => {
    graph([OMOP_PERMIT, permit({ permitId: "permit-synthea" })], {
      "fhir-cohort-bundle": [SYNTHEA],
    });
    const r = await checkPermit({
      consumerDid: PHARMACO,
      assetId: "fhir-cohort-bundle",
      now: NOW,
    });
    expect(r).toMatchObject({
      allowed: true,
      permitId: "permit-synthea",
      datasetId: SYNTHEA,
      datasetMatched: true,
    });
  });

  it("names the revoked permit for the asset's dataset", async () => {
    graph(
      [
        OMOP_PERMIT,
        permit({
          permitId: "permit-synthea",
          status: "REVOKED",
          revokedAt: "2026-09-16T08:00:00Z",
        }),
      ],
      { "fhir-cohort-bundle": [SYNTHEA] },
    );
    const r = await checkPermit({
      consumerDid: PHARMACO,
      assetId: "fhir-cohort-bundle",
      now: NOW,
    });
    expect(r).toMatchObject({ allowed: false, permitId: "permit-synthea" });
    expect(r.reason).toContain("revoked on 2026-09-16 (Art. 63(3))");
  });

  it("refuses an asset linked to no dataset, to several, or not named", async () => {
    graph([permit()], { "two-datasets": [SYNTHEA, OMOP] });
    for (const [assetId, why] of [
      ["synthea-fhir-r4", "not linked to a dataset"],
      ["two-datasets", "linked to several datasets"],
      ["", "names no asset"],
    ]) {
      const r = await checkPermit({
        consumerDid: PHARMACO,
        assetId,
        datasetId: SYNTHEA,
        now: NOW,
      });
      expect(r.allowed, assetId).toBe(false);
      expect(r.reason).toContain(why);
    }
  });

  it("counts a link a holder made only for that holder's offers", async () => {
    const ALPHA = "did:web:alpha-klinik.de:participant";
    mockRunQuery.mockImplementation((async (cypher: string) =>
      cypher.includes("assetIds")
        ? [{ datasetId: SYNTHEA, linkedBy: ALPHA }]
        : [permit()]) as never);
    const check = (provider: string | null | undefined) =>
      checkPermit({
        consumerDid: PHARMACO,
        assetId: "cohort-2026",
        provider,
        now: NOW,
      });

    expect(
      await check("did:web:identityhub%3A7083:alpha-klinik"),
    ).toMatchObject({ allowed: true, datasetId: SYNTHEA });
    // Another holder's asset of the same id, or a provider nobody knows.
    for (const provider of [
      "did:web:identityhub%3A7083:lmc",
      null,
      undefined,
    ]) {
      const r = await check(provider);
      expect(r.allowed, String(provider)).toBe(false);
      expect(r.reason).toContain("not linked to a dataset");
    }
  });

  it("counts a seeded link for the organisations it names", async () => {
    let providedBy: string[] | null = ["did:web:alpha-klinik.de:participant"];
    mockRunQuery.mockImplementation((async (cypher: string) =>
      cypher.includes("assetIds")
        ? [{ datasetId: SYNTHEA, linkedBy: null, providedBy }]
        : [permit()]) as never);
    const allowed = async (provider: string | null) =>
      (
        await checkPermit({
          consumerDid: PHARMACO,
          assetId: "fhir-cohort-bundle",
          provider,
          now: NOW,
        })
      ).allowed;

    expect(await allowed("did:web:identityhub%3A7083:alpha-klinik")).toBe(true);
    expect(await allowed("did:web:identityhub%3A7083:lmc")).toBe(false);
    // The demo's own agreements name no provider.
    expect(await allowed(null)).toBe(true);
    // A graph seeded before the property existed.
    providedBy = null;
    expect(await allowed("did:web:identityhub%3A7083:lmc")).toBe(true);
  });

  it("lets the catalogue's metadata pass under any valid permit, and says so", async () => {
    graph([permit()]);
    for (const assetId of [
      "healthdcatap-catalog",
      "federated-healthdcatap-catalog",
    ]) {
      const r = await checkPermit({ consumerDid: PHARMACO, assetId, now: NOW });
      expect(r).toMatchObject({ allowed: true, datasetMatched: false });
      expect(r.reason).toContain("metadata");
    }
    graph([]);
    const r = await checkPermit({
      consumerDid: PHARMACO,
      assetId: "healthdcatap-catalog",
      now: NOW,
    });
    expect(r.allowed).toBe(false);
  });

  it("holds an asset that has a dataset's id to a permit for that dataset (ADR-128)", async () => {
    const assetId = "dataset:alphaklinik-openehr-cdr";
    mockRunQuery.mockResolvedValue([permit()]);
    // Naming a dataset the consumer does hold a permit for changes nothing.
    for (const datasetId of [undefined, SYNTHEA]) {
      const r = await checkPermit({
        consumerDid: PHARMACO,
        assetId,
        datasetId,
        now: NOW,
      });
      expect(r.allowed).toBe(false);
      expect(r.reason).toContain(`none for ${assetId}`);
    }
    mockRunQuery.mockResolvedValue([permit({ datasetId: assetId })]);
    const r = await checkPermit({ consumerDid: PHARMACO, assetId, now: NOW });
    expect(r).toMatchObject({ allowed: true, datasetMatched: true });
  });

  it("reads Neo4j's nine fractional digits", async () => {
    mockRunQuery.mockResolvedValue([
      permit({ validUntil: "2027-09-17T23:59:59.000000000Z" }),
    ]);
    const r = await checkPermit({ consumerDid: PHARMACO, now: NOW });
    expect(r.allowed).toBe(true);
  });
});

describe("didFromCounterParty", () => {
  it("maps an EDC-V identity to the participant's DID", () => {
    expect(didFromCounterParty("did:web:identityhub%3A7083:pharmaco")).toBe(
      PHARMACO,
    );
  });
  it("keeps a plain did:web", () => {
    expect(didFromCounterParty("did:web:lmc.nl:clinic")).toBe(
      "did:web:lmc.nl:clinic",
    );
  });
  it("returns null for nothing recognisable", () => {
    expect(didFromCounterParty("ctx-1")).toBeNull();
    expect(didFromCounterParty(undefined)).toBeNull();
  });
});

describe("recordPermittedTransfer", () => {
  beforeEach(() => {
    mockRunQuery.mockReset();
  });

  it("writes the transfer with its permit into the audit graph", async () => {
    mockRunQuery.mockResolvedValue([]);
    await recordPermittedTransfer({
      transferId: "demo-transfer:x",
      contractId: "demo-agreement:x",
      assetId: "fhir-cohort-bundle",
      consumerDid: PHARMACO,
      permitId: "permit-app-1",
      datasetId: SYNTHEA,
      demo: true,
    });
    const [cypher, params] = mockRunQuery.mock.calls[0];
    expect(cypher).toContain("MERGE (t:DataTransfer {id: $transferId})");
    expect(cypher).toContain("UNDER_PERMIT");
    expect(params).toMatchObject({ permitId: "permit-app-1", demo: true });
    // Draft SPE act Art. 16(4) (#1236): kept until one year after the
    // permit ends, at most five years.
    expect(cypher).toContain("permit.validUntil");
    expect(cypher).toContain("duration({years: 5})");
  });

  it("never throws: an audit write must not undo a transfer", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockRunQuery.mockImplementation(async () => {
      throw new Error("Neo4j unavailable");
    });
    let outcome = "resolved";
    try {
      await recordPermittedTransfer({
        transferId: "t",
        contractId: "c",
        assetId: "a",
        consumerDid: PHARMACO,
        permitId: "p",
        datasetId: null,
        demo: false,
      });
    } catch (e) {
      outcome = `rejected: ${(e as Error).message}`;
    }
    expect(outcome).toBe("resolved");
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe("needsPermit", () => {
  it("applies Art. 61(1) to a data user", () => {
    expect(needsPermit(["EDC_USER_PARTICIPANT", "DATA_USER"])).toBe(true);
  });

  it("exempts holders, the access body, the trust centre and the operator", () => {
    expect(needsPermit(["DATA_HOLDER"])).toBe(false);
    expect(needsPermit(["HDAB_AUTHORITY"])).toBe(false);
    expect(needsPermit(["TRUST_CENTER_OPERATOR"])).toBe(false);
    expect(needsPermit(["EDC_ADMIN", "DATA_USER"])).toBe(false);
    expect(needsPermit([])).toBe(false);
  });
});

describe("gateSecondaryUse (issue #206, M3)", () => {
  beforeEach(() => {
    mockRunQuery.mockReset();
  });

  it("refuses a data user without a permit, naming the article", async () => {
    mockRunQuery.mockResolvedValue([]);
    const g = await gateSecondaryUse({
      consumerDid: PHARMACO,
      roles: ["DATA_USER"],
      what: "query",
      now: NOW,
    });
    expect(g.allowed).toBe(false);
    if (g.allowed) return;
    expect(g.status).toBe(403);
    expect(g.body.error).toBe("No data permit covers this query");
    expect(g.body.reason).toContain("holds no data permit");
    expect(g.body.article).toContain("Art. 61(1)");
    expect(g.body.odrlEnforced).toBe(true);
  });

  it("refuses after the access body revoked the permit for the dataset", async () => {
    mockRunQuery.mockResolvedValue([
      permit({
        status: "REVOKED",
        revokedAt: "2026-09-16T08:00:00Z",
        revocationReason: "Output left the SPE with identifiers.",
      }),
    ]);
    const g = await gateSecondaryUse({
      consumerDid: PHARMACO,
      roles: ["DATA_USER"],
      datasetId: SYNTHEA,
      what: "query",
      now: NOW,
    });
    expect(g.allowed).toBe(false);
    if (g.allowed) return;
    expect(g.body.reason).toContain("revoked on 2026-09-16 (Art. 63(3))");
    expect(g.body.permitId).toBe("permit-app-1");
  });

  it("lets a permitted data user through with the audit headers", async () => {
    mockRunQuery.mockResolvedValue([permit()]);
    const g = await gateSecondaryUse({
      consumerDid: PHARMACO,
      roles: ["DATA_USER"],
      datasetId: SYNTHEA,
      what: "analysis",
      now: NOW,
    });
    expect(g.allowed).toBe(true);
    if (!g.allowed) return;
    expect(g.check?.permitId).toBe("permit-app-1");
    expect(g.check?.datasetMatched).toBe(true);
    expect(g.headers).toEqual({
      "X-Permit": "permit-app-1",
      "X-Dataset": SYNTHEA,
      "X-Purpose": "SCIENTIFIC_RESEARCH",
    });
  });

  it("answers 503 when the register cannot be read", async () => {
    mockRunQuery.mockRejectedValue(new Error("Bolt down"));
    const g = await gateSecondaryUse({
      consumerDid: PHARMACO,
      roles: ["DATA_USER"],
      what: "query",
    });
    expect(g.allowed).toBe(false);
    if (g.allowed) return;
    expect(g.status).toBe(503);
    expect(g.body.error).toContain("register is unreachable");
    expect(g.body.reason).toBe("Bolt down");
  });

  it("passes an exempt caller and still attaches the permit it holds", async () => {
    mockRunQuery.mockResolvedValue([permit()]);
    const g = await gateSecondaryUse({
      consumerDid: "did:web:alpha-klinik.de:participant",
      roles: ["DATA_HOLDER"],
      what: "query",
    });
    expect(g.allowed).toBe(true);
    if (!g.allowed) return;
    expect(g.check).toBeNull();
    expect(g.headers["X-Permit"]).toBe("permit-app-1");
  });

  it("passes an exempt caller even when the register is down", async () => {
    mockRunQuery.mockRejectedValue(new Error("Bolt down"));
    const g = await gateSecondaryUse({
      consumerDid: "did:web:medreg.de:hdab",
      roles: ["HDAB_AUTHORITY"],
      what: "query",
    });
    expect(g.allowed).toBe(true);
    if (!g.allowed) return;
    expect(g.headers).toEqual({});
  });
});

describe("the persons a permit names (#1236, draft SPE act Art. 5(3))", () => {
  beforeEach(() => {
    mockRunQuery.mockReset();
  });
  const NAMED =
    "Dr A. Weber, principal investigator; Research Analyst (researcher@pharmaco.de)";

  it("finds a person by e-mail or login as a whole word", () => {
    expect(personIsNamed(NAMED, { email: "researcher@pharmaco.de" })).toBe(
      true,
    );
    expect(personIsNamed(NAMED, { email: "RESEARCHER@pharmaco.de" })).toBe(
      true,
    );
    expect(personIsNamed(NAMED, { email: "other@pharmaco.de" })).toBe(false);
    expect(personIsNamed(NAMED, { email: "searcher@pharmaco.de" })).toBe(false);
    expect(
      personIsNamed("researcher, analyst", { username: "researcher" }),
    ).toBe(true);
    expect(personIsNamed(null, { email: "researcher@pharmaco.de" })).toBe(
      false,
    );
  });

  it("lets a named data user through", async () => {
    mockRunQuery.mockResolvedValue([permit({ namedPersons: NAMED })]);
    const g = await gateSecondaryUse({
      consumerDid: PHARMACO,
      roles: ["DATA_USER"],
      what: "query",
      person: { email: "researcher@pharmaco.de" },
      now: NOW,
    });
    expect(g.allowed).toBe(true);
  });

  it("refuses a data user of the same organisation who is not named", async () => {
    mockRunQuery.mockResolvedValue([permit({ namedPersons: NAMED })]);
    const g = await gateSecondaryUse({
      consumerDid: PHARMACO,
      roles: ["DATA_USER"],
      what: "query",
      person: { email: "intern@pharmaco.de" },
      now: NOW,
    });
    expect(g.allowed).toBe(false);
    if (!g.allowed) {
      expect(g.status).toBe(403);
      expect(g.body.error).toContain("not one of the persons named");
      expect(g.body.article).toContain("Art. 67(2)(a)");
    }
  });

  it("chooses the permit that names the person when the organisation holds several", async () => {
    mockRunQuery.mockResolvedValue([
      permit({ permitId: "p-other", namedPersons: "Dr. K. Berger" }),
      permit({ permitId: "p-mine", namedPersons: NAMED }),
    ]);
    const g = await gateSecondaryUse({
      consumerDid: PHARMACO,
      roles: ["DATA_USER"],
      what: "query",
      person: { email: "researcher@pharmaco.de" },
      now: NOW,
    });
    expect(g.allowed).toBe(true);
    if (g.allowed) expect(g.check?.permitId).toBe("p-mine");
  });

  it("refuses everyone under a permit that names no person", async () => {
    mockRunQuery.mockResolvedValue([permit({ namedPersons: null })]);
    const g = await gateSecondaryUse({
      consumerDid: PHARMACO,
      roles: ["DATA_USER"],
      what: "query",
      person: { email: "researcher@pharmaco.de" },
      now: NOW,
    });
    expect(g.allowed).toBe(false);
    if (!g.allowed) expect(g.body.reason).toContain("names no person");
  });

  it("does not ask an exempt role to be named", async () => {
    mockRunQuery.mockResolvedValue([]);
    const g = await gateSecondaryUse({
      consumerDid: PHARMACO,
      roles: ["HDAB_AUTHORITY"],
      what: "query",
      person: { email: "regulator@health-dataspace.local" },
      now: NOW,
    });
    expect(g.allowed).toBe(true);
  });
});
