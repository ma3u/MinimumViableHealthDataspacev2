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
 * The transfer page shows the agreement a link names even when it is older
 * than the newest negotiations the list reads: the negotiate page links an
 * agreement it offers to use again (#1451), with its negotiation's id.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const mockFetchApi = vi.fn();
vi.mock("@/lib/api", () => ({
  fetchApi: (...args: unknown[]) => mockFetchApi(...args),
}));

const query = vi.hoisted(() => ({ value: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/data/transfer",
  useSearchParams: () => new URLSearchParams(query.value),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import DataTransferPage from "@/app/data/transfer/page";

function mockResponse(data: unknown, ok = true) {
  return Promise.resolve({ json: () => Promise.resolve(data), ok });
}

const PARTICIPANTS = [
  {
    "@id": "ctx-pharmaco",
    identity: "did:web:pharmaco.de:research",
    displayName: "PharmaCo Research AG",
    role: "DATA_USER",
  },
];

/** The newest negotiations: the linked agreement is not among them. */
const FIRST_PAGE = [
  {
    "@id": "neg-new",
    state: "FINALIZED",
    type: "CONSUMER",
    contractAgreementId: "agr-new",
    assetId: "fhir-observation-bundle",
    counterPartyId: "did:web:alpha-klinik.de:participant",
    counterPartyAddress: "http://controlplane:8082/api/dsp/ctx-alpha/x",
    createdAt: 1797944874185,
    source: "controlplane",
  },
];

const OLD_NEGOTIATION = {
  "@id": "neg-old",
  state: "FINALIZED",
  type: "CONSUMER",
  contractAgreementId: "agr-old",
  assetId: "fhir-patient-search",
  counterPartyId: "did:web:alpha-klinik.de:participant",
  counterPartyAddress:
    "http://controlplane:8082/api/dsp/ctx-alpha/http-dsp-profile-2025-1",
  createdAt: 1774019023635,
};

function setup(negotiation: unknown, ok = true) {
  mockFetchApi.mockImplementation((url: string) => {
    if (url === "/api/participants") return mockResponse(PARTICIPANTS);
    if (url.startsWith("/api/negotiations/neg-old?")) {
      return mockResponse(negotiation, ok);
    }
    if (url.startsWith("/api/negotiations?")) return mockResponse(FIRST_PAGE);
    if (url.startsWith("/api/transfers")) return mockResponse([]);
    return mockResponse({}, false);
  });
}

function negotiationReads(): string[] {
  return mockFetchApi.mock.calls
    .map(([u]) => String(u))
    .filter((u) => u.startsWith("/api/negotiations/"));
}

describe("DataTransferPage: a linked agreement past the first page", () => {
  beforeEach(() => {
    mockFetchApi.mockReset();
    query.value =
      "participantId=ctx-pharmaco&contractId=agr-old&negotiationId=neg-old";
  });

  it("reads it from its negotiation and offers the transfer", async () => {
    setup(OLD_NEGOTIATION);
    const { container } = render(<DataTransferPage />);
    await waitFor(() =>
      expect(container.querySelector('[id="contract-agr-old"]')).toBeTruthy(),
    );
    expect(negotiationReads()).toEqual([
      "/api/negotiations/neg-old?participantId=ctx-pharmaco",
    ]);
    const row = container.querySelector('[id="contract-agr-old"]')!;
    expect(row.querySelector('[data-testid="start-transfer"]')).toBeTruthy();
  });

  it("does not ask when the list already holds it", async () => {
    query.value =
      "participantId=ctx-pharmaco&contractId=agr-new&negotiationId=neg-new";
    setup(OLD_NEGOTIATION);
    const { container } = render(<DataTransferPage />);
    await waitFor(() =>
      expect(container.querySelector('[id="contract-agr-new"]')).toBeTruthy(),
    );
    expect(negotiationReads()).toEqual([]);
  });

  it("adds nothing for a negotiation that is not finalized or names another agreement", async () => {
    for (const negotiation of [
      { ...OLD_NEGOTIATION, state: "TERMINATED" },
      { ...OLD_NEGOTIATION, contractAgreementId: "agr-other" },
    ]) {
      mockFetchApi.mockReset();
      setup(negotiation);
      const { container, unmount } = render(<DataTransferPage />);
      await waitFor(() => expect(negotiationReads()).toHaveLength(1));
      await waitFor(() =>
        expect(container.querySelector('[id="contract-agr-new"]')).toBeTruthy(),
      );
      expect(container.querySelector('[id="contract-agr-old"]')).toBeNull();
      unmount();
    }
  });

  it("adds nothing when the negotiation cannot be read", async () => {
    setup({ error: "Not found" }, false);
    const { container } = render(<DataTransferPage />);
    await waitFor(() => expect(negotiationReads()).toHaveLength(1));
    await waitFor(() =>
      expect(container.querySelector('[id="contract-agr-new"]')).toBeTruthy(),
    );
    expect(container.querySelector('[id="contract-agr-old"]')).toBeNull();
    expect(screen.queryByText(/EDC API error/i)).toBeNull();
  });
});
