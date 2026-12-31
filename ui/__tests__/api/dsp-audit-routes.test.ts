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
 * Every contract negotiation and data transfer is on the audit trail before
 * it starts, and does not start without it (ADR-045 plane 2, #418). Refused
 * transfers are recorded too, and the connector is told where to report
 * every later state.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/edc", () => ({
  edcClient: { management: vi.fn() },
  EDC_CONTEXT: "https://w3id.org/edc/connector/management/v2",
}));

const mockReadFile = vi.fn();
vi.mock("fs", () => ({
  default: { promises: { readFile: (...a: unknown[]) => mockReadFile(...a) } },
  promises: { readFile: (...a: unknown[]) => mockReadFile(...a) },
}));

vi.mock("@/lib/permit-gate", () => ({
  PERMIT_ARTICLE: "Regulation (EU) 2025/327, Art. 61(1) and Art. 68",
  checkPermit: vi.fn(),
  didFromCounterParty: () => "did:web:pharmaco.de:research",
  recordPermittedTransfer: vi.fn().mockResolvedValue(undefined),
}));

// The contexts of these tests are ones the hub knows, PharmaCo's and the
// provider's (lib/edc/dsp-address.ts, ADR-137).
vi.mock("@/lib/edc/context-lookup", async (orig) => ({
  ...(await orig<typeof import("@/lib/edc/context-lookup")>()),
  identityOfContext: vi.fn(
    async (id: string) =>
      ({
        "pharmaco-ctx": "did:web:identityhub%3A7083:pharmaco",
        "alpha-ctx": "did:web:identityhub%3A7083:alpha-klinik",
      })[id] ?? null,
  ),
}));

import { edcClient } from "@/lib/edc";
import { checkPermit } from "@/lib/permit-gate";
import { recordDspEvent, recordDspEventAfter } from "@/lib/dsp-audit";
import { __resetSharedStateForTests } from "@/lib/shared-state";
import { __resetCacheForTests } from "@/lib/server-cache";
import { POST as negotiate } from "@/app/api/negotiations/route";
import { POST as transfer } from "@/app/api/transfers/route";

const mockManagement = vi.mocked(edcClient.management);

// The transfer route reads the participant contexts to learn whose permit to
// check (an operator acting as PharmaCo), and the agreement to learn which
// asset it releases (ADR-130). Those reads send nothing; what must wait for
// the gate and the audit record is the transfer request itself.
const PARTICIPANTS = "/v5/participants";
const AGREEMENT = "/v5/participants/pharmaco-ctx/contractagreements/agr-456";
const isRead = (path: unknown) => path === PARTICIPANTS || path === AGREEMENT;
const transferRequests = () =>
  mockManagement.mock.calls.filter((c) => !isRead(c[0]));
/** The connector holds the agreement, and answers a transfer with this id. */
const connector = (transferId: string, onTransfer = () => {}) =>
  mockManagement.mockImplementation(async (path: string) => {
    if (path === PARTICIPANTS) return [];
    if (path === AGREEMENT) return { assetId: "fhir-cohort-bundle" };
    onTransfer();
    return { "@id": transferId };
  });
const mockCheckPermit = vi.mocked(checkPermit);
const mockRecord = vi.mocked(recordDspEvent);
const mockRecordAfter = vi.mocked(recordDspEventAfter);

const PERMIT = {
  allowed: true,
  consumerDid: "did:web:pharmaco.de:research",
  permitId: "permit-app-pharmaco-1",
  datasetId: "dataset:synthea-fhir-r4-mvd",
  datasetMatched: true,
  validUntil: "2027-09-17T23:59:59Z",
  purpose: "SCIENTIFIC_RESEARCH",
  reason: "Covered by data permit permit-app-pharmaco-1.",
  article: "Regulation (EU) 2025/327, Art. 61(1) and Art. 68",
};

const post = (
  url: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) =>
  new NextRequest(`http://localhost${url}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers,
  });

const NEGOTIATION = {
  participantId: "pharmaco-ctx",
  counterPartyAddress: "http://controlplane:8082/api/dsp",
  counterPartyId: "alpha-ctx",
  providerDid: "did:web:alpha-klinik.de:participant",
  offerId: "offer-1",
  assetId: "fhir-cohort-bundle",
};
const TRANSFER = {
  participantId: "pharmaco-ctx",
  contractId: "agr-456",
  assetId: "fhir-cohort-bundle",
  counterPartyAddress:
    "http://controlplane:8082/api/dsp/alpha-ctx/http-dsp-profile-2025-1",
};

beforeEach(() => {
  __resetSharedStateForTests();
  __resetCacheForTests();
  mockManagement.mockReset();
  mockCheckPermit.mockReset();
  mockRecord.mockReset().mockResolvedValue(undefined);
  mockRecordAfter.mockReset().mockResolvedValue(undefined);
  mockReadFile.mockResolvedValue("[]");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/negotiations", () => {
  it("records the request before the connector is asked, then the negotiation id", async () => {
    const order: string[] = [];
    mockRecord.mockImplementation(async () => void order.push("audit"));
    mockManagement.mockImplementation(async () => {
      order.push("connector");
      return { "@id": "neg-123" };
    });
    const res = await negotiate(post("/api/negotiations", NEGOTIATION));
    expect(res.status).toBe(201);
    expect(order).toEqual(["audit", "connector"]);
    expect(mockRecord.mock.calls[0][0]).toMatchObject({
      process: "contract-negotiation",
      event: "requested",
      participantContext: "pharmaco-ctx",
      providerId: "did:web:alpha-klinik.de:participant",
      assetId: "fhir-cohort-bundle",
    });
    expect(mockRecordAfter.mock.calls[0][0]).toMatchObject({
      event: "initiated",
      processId: "neg-123",
    });
  });

  it("does not negotiate when the request cannot be recorded", async () => {
    mockRecord.mockRejectedValue(new Error("audit trail answered 503"));
    const res = await negotiate(post("/api/negotiations", NEGOTIATION));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(
      /audit record could not be written/,
    );
    expect(mockManagement).not.toHaveBeenCalled();
  });

  it("tells the connector to report every state to the audit trail", async () => {
    vi.stubEnv("AUDIT_CALLBACK_URL", "http://neo4j-proxy:9090/audit/dsp");
    mockManagement.mockResolvedValue({ "@id": "neg-123" });
    await negotiate(post("/api/negotiations", NEGOTIATION));
    expect(mockManagement.mock.calls[0][2]).toMatchObject({
      callbackAddresses: [
        {
          "@type": "CallbackAddress",
          uri: "http://neo4j-proxy:9090/audit/dsp",
          events: ["contract.negotiation"],
          transactional: false,
        },
      ],
    });
  });

  it("records a failed request as a failure", async () => {
    mockManagement.mockRejectedValue(new Error("connector refused"));
    const res = await negotiate(post("/api/negotiations", NEGOTIATION));
    expect(res.status).toBe(502);
    expect(mockRecordAfter.mock.calls[0][0]).toMatchObject({
      event: "failed",
      outcome: "failure",
      reason: "connector refused",
    });
  });
});

describe("POST /api/transfers", () => {
  beforeEach(() => {
    connector("tp-789");
  });

  it("records a refused transfer, with the reason, and asks no connector", async () => {
    mockCheckPermit.mockResolvedValue({
      ...PERMIT,
      allowed: false,
      permitId: null,
      reason: "holds no data permit",
    });
    const res = await transfer(post("/api/transfers", TRANSFER));
    expect(res.status).toBe(403);
    expect(transferRequests()).toEqual([]);
    expect(mockRecordAfter.mock.calls[0][0]).toMatchObject({
      process: "transfer-process",
      event: "refused",
      outcome: "refused",
      consumerId: "did:web:pharmaco.de:research",
      reason: "holds no data permit",
    });
  });

  it("records the permitted request with its permit before the connector is asked", async () => {
    mockCheckPermit.mockResolvedValue(PERMIT);
    const order: string[] = [];
    mockRecord.mockImplementation(async () => void order.push("audit"));
    connector("tp-789", () => void order.push("connector"));
    const res = await transfer(post("/api/transfers", TRANSFER));
    expect(res.status).toBe(201);
    expect(order).toEqual(["audit", "connector"]);
    expect(mockRecord.mock.calls[0][0]).toMatchObject({
      event: "requested",
      agreementId: "agr-456",
      permitId: "permit-app-pharmaco-1",
      datasetId: "dataset:synthea-fhir-r4-mvd",
      consumerId: "did:web:pharmaco.de:research",
    });
    expect(mockRecordAfter.mock.calls[0][0]).toMatchObject({
      event: "initiated",
      processId: "tp-789",
    });
  });

  it("does not transfer when the request cannot be recorded", async () => {
    mockCheckPermit.mockResolvedValue(PERMIT);
    mockRecord.mockRejectedValue(new Error("audit trail unreachable"));
    const res = await transfer(post("/api/transfers", TRANSFER));
    expect(res.status).toBe(503);
    expect(transferRequests()).toEqual([]);
  });

  it("tells the connector to report every transfer state to the audit trail", async () => {
    vi.stubEnv("AUDIT_CALLBACK_URL", "http://neo4j-proxy:9090/audit/dsp");
    mockCheckPermit.mockResolvedValue(PERMIT);
    await transfer(post("/api/transfers", TRANSFER));
    expect(transferRequests()[0][2]).toMatchObject({
      callbackAddresses: [
        expect.objectContaining({ events: ["transfer.process"] }),
      ],
    });
  });
});

// A k6 run's contracts and transfers are on the trail with the run's id, so an
// auditor can tell them from real ones; the chain cannot be pruned (#571).
describe("records of a load test run", () => {
  const RUN = { "X-Load-Test": "20261006-1300-load-aca" };

  it("puts the run on every negotiation record", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-123" });
    await negotiate(post("/api/negotiations", NEGOTIATION, RUN));
    expect(mockRecord.mock.calls[0][0]).toMatchObject({
      event: "requested",
      loadTest: "20261006-1300-load-aca",
    });
    expect(mockRecordAfter.mock.calls[0][0]).toMatchObject({
      event: "initiated",
      loadTest: "20261006-1300-load-aca",
    });
  });

  it("puts the run on a refused transfer and on a permitted one", async () => {
    connector("tp-1");
    mockCheckPermit.mockResolvedValue({
      ...PERMIT,
      allowed: false,
      permitId: null,
      reason: "holds no data permit",
    });
    await transfer(post("/api/transfers", TRANSFER, RUN));
    expect(mockRecordAfter.mock.calls[0][0]).toMatchObject({
      event: "refused",
      loadTest: "20261006-1300-load-aca",
    });

    mockCheckPermit.mockResolvedValue(PERMIT);
    await transfer(post("/api/transfers", TRANSFER, RUN));
    expect(mockRecord.mock.calls[0][0]).toMatchObject({
      event: "requested",
      loadTest: "20261006-1300-load-aca",
    });
  });

  it("names no run without the header, or with one that is not a run id", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-1" });
    await negotiate(post("/api/negotiations", NEGOTIATION));
    await negotiate(
      post("/api/negotiations", NEGOTIATION, {
        "X-Load-Test": "x y; drop",
      }),
    );
    expect(mockRecord.mock.calls[0][0].loadTest).toBeUndefined();
    expect(mockRecord.mock.calls[1][0].loadTest).toBeUndefined();
  });
});
