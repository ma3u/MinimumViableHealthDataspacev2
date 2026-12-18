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
 * Tests for Research Programs page (ui/src/app/patient/research/page.tsx)
 *
 * Covers: loading state, program list rendering, consent status display,
 * donate action, consent withdrawal, consent history table, the Art. 71
 * opt-out panel (ADR-062), and empty state.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockFetchApi = vi.fn();
// The opt-out panel has its own route; its calls go to their own mock so the
// research route's call sequence below stays as it was.
const mockOptOutApi = vi.fn();
vi.mock("@/lib/api", () => ({
  fetchApi: (url: string, init?: unknown) =>
    url.startsWith("/api/patient/opt-out")
      ? mockOptOutApi(url, init)
      : mockFetchApi(url, init),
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

import ResearchProgramsPage from "@/app/patient/research/page";

function mockResponse(data: unknown) {
  return Promise.resolve({ json: () => Promise.resolve(data), ok: true });
}

const RESEARCH_DATA = {
  programs: [
    {
      studyId: "STUDY-CARDIO-2024",
      studyName: "European Cardiovascular Risk Study",
      institution: "PharmaCo Research AG",
      purpose: "secondary-use",
      description: "Multi-centre cohort study of cardiovascular risk factors.",
      dataNeeded: "FHIR Conditions, Observations",
      status: "open",
    },
    {
      studyId: "STUDY-DIAB-2023",
      studyName: "T2D Progression Biomarkers",
      institution: "Institut de Recherche Santé",
      purpose: "secondary-use",
      description: "Identifying biomarker patterns predicting T2D.",
      dataNeeded: "OMOP Drug Exposures, Conditions",
      status: "open",
    },
  ],
  consents: [
    {
      consentId: "CONSENT-001",
      studyId: "STUDY-CARDIO-2024",
      grantedAt: "2024-03-10T09:00:00Z",
      revoked: false,
      purpose: "secondary-use",
    },
  ],
};

const NOT_OPTED_OUT = {
  patientId: "P1",
  optedOut: false,
  since: null,
  history: [],
  article: "Regulation (EU) 2025/327, Art. 71",
};

describe("ResearchProgramsPage", () => {
  beforeEach(() => {
    mockFetchApi.mockReset();
    mockOptOutApi.mockReset();
    mockOptOutApi.mockImplementation(() => mockResponse(NOT_OPTED_OUT));
  });

  it("shows loading state initially", () => {
    mockFetchApi.mockReturnValue(new Promise(() => {}));
    render(<ResearchProgramsPage />);
    expect(screen.getByText(/Loading research programs/i)).toBeInTheDocument();
  });

  it("renders the heading, the Art. 71 opt-out and the study consent as separate things", async () => {
    mockFetchApi.mockReturnValueOnce(mockResponse(RESEARCH_DATA));
    render(<ResearchProgramsPage />);
    await waitFor(() => {
      expect(screen.getByText("Research Programs")).toBeInTheDocument();
    });
    expect(
      screen.getByText(/Secondary use of your health data \(EHDS Art. 71\)/),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/GDPR Art. 9\(2\)\(a\)/).length).toBeGreaterThan(
      0,
    );
    // The proposal's "Art. 10 consent" is gone: Art. 10 is the primary-use opt-out.
    expect(screen.queryByText(/EHDS Art. 10/)).toBeNull();
  });

  it("shows that the patient has not opted out, and opts out on a click", async () => {
    const user = userEvent.setup();
    mockFetchApi.mockReturnValue(mockResponse(RESEARCH_DATA));
    mockOptOutApi
      .mockImplementationOnce(() => mockResponse(NOT_OPTED_OUT))
      .mockImplementationOnce(() =>
        mockResponse({ message: "You have opted out of secondary use." }),
      )
      .mockImplementation(() =>
        mockResponse({
          ...NOT_OPTED_OUT,
          optedOut: true,
          since: "2026-10-27T10:00:00Z",
          history: [
            {
              optOutId: "o-1",
              optedOutAt: "2026-10-27T10:00:00Z",
              source: "patient-portal",
              reversedAt: null,
            },
          ],
        }),
      );
    render(<ResearchProgramsPage />);
    await waitFor(() => {
      expect(screen.getByTestId("opt-out-state")).toHaveTextContent(
        /have not opted out/,
      );
    });
    await user.click(screen.getByTestId("opt-out-switch"));
    await waitFor(() => {
      expect(mockOptOutApi).toHaveBeenCalledWith(
        "/api/patient/opt-out",
        expect.objectContaining({ method: "POST" }),
      );
    });
    await waitFor(() => {
      expect(screen.getByTestId("opt-out-state")).toHaveTextContent(
        "You opted out on 2026-10-27.",
      );
    });
    expect(screen.getByTestId("opt-out-switch")).toHaveTextContent(
      "Opt back in",
    );
  });

  it("says when the opt-out is not available to the session", async () => {
    mockFetchApi.mockReturnValueOnce(mockResponse(RESEARCH_DATA));
    mockOptOutApi.mockImplementation(() =>
      Promise.resolve({
        ok: false,
        status: 400,
        json: () => Promise.resolve({ error: "patientId is required" }),
      }),
    );
    render(<ResearchProgramsPage />);
    await waitFor(() => {
      expect(screen.getByTestId("opt-out-panel")).toHaveTextContent(
        /available to a signed-in patient/,
      );
    });
  });

  it("renders program cards", async () => {
    mockFetchApi.mockReturnValueOnce(mockResponse(RESEARCH_DATA));
    render(<ResearchProgramsPage />);
    await waitFor(() => {
      expect(
        screen.getByText("European Cardiovascular Risk Study"),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("T2D Progression Biomarkers")).toBeInTheDocument();
    expect(screen.getByText("PharmaCo Research AG")).toBeInTheDocument();
    expect(screen.getByText("Institut de Recherche Santé")).toBeInTheDocument();
  });

  it("shows program count in heading", async () => {
    mockFetchApi.mockReturnValueOnce(mockResponse(RESEARCH_DATA));
    render(<ResearchProgramsPage />);
    await waitFor(() => {
      expect(
        screen.getByText(/Available Research Programs \(2\)/),
      ).toBeInTheDocument();
    });
  });

  it("shows 'Donated' badge for consented study", async () => {
    mockFetchApi.mockReturnValueOnce(mockResponse(RESEARCH_DATA));
    render(<ResearchProgramsPage />);
    await waitFor(() => {
      expect(screen.getByText("Donated")).toBeInTheDocument();
    });
  });

  it("shows 'Donate my EHR' button for unconsented study", async () => {
    mockFetchApi.mockReturnValueOnce(mockResponse(RESEARCH_DATA));
    render(<ResearchProgramsPage />);
    await waitFor(() => {
      expect(
        screen.getByText("Donate my EHR to this study"),
      ).toBeInTheDocument();
    });
  });

  it("shows revoke button for consented study", async () => {
    mockFetchApi.mockReturnValueOnce(mockResponse(RESEARCH_DATA));
    render(<ResearchProgramsPage />);
    await waitFor(() => {
      expect(screen.getByText(/Withdraw consent/)).toBeInTheDocument();
    });
  });

  it("calls fetchApi with POST when donating", async () => {
    const user = userEvent.setup();
    mockFetchApi
      .mockReturnValueOnce(mockResponse(RESEARCH_DATA))
      .mockReturnValueOnce(mockResponse({ message: "Consent registered" }))
      .mockReturnValueOnce(mockResponse(RESEARCH_DATA));
    render(<ResearchProgramsPage />);
    await waitFor(() => {
      expect(
        screen.getByText("Donate my EHR to this study"),
      ).toBeInTheDocument();
    });
    await user.click(screen.getByText("Donate my EHR to this study"));
    await waitFor(() => {
      expect(mockFetchApi).toHaveBeenCalledWith(
        "/api/patient/research",
        expect.objectContaining({ method: "POST" }),
      );
    });
  });

  it("calls fetchApi with DELETE when revoking", async () => {
    const user = userEvent.setup();
    mockFetchApi
      .mockReturnValueOnce(mockResponse(RESEARCH_DATA))
      .mockReturnValueOnce(mockResponse({}))
      .mockReturnValueOnce(mockResponse({ ...RESEARCH_DATA, consents: [] }));
    render(<ResearchProgramsPage />);
    await waitFor(() => {
      expect(screen.getByText(/Withdraw consent/)).toBeInTheDocument();
    });
    await user.click(screen.getByText(/Withdraw consent/));
    await waitFor(() => {
      expect(mockFetchApi).toHaveBeenCalledWith(
        expect.stringContaining("consentId=CONSENT-001"),
        expect.objectContaining({ method: "DELETE" }),
      );
    });
  });

  it("renders consent history table", async () => {
    mockFetchApi.mockReturnValueOnce(mockResponse(RESEARCH_DATA));
    render(<ResearchProgramsPage />);
    await waitFor(() => {
      expect(screen.getByText("Consent History")).toBeInTheDocument();
    });
    expect(screen.getByText("STUDY-CARDIO-2024")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("shows empty state when no programs", async () => {
    mockFetchApi.mockReturnValueOnce(
      mockResponse({ programs: [], consents: [] }),
    );
    render(<ResearchProgramsPage />);
    await waitFor(() => {
      expect(
        screen.getByText(/No research programs found/),
      ).toBeInTheDocument();
    });
  });

  it("shows success message after donation", async () => {
    const user = userEvent.setup();
    mockFetchApi
      .mockReturnValueOnce(mockResponse(RESEARCH_DATA))
      .mockReturnValueOnce(
        mockResponse({ message: "EHR donation registered." }),
      )
      .mockReturnValueOnce(mockResponse(RESEARCH_DATA));
    render(<ResearchProgramsPage />);
    await waitFor(() => {
      expect(
        screen.getByText("Donate my EHR to this study"),
      ).toBeInTheDocument();
    });
    await user.click(screen.getByText("Donate my EHR to this study"));
    await waitFor(() => {
      expect(screen.getByText("EHR donation registered.")).toBeInTheDocument();
    });
  });

  it("renders navigation links (prev/next)", async () => {
    mockFetchApi.mockReturnValueOnce(mockResponse(RESEARCH_DATA));
    render(<ResearchProgramsPage />);
    await waitFor(() => {
      expect(
        screen.getByText("European Cardiovascular Risk Study"),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("Health Profile")).toBeInTheDocument();
    expect(screen.getByText("Research Insights")).toBeInTheDocument();
  });
});
