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
 * GET /api/agreements/reusable: the agreement a consumer may use for an offer
 * instead of negotiating again, or why its newest one may not (#1451).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/edc", () => ({
  edcClient: { management: vi.fn() },
  EDC_CONTEXT: "https://w3id.org/edc/connector/management/v2",
}));

vi.mock("@/lib/edc/context-lookup", () => ({
  identityOfContext: vi.fn(),
}));

vi.mock("@/lib/permit-gate", () => ({
  checkPermit: vi.fn(),
  didFromCounterParty: (id?: string) =>
    id && id.includes("pharmaco") ? "did:web:pharmaco.de:research" : null,
}));

import { edcClient } from "@/lib/edc";
import { identityOfContext } from "@/lib/edc/context-lookup";
import { requireAuth } from "@/lib/auth-guard";
import { checkPermit, type PermitCheck } from "@/lib/permit-gate";
import { recordDemo } from "@/lib/demo-records";
import { __resetSharedStateForTests } from "@/lib/shared-state";
import { termsFingerprint } from "@/lib/agreement-reuse";
import { GET } from "@/app/api/agreements/reusable/route";

const mockManagement = vi.mocked(edcClient.management);
const mockIdentity = vi.mocked(identityOfContext);
const mockCheckPermit = vi.mocked(checkPermit);
const mockRequireAuth = vi.mocked(requireAuth);

const DAY = 24 * 60 * 60 * 1000;
const PROVIDER = "did:web:identityhub%3A7083:alpha-klinik";
const CONSUMER = "did:web:identityhub%3A7083:pharmaco";
const ADDRESS =
  "http://controlplane:8082/api/dsp/ctx-alpha/http-dsp-profile-2025-1";

const TERMS = {
  permission: [
    {
      action: "use",
      constraint: [
        {
          leftOperand: "https://w3id.org/ehds/purpose",
          operator: "isAnyOf",
          rightOperand: ["EHDS Art. 53(1)(e) - scientific research"],
        },
        {
          leftOperand: "inForceDate",
          operator: "lteq",
          rightOperand: "contractAgreement+365d",
        },
      ],
    },
  ],
};

function agreement(id: string, signedDaysAgo: number) {
  return {
    "@id": id,
    "@type": "ContractAgreement",
    assetId: "fhir-patient-search",
    providerId: PROVIDER,
    consumerId: CONSUMER,
    contractSigningDate: Math.floor((Date.now() - signedDaysAgo * DAY) / 1000),
    policy: { "@type": "Agreement", ...TERMS, target: "fhir-patient-search" },
    retired: false,
  };
}

function permit(issuedDaysAgo: number | null): PermitCheck {
  return {
    allowed: true,
    consumerDid: "did:web:pharmaco.de:research",
    permitId: "hdab-medreg-pharmaco-2026-001",
    datasetId: "dataset:omop-cdm-v54-analytics",
    datasetMatched: false,
    validUntil: "2028-12-31T23:59:59Z",
    purpose: "SCIENTIFIC_RESEARCH",
    issuedAt:
      issuedDaysAgo === null
        ? null
        : new Date(Date.now() - issuedDaysAgo * DAY).toISOString(),
    reason: "Covered by data permit hdab-medreg-pharmaco-2026-001.",
    article: "Regulation (EU) 2025/327, Art. 61(1) and Art. 68",
  };
}

/** The connector: these agreements, and each one's negotiation state. */
function connector(agreements: unknown[], states: Record<string, string> = {}) {
  mockManagement.mockImplementation(async (path: string) => {
    if (path.endsWith("/contractagreements/request")) return agreements;
    const m = /contractagreements\/([^/]+)\/negotiation$/.exec(path);
    if (m) {
      const id = decodeURIComponent(m[1]);
      return {
        "@id": `neg-of-${id}`,
        state: states[id] ?? "FINALIZED",
        counterPartyAddress: ADDRESS,
      };
    }
    throw new Error(`unexpected call ${path}`);
  });
}

function get(query: Record<string, string>) {
  const q = new URLSearchParams(query);
  return GET(
    new NextRequest(`http://localhost:3000/api/agreements/reusable?${q}`),
  );
}

const QUERY = {
  participantId: "ctx-pharmaco",
  assetId: "fhir-patient-search",
  providerDid: PROVIDER,
};

const RESEARCHER = {
  session: {
    user: {
      id: "researcher",
      name: "Researcher",
      email: "researcher@pharmaco.de",
    },
    roles: ["EDC_USER_PARTICIPANT", "DATA_USER"],
    accessToken: "",
  },
};

describe("GET /api/agreements/reusable", () => {
  beforeEach(() => {
    mockManagement.mockReset();
    mockIdentity.mockReset();
    mockCheckPermit.mockReset();
    __resetSharedStateForTests();
    mockIdentity.mockResolvedValue(CONSUMER);
    mockCheckPermit.mockResolvedValue(permit(300));
  });

  it("answers 400 without the offer it is asked about", async () => {
    for (const missing of ["participantId", "assetId", "providerDid"]) {
      const q: Record<string, string> = { ...QUERY };
      delete q[missing];
      const res = await get(q);
      expect(res.status, missing).toBe(400);
      expect((await res.json()).error).toMatch(/required/);
    }
    expect(mockManagement).not.toHaveBeenCalled();
  });

  it("answers 400 for ids it will not put in a connector path", async () => {
    const bad: Record<string, string>[] = [
      { participantId: "../ctx" },
      { assetId: "a b" },
      { providerDid: "alpha-klinik" },
      { providerId: "ctx/alpha" },
      { offerTerms: "not-a-fingerprint" },
    ];
    for (const b of bad) {
      const res = await get({ ...QUERY, ...b });
      expect(res.status, JSON.stringify(b)).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
    expect(mockManagement).not.toHaveBeenCalled();
  });

  it("offers the newest agreement whose negotiation is FINALIZED", async () => {
    connector([agreement("agr-new", 30), agreement("agr-old", 90)]);
    const res = await get(QUERY);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.declined).toBeNull();
    expect(body.reusable).toMatchObject({
      agreementId: "agr-new",
      negotiationId: "neg-of-agr-new",
      assetId: "fhir-patient-search",
      providerId: PROVIDER,
      consumerId: CONSUMER,
      counterPartyAddress: ADDRESS,
      source: "controlplane",
      permit: {
        permitId: "hdab-medreg-pharmaco-2026-001",
        purpose: "SCIENTIFIC_RESEARCH",
      },
    });
    // The standard policies' year, from the signing date.
    const signed = Date.parse(body.reusable.signedAt);
    expect(Date.parse(body.reusable.validUntil)).toBe(signed + 365 * DAY);

    // One query, filtered at the connector, newest first.
    const [path, method, query] = mockManagement.mock.calls[0];
    expect(path).toBe(
      "/v5/participants/ctx-pharmaco/contractagreements/request",
    );
    expect(method).toBe("POST");
    expect(query).toMatchObject({
      "@type": "QuerySpec",
      sortField: "contractSigningDate",
      sortOrder: "DESC",
      filterExpression: [
        {
          "@type": "Criterion",
          operandLeft: "assetId",
          operator: "=",
          operandRight: "fhir-patient-search",
        },
        {
          "@type": "Criterion",
          operandLeft: "providerId",
          operator: "=",
          operandRight: PROVIDER,
        },
      ],
    });
    // The permit of the participant context that holds the agreement, as
    // POST /api/transfers checks it.
    expect(mockCheckPermit).toHaveBeenCalledWith({
      consumerDid: "did:web:pharmaco.de:research",
      assetId: "fhir-patient-search",
      provider: PROVIDER,
    });
  });

  it("checks a data user's own permit", async () => {
    mockRequireAuth.mockResolvedValueOnce(RESEARCHER);
    connector([agreement("agr-new", 30)]);
    await get(QUERY);
    // Asked once, whether the context is PharmaCo's (ADR-129); the permit is
    // then the session's own organisation's.
    expect(mockIdentity).toHaveBeenCalledTimes(1);
    expect(mockCheckPermit).toHaveBeenCalledWith({
      consumerDid: "did:web:pharmaco.de:research",
      assetId: "fhir-patient-search",
      provider: PROVIDER,
    });
  });

  it("negotiates anew when the permit was issued after the agreement", async () => {
    mockCheckPermit.mockResolvedValue(permit(10));
    connector([agreement("agr-new", 30)]);
    const body = await (await get(QUERY)).json();
    expect(body.reusable).toBeNull();
    expect(body.declined).toMatchObject({
      agreementId: "agr-new",
      code: "permit-newer",
      permitId: "hdab-medreg-pharmaco-2026-001",
    });
    // Nothing to confirm: the rules refused it before the connector was asked.
    expect(
      mockManagement.mock.calls.filter(([p]) => p.endsWith("/negotiation")),
    ).toHaveLength(0);
  });

  it("negotiates anew when no permit covers the request", async () => {
    mockCheckPermit.mockResolvedValue({
      ...permit(300),
      allowed: false,
      permitId: null,
      reason: "did:web:pharmaco.de:research holds no data permit.",
    });
    connector([agreement("agr-new", 30)]);
    const body = await (await get(QUERY)).json();
    expect(body.reusable).toBeNull();
    expect(body.declined.code).toBe("no-permit");
  });

  it("says so when the permit register does not answer", async () => {
    mockCheckPermit.mockRejectedValue(
      new Error("Failed to connect to server at 10.0.0.7:7687"),
    );
    connector([agreement("agr-new", 30)]);
    const body = await (await get(QUERY)).json();
    expect(body.reusable).toBeNull();
    expect(body.declined.code).toBe("permit-unknown");
    // The register's summary; the driver's message stays in the log (ADR-137).
    expect(body.declined.reason).toContain(
      "the graph database could not be reached",
    );
    expect(JSON.stringify(body)).not.toContain("10.0.0.7");
  });

  it("passes over an agreement whose negotiation is not FINALIZED", async () => {
    connector([agreement("agr-new", 30), agreement("agr-old", 90)], {
      "agr-new": "TERMINATED",
    });
    const body = await (await get(QUERY)).json();
    expect(body.reusable.agreementId).toBe("agr-old");
    expect(body.declined).toBeNull();
  });

  it("puts no agreement id that is not plain into a connector path", async () => {
    // The provider names the agreement in the negotiation (DSP).
    connector([agreement("..", 30), agreement("agr-old", 90)]);
    const body = await (await get(QUERY)).json();
    expect(body.reusable.agreementId).toBe("agr-old");
    expect(
      mockManagement.mock.calls
        .map(([p]) => p)
        .filter((p) => p.endsWith("/negotiation")),
    ).toEqual([
      "/v5/participants/ctx-pharmaco/contractagreements/agr-old/negotiation",
    ]);
  });

  it("asks the connector about three negotiations at most", async () => {
    const many = [1, 2, 3, 4, 5].map((n) => agreement(`agr-${n}`, 10 + n));
    connector(
      many,
      Object.fromEntries(many.map((a) => [a["@id"], "VERIFIED"])),
    );
    const body = await (await get(QUERY)).json();
    expect(body.reusable).toBeNull();
    expect(body.declined).toMatchObject({
      agreementId: "agr-1",
      code: "not-finalized",
    });
    expect(
      mockManagement.mock.calls.filter(([p]) => p.endsWith("/negotiation")),
    ).toHaveLength(3);
  });

  it("negotiates anew when the provider offers other terms now", async () => {
    connector([agreement("agr-new", 30)]);
    const other = termsFingerprint({ permission: [{ action: "use" }] });
    const changed = await (await get({ ...QUERY, offerTerms: other })).json();
    expect(changed.reusable).toBeNull();
    expect(changed.declined.code).toBe("terms-changed");

    const same = await (
      await get({ ...QUERY, offerTerms: termsFingerprint(TERMS) })
    ).json();
    expect(same.reusable.agreementId).toBe("agr-new");
  });

  it("leaves out its own agreements as provider and other assets", async () => {
    connector([
      { ...agreement("agr-own", 5), consumerId: PROVIDER },
      { ...agreement("agr-other-asset", 6), assetId: "omop-cohort" },
      agreement("agr-new", 30),
    ]);
    const body = await (await get(QUERY)).json();
    expect(body.reusable.agreementId).toBe("agr-new");
  });

  it("answers nothing to use when the consumer holds no agreement", async () => {
    connector([]);
    const res = await get(QUERY);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reusable: null, declined: null });
  });

  it("offers a demo agreement when the connector cannot be asked", async () => {
    mockRequireAuth.mockResolvedValueOnce(RESEARCHER);
    mockManagement.mockRejectedValue(new Error("connect ECONNREFUSED"));
    await recordDemo("negotiation", "ctx-pharmaco", {
      "@id": "demo-negotiation:fhir-patient-search",
      state: "FINALIZED",
      contractAgreementId: "demo-agreement:fhir-patient-search",
      counterPartyId: "ctx-alpha",
      counterPartyAddress: ADDRESS,
      assetId: "fhir-patient-search",
      policy: { permission: [{ action: "use" }] },
      createdAt: Date.now() - DAY,
      demo: true,
    });
    const body = await (
      await get({ ...QUERY, providerId: "ctx-alpha" })
    ).json();
    expect(body.upstreamError).toBe("the connector could not be reached");
    // The connector's own message stays in the log (ADR-137).
    expect(JSON.stringify(body)).not.toContain("ECONNREFUSED");
    expect(body.reusable).toMatchObject({
      agreementId: "demo-agreement:fhir-patient-search",
      negotiationId: "demo-negotiation:fhir-patient-search",
      counterPartyAddress: ADDRESS,
      source: "demo",
      validUntil: "",
    });
  });

  it("does not offer another provider's demo agreement", async () => {
    mockManagement.mockResolvedValue([]);
    await recordDemo("negotiation", "ctx-pharmaco", {
      "@id": "demo-negotiation:fhir-patient-search",
      state: "FINALIZED",
      contractAgreementId: "demo-agreement:fhir-patient-search",
      counterPartyId: "ctx-lmc",
      assetId: "fhir-patient-search",
      createdAt: Date.now() - DAY,
      demo: true,
    });
    const body = await (
      await get({ ...QUERY, providerId: "ctx-alpha" })
    ).json();
    expect(body).toEqual({ reusable: null, declined: null });
  });
});
