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
 * The data permit of a transfer, checked again before its data leaves
 * (ADR-137): the permit the start recorded must still hold, for the consumer
 * it was recorded for; another permit the consumer holds does not stand in.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/neo4j", () => ({
  runQuery: vi.fn(),
}));
// The connector's agreement, read for the provider of a transfer the hub has
// no record of.
const management = vi.fn();
vi.mock("@/lib/edc", () => ({
  edcClient: { management: (...a: unknown[]) => management(...a) },
}));
vi.mock("@/lib/edc/own-context", () => ({
  organisationActingAs: async () => "did:web:pharmaco.de:research",
}));
vi.mock("@/lib/dsp-audit", () => ({ recordDspEventAfter: vi.fn() }));

import type { AuthSession } from "@/lib/auth-guard";
import { runQuery } from "@/lib/neo4j";
import type { PermitRow } from "@/lib/permit-gate";
import {
  recheckTransferPermit,
  refuseWithoutPermit,
} from "@/lib/transfer-permit";

const mockRunQuery = vi.mocked(runQuery);
const NOW = new Date("2026-09-17T12:00:00Z");
const PHARMACO = "did:web:pharmaco.de:research";
const ALPHA = "did:web:alpha-klinik.de:participant";
const TP = "824277d3-90cf-4b96-8ad1-ea489ba34775";

function permit(over: Partial<PermitRow> = {}): PermitRow {
  return {
    permitId: "permit-app-1",
    status: "APPROVED",
    datasetId: "dataset:synthea-fhir-r4-mvd",
    datasetTitle: "Synthea Synthetic FHIR R4 Patient Cohort",
    validUntil: "2027-09-17T23:59:59Z",
    purpose: "SCIENTIFIC_RESEARCH",
    applicationId: "app-1",
    ...over,
  };
}

/**
 * The graph: what the start recorded, the consumer's permits, and the
 * datasets the transfer's asset releases (ADR-130).
 */
function graph(
  recorded: { consumerDid: string | null; permitId: string | null } | null,
  permits: PermitRow[],
  datasets: string[] = ["dataset:synthea-fhir-r4-mvd"],
) {
  mockRunQuery.mockImplementation((async (cypher: string) =>
    cypher.includes("DataTransfer")
      ? recorded
        ? [recorded]
        : []
      : cypher.includes("HAS_DISTRIBUTION")
        ? datasets.map((datasetId) => ({ datasetId }))
        : permits) as never);
}

const recheck = (consumerDid: string | null = PHARMACO, assetId = "a1") =>
  recheckTransferPermit({
    transferId: TP,
    consumerDid,
    assetId,
    now: NOW,
  });

describe("recheckTransferPermit", () => {
  beforeEach(() => {
    mockRunQuery.mockReset();
  });

  it("lets a transfer go on while the permit it started under is approved", async () => {
    graph({ consumerDid: PHARMACO, permitId: "permit-app-1" }, [permit()]);

    const r = await recheck();

    expect(r.allowed).toBe(true);
    expect(r.permitId).toBe("permit-app-1");
    expect(mockRunQuery.mock.calls[0][1]).toEqual({ transferId: TP });
  });

  it("stops it once that permit is revoked, though the consumer holds another", async () => {
    graph({ consumerDid: PHARMACO, permitId: "permit-app-1" }, [
      permit({ permitId: "permit-app-2", datasetId: "dataset:other" }),
      permit({
        status: "REVOKED",
        revokedAt: "2026-09-10T08:00:00Z",
        revocationReason: "purpose exceeded",
      }),
    ]);

    const r = await recheck();

    expect(r.allowed).toBe(false);
    expect(r.permitId).toBe("permit-app-1");
    expect(r.reason).toContain("revoked on 2026-09-10 (Art. 63(3))");
    expect(r.reason).toContain("purpose exceeded");
  });

  it("stops it once that permit has run out", async () => {
    graph({ consumerDid: PHARMACO, permitId: "permit-app-1" }, [
      permit({ validUntil: "2026-09-01T00:00:00Z" }),
      permit({ permitId: "permit-app-2" }),
    ]);

    const r = await recheck();

    expect(r.allowed).toBe(false);
    expect(r.reason).toBe("Data permit permit-app-1 expired on 2026-09-01.");
  });

  it("stops it when the permit is no longer approved for another reason", async () => {
    graph({ consumerDid: PHARMACO, permitId: "permit-app-1" }, [
      permit({ status: "SUSPENDED" }),
    ]);

    const r = await recheck();

    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("no longer approved");
  });

  it("refuses a consumer the transfer was not started for, without reading its permits", async () => {
    graph({ consumerDid: ALPHA, permitId: "permit-app-1" }, [permit()]);

    const r = await recheck(PHARMACO);

    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("for another consumer");
    expect(mockRunQuery).toHaveBeenCalledTimes(1);
  });

  it("refuses a permit the consumer does not hold", async () => {
    graph({ consumerDid: PHARMACO, permitId: "permit-app-9" }, [permit()]);

    const r = await recheck();

    expect(r.allowed).toBe(false);
    expect(r.permitId).toBe("permit-app-9");
    expect(r.reason).toContain("is not one");
  });

  it("gives a transfer the hub has no record of the check the start makes", async () => {
    graph(null, [permit()]);
    expect((await recheck()).allowed).toBe(true);

    graph(null, []);
    const none = await recheck();
    expect(none.allowed).toBe(false);
    expect(none.reason).toContain("holds no data permit");
  });

  it("holds a transfer the hub has no record of to the dataset its asset releases (ADR-130)", async () => {
    graph(null, [permit()], ["dataset:another-cohort"]);
    const other = await recheck();
    expect(other.allowed).toBe(false);
    expect(other.reason).toContain("none for dataset:another-cohort");

    graph(null, [permit()], []);
    const unlisted = await recheck();
    expect(unlisted.allowed).toBe(false);
    expect(unlisted.reason).toContain("not linked to a dataset");

    graph(null, [permit()]);
    const nameless = await recheck(PHARMACO, "");
    expect(nameless.allowed).toBe(false);
    expect(nameless.reason).toContain("names no asset");
  });

  it("refuses when the consumer is not known, without asking the graph", async () => {
    const r = await recheck(null);

    expect(r.allowed).toBe(false);
    expect(mockRunQuery).not.toHaveBeenCalled();
  });

  it("throws when the register cannot be read, so the caller refuses", async () => {
    mockRunQuery.mockRejectedValue(new Error("ServiceUnavailable"));

    await expect(recheck()).rejects.toThrow("ServiceUnavailable");
  });
});

/** The graph with the asset's links as the share page writes them (#1386). */
function linkedGraph(
  links: Array<{
    datasetId: string;
    linkedBy: string | null;
    providedBy?: string[];
  }>,
  recorded: { consumerDid: string; permitId: string } | null = null,
) {
  mockRunQuery.mockImplementation((async (cypher: string) =>
    cypher.includes("DataTransfer")
      ? recorded
        ? [recorded]
        : []
      : cypher.includes("HAS_DISTRIBUTION")
        ? links
        : [permit({ validUntil: "2099-12-31T23:59:59Z" })]) as never);
}

const SYNTHEA = "dataset:synthea-fhir-r4-mvd";
const ALPHA_CONNECTOR = "did:web:identityhub%3A7083:alpha-klinik";

describe("the provider of a transfer the hub has no record of (ADR-130)", () => {
  beforeEach(() => {
    mockRunQuery.mockReset();
  });

  const ask = (provider: () => Promise<string | null>) =>
    recheckTransferPermit({
      transferId: TP,
      consumerDid: PHARMACO,
      assetId: "a1",
      provider,
      now: NOW,
    });

  it("counts a holder's link for that holder's own offer, as the start does", async () => {
    linkedGraph([{ datasetId: SYNTHEA, linkedBy: ALPHA }]);
    const provider = vi.fn(async () => ALPHA_CONNECTOR);

    const r = await ask(provider);

    expect(provider).toHaveBeenCalledTimes(1);
    expect(r.allowed).toBe(true);
  });

  it("does not count it for another provider's offer, or when the agreement cannot be read", async () => {
    linkedGraph([{ datasetId: SYNTHEA, linkedBy: ALPHA }]);

    const other = await ask(async () => "did:web:identityhub%3A7083:lmc");
    expect(other.allowed).toBe(false);
    expect(other.reason).toContain("not linked to a dataset");

    expect((await ask(async () => null)).allowed).toBe(false);
  });

  it("finds the asset ambiguous when a holder's link stands beside a seeded one, as the start does", async () => {
    linkedGraph([
      { datasetId: SYNTHEA, linkedBy: null },
      { datasetId: "dataset:another-cohort", linkedBy: ALPHA },
    ]);

    const r = await ask(async () => ALPHA_CONNECTOR);

    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("several datasets");
  });

  it("tells two holders' seeded links on one asset apart by the provider, as the start does", async () => {
    linkedGraph([
      { datasetId: SYNTHEA, linkedBy: null, providedBy: [ALPHA] },
      {
        datasetId: "dataset:another-cohort",
        linkedBy: null,
        providedBy: ["did:web:lmc.nl:clinic"],
      },
    ]);
    const provider = vi.fn(async () => ALPHA_CONNECTOR);

    const r = await ask(provider);

    expect(provider).toHaveBeenCalledTimes(1);
    expect(r.allowed).toBe(true);
  });

  it("does not count a seeded link for an organisation it does not name", async () => {
    linkedGraph([
      {
        datasetId: SYNTHEA,
        linkedBy: null,
        providedBy: ["did:web:lmc.nl:clinic"],
      },
    ]);

    const r = await ask(async () => ALPHA_CONNECTOR);

    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("not linked to a dataset");
  });

  it("reads no agreement while no link names a holder or its organisations, or for a transfer the start recorded", async () => {
    const provider = vi.fn(async () => null);

    linkedGraph([{ datasetId: SYNTHEA, linkedBy: null }]);
    expect((await ask(provider)).allowed).toBe(true);

    linkedGraph([{ datasetId: SYNTHEA, linkedBy: ALPHA }], {
      consumerDid: PHARMACO,
      permitId: "permit-app-1",
    });
    expect((await ask(provider)).allowed).toBe(true);

    expect(provider).not.toHaveBeenCalled();
  });
});

describe("refuseWithoutPermit", () => {
  const session = {
    roles: ["DATA_USER"],
    email: "researcher@pharmaco.de",
  } as unknown as AuthSession;
  const req = new Request("http://localhost/api/transfers/tp/data");

  beforeEach(() => {
    mockRunQuery.mockReset();
    management.mockReset();
  });

  const refuse = (transfer: Record<string, unknown>) =>
    refuseWithoutPermit({
      req,
      session,
      participantId: "ctx-pharmaco",
      transferId: TP,
      transfer,
    });

  it("reads the provider from the transfer's agreement, which the connector names", async () => {
    linkedGraph([{ datasetId: SYNTHEA, linkedBy: ALPHA }]);
    management.mockResolvedValue({ providerId: ALPHA_CONNECTOR });

    expect(await refuse({ assetId: "a1", contractId: "agreement-1" })).toBe(
      null,
    );
    expect(management).toHaveBeenCalledWith(
      "/v5/participants/ctx-pharmaco/contractagreements/agreement-1",
    );
  });

  it("takes a provider the transfer names, and puts no agreement id that is not plain into a path", async () => {
    linkedGraph([{ datasetId: SYNTHEA, linkedBy: ALPHA }]);

    expect(
      await refuse({
        assetId: "a1",
        contractId: "agreement-1",
        counterPartyId: ALPHA_CONNECTOR,
      }),
    ).toBe(null);

    const refused = await refuse({ assetId: "a1", contractId: "../agreement" });
    expect(refused?.status).toBe(403);
    expect(management).not.toHaveBeenCalled();
  });

  it("refuses when the agreement cannot be read and only a holder's link names the asset", async () => {
    linkedGraph([{ datasetId: SYNTHEA, linkedBy: ALPHA }]);
    management.mockRejectedValue(new Error("connect ECONNREFUSED"));

    const refused = await refuse({ assetId: "a1", contractId: "agreement-1" });

    expect(refused?.status).toBe(403);
    expect((await refused?.json())?.reason).toContain(
      "not linked to a dataset",
    );
  });
});
