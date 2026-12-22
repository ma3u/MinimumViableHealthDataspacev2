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
 * The negotiate page offers an agreement the consumer already holds for the
 * selected offer, next to "Negotiate anew", never silently (#1451).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { termsFingerprint } from "@/lib/agreement-reuse";

const mockFetchApi = vi.fn();
vi.mock("@/lib/api", () => ({
  fetchApi: (...args: unknown[]) => mockFetchApi(...args),
}));

vi.mock("@/lib/static-export", () => ({
  IS_STATIC: false,
  BASE_PATH: "",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/negotiate",
  useSearchParams: () => new URLSearchParams(""),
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

import NegotiatePage from "@/app/negotiate/page";

function mockResponse(data: unknown, ok = true) {
  return Promise.resolve({ json: () => Promise.resolve(data), ok });
}

const PROVIDER = "did:web:alpha-klinik.de:participant";

const participants = [
  {
    "@id": "ctx-alpha",
    identity: PROVIDER,
    displayName: "AlphaKlinik Berlin",
    role: "DATA_HOLDER",
  },
  {
    "@id": "ctx-pharmaco",
    identity: "did:web:pharmaco.de:research",
    displayName: "PharmaCo Research AG",
    role: "DATA_USER",
  },
];

const OFFER_POLICY = {
  "@id": "offer-1",
  "@type": "Offer",
  assigner: PROVIDER,
  permission: [{ action: "use" }],
};

const catalog = {
  "dcat:dataset": [
    {
      "@id": "fhir-patient-search",
      "dct:title": "FHIR Patient Search",
      "odrl:hasPolicy": [OFFER_POLICY],
    },
  ],
};

const held = {
  agreementId: "agr-held",
  negotiationId: "neg-held",
  assetId: "fhir-patient-search",
  providerId: PROVIDER,
  consumerId: "did:web:pharmaco.de:research",
  counterPartyAddress:
    "http://controlplane:8082/api/dsp/ctx-alpha/http-dsp-profile-2025-1",
  signedAt: "2026-11-02T09:00:00.000Z",
  validUntil: "2099-11-02T09:00:00.000Z",
  policy: { "@type": "Agreement", permission: [{ action: "use" }] },
  permit: {
    permitId: "hdab-medreg-pharmaco-2026-001",
    purpose: "SCIENTIFIC_RESEARCH",
    validUntil: "2028-12-31T23:59:59Z",
    issuedAt: "2026-02-01T10:00:00Z",
    datasetId: "dataset:omop-cdm-v54-analytics",
    datasetMatched: false,
  },
  source: "controlplane",
};

/** The page's calls; the look-up answers `reuse`. */
function setup(reuse: () => Promise<unknown>) {
  mockFetchApi.mockImplementation((url: string, init?: RequestInit) => {
    if (url.startsWith("/api/agreements/reusable?")) return reuse();
    if (url.includes("/api/participants")) return mockResponse(participants);
    if (url.includes("catalog=true")) return mockResponse(catalog);
    if (url === "/api/negotiations" && init?.method === "POST") {
      return mockResponse({ "@id": "neg-new" });
    }
    if (url.includes("/api/negotiations?participantId=")) {
      return mockResponse([]);
    }
    return mockResponse([], false);
  });
}

async function selectOffer() {
  const user = userEvent.setup();
  render(<NegotiatePage />);
  await user.click(await screen.findByText("Discover Offers"));
  await user.click(await screen.findByText("FHIR Patient Search"));
  return user;
}

function lookups(): string[] {
  return mockFetchApi.mock.calls
    .map(([u]) => String(u))
    .filter((u) => u.startsWith("/api/agreements/reusable?"));
}

describe("NegotiatePage: an agreement held already (#1451)", () => {
  beforeEach(() => {
    mockFetchApi.mockReset();
  });

  it("asks for an agreement for the selected offer, with the offer's terms", async () => {
    setup(() => mockResponse({ reusable: null, declined: null }));
    await selectOffer();
    await waitFor(() => expect(lookups()).toHaveLength(1));
    const q = new URL(lookups()[0], "http://x").searchParams;
    expect(q.get("participantId")).toBe("ctx-pharmaco");
    expect(q.get("assetId")).toBe("fhir-patient-search");
    expect(q.get("providerDid")).toBe(PROVIDER);
    expect(q.get("providerId")).toBe("ctx-alpha");
    expect(q.get("offerTerms")).toBe(termsFingerprint(OFFER_POLICY));
    // Nothing held: the agreement step as before.
    expect(
      await screen.findByRole("button", { name: /Start Negotiation/ }),
    ).toBeTruthy();
    expect(screen.queryByTestId("agreement-reuse")).toBeNull();
  });

  it("offers the agreement next to Negotiate anew, and starts nothing", async () => {
    setup(() => mockResponse({ reusable: held, declined: null }));
    await selectOffer();
    const panel = await screen.findByTestId("agreement-reuse");
    expect(panel.textContent).toContain(
      "You already hold an agreement with AlphaKlinik Berlin for this offer.",
    );
    expect(panel.textContent).toContain("Signed on 2026-11-02.");
    expect(panel.textContent).toContain(
      "Data permit hdab-medreg-pharmaco-2026-001 covers it and is valid until 2028-12-31.",
    );
    expect(panel.textContent).toContain(
      "The agreement allows use until 2099-11-02.",
    );
    expect(
      within(panel).getByTestId("use-existing-agreement").getAttribute("href"),
    ).toBe(
      "/data/transfer?participantId=ctx-pharmaco&contractId=agr-held&negotiationId=neg-held",
    );
    // Offered, not used: no second way to start a negotiation meanwhile, and
    // the terms read as the ones agreed to.
    expect(screen.queryByRole("button", { name: /Start Negotiation/ })).toBe(
      null,
    );
    expect(screen.queryByTestId("offer-terms-accept")).toBeNull();
    expect(screen.getByText("The terms you agreed to")).toBeTruthy();
    expect(
      mockFetchApi.mock.calls.some(
        ([u, i]) => u === "/api/negotiations" && i?.method === "POST",
      ),
    ).toBe(false);
  });

  it("brings back the agreement step on Negotiate anew", async () => {
    setup(() => mockResponse({ reusable: held, declined: null }));
    const user = await selectOffer();
    await user.click(await screen.findByTestId("negotiate-anew"));
    expect(screen.queryByTestId("agreement-reuse")).toBeNull();
    await user.click(await screen.findByTestId("offer-terms-accept"));
    await user.click(screen.getByRole("button", { name: /Start Negotiation/ }));
    await waitFor(() =>
      expect(
        mockFetchApi.mock.calls.some(
          ([u, i]) => u === "/api/negotiations" && i?.method === "POST",
        ),
      ).toBe(true),
    );
  });

  it("does not offer an agreement under other terms than the offer's", async () => {
    setup(() =>
      mockResponse({
        reusable: {
          ...held,
          policy: {
            permission: [
              {
                action: "use",
                constraint: [
                  {
                    leftOperand: "inForceDate",
                    operator: "lteq",
                    rightOperand: "contractAgreement+365d",
                  },
                ],
              },
            ],
          },
        },
        declined: null,
      }),
    );
    await selectOffer();
    await waitFor(() => expect(lookups()).toHaveLength(1));
    expect(
      await screen.findByRole("button", { name: /Start Negotiation/ }),
    ).toBeTruthy();
    expect(screen.queryByTestId("agreement-reuse")).toBeNull();
  });

  it("does not offer another provider's agreement", async () => {
    setup(() =>
      mockResponse({
        reusable: { ...held, providerId: "did:web:lmc.nl:clinic" },
        declined: null,
      }),
    );
    await selectOffer();
    await waitFor(() => expect(lookups()).toHaveLength(1));
    expect(
      await screen.findByRole("button", { name: /Start Negotiation/ }),
    ).toBeTruthy();
    expect(screen.queryByTestId("agreement-reuse")).toBeNull();
  });

  it("says why the earlier agreement cannot be used again", async () => {
    setup(() =>
      mockResponse({
        reusable: null,
        declined: {
          agreementId: "agr-old",
          signedAt: "2026-01-15T09:00:00.000Z",
          code: "permit-newer",
          reason: "…",
          permitId: "hdab-medreg-pharmaco-2026-001",
          date: "2026-02-01",
        },
      }),
    );
    await selectOffer();
    expect(
      (await screen.findByTestId("agreement-reuse-declined")).textContent,
    ).toBe(
      "Your earlier agreement for this offer cannot be used again: it was signed before data permit hdab-medreg-pharmaco-2026-001 was issued on 2026-02-01.",
    );
    expect(
      screen.getByRole("button", { name: /Start Negotiation/ }),
    ).toBeTruthy();
  });

  it("marks an agreement the demonstrator recorded", async () => {
    setup(() =>
      mockResponse({
        reusable: {
          ...held,
          agreementId: "demo-agreement:fhir-patient-search",
          negotiationId: "demo-negotiation:fhir-patient-search",
          validUntil: "",
          source: "demo",
        },
        declined: null,
      }),
    );
    await selectOffer();
    const panel = await screen.findByTestId("agreement-reuse");
    expect(within(panel).getByTestId("row-source-demo")).toBeTruthy();
    expect(panel.textContent).toContain("The agreement sets no end date.");
    expect(
      within(panel).getByTestId("use-existing-agreement").getAttribute("href"),
    ).toContain("contractId=demo-agreement%3Afhir-patient-search");
  });

  it("keeps the negotiation possible while it looks", async () => {
    setup(() => new Promise(() => {}));
    await selectOffer();
    expect(await screen.findByTestId("agreement-reuse-checking")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Start Negotiation/ }),
    ).toBeTruthy();
  });

  it("negotiates as before when the look-up fails", async () => {
    setup(() => mockResponse({ error: "Bad request" }, false));
    await selectOffer();
    await waitFor(() => expect(lookups()).toHaveLength(1));
    await waitFor(() =>
      expect(screen.queryByTestId("agreement-reuse-checking")).toBeNull(),
    );
    expect(screen.queryByTestId("agreement-reuse")).toBeNull();
    expect(screen.queryByTestId("agreement-reuse-declined")).toBeNull();
    expect(
      screen.getByRole("button", { name: /Start Negotiation/ }),
    ).toBeTruthy();
  });
});
