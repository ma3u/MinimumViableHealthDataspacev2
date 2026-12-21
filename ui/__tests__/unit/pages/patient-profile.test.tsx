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
 * Tests for Patient Profile page (ui/src/app/patient/profile/page.tsx)
 *
 * Covers: loading state, patient list rendering, profile display with
 * risk scores, conditions, medications, interests, GDPR rights banner,
 * patient selector, and error handling.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockFetchApi = vi.fn();
vi.mock("@/lib/api", () => ({
  fetchApi: (...args: unknown[]) => mockFetchApi(...args),
}));

// The Klarbefund card makes its own fetchApi call and has its own tests
// (ConnectAppCard.test.tsx); here it would consume the page's mocked answers.
vi.mock("@/components/ConnectAppCard", () => ({ default: () => null }));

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

import PatientProfilePage from "@/app/patient/profile/page";

function mockResponse(data: unknown) {
  return Promise.resolve({ json: () => Promise.resolve(data), ok: true });
}

const PATIENT_LIST = {
  patients: [
    {
      id: "P1",
      name: "Anna Müller",
      gender: "female",
      birthDate: "1979-03-15",
      conditionCount: 8,
    },
    {
      id: "P2",
      name: "Jan de Vries",
      gender: "male",
      birthDate: "1965-07-22",
      conditionCount: 12,
    },
  ],
};

const PROFILE = {
  patient: {
    id: "P1",
    name: "Anna Müller",
    gender: "female",
    birthDate: "1979-03-15",
  },
  conditions: [
    {
      code: "E11.9",
      display: "Diabetes mellitus type 2",
      onsetDate: "2018-01-15",
    },
    { code: "I10", display: "Essential hypertension", onsetDate: "2019-06-01" },
  ],
  medications: [{ code: "860975", display: "Metformin 500 mg" }],
  riskScores: {
    cardiovascular: {
      score: 0.42,
      level: "moderate" as const,
      factors: ["Hypertension", "BMI > 30"],
    },
    diabetes: {
      score: 0.65,
      level: "high" as const,
      factors: ["T2D diagnosed", "Family history"],
    },
  },
  interests: ["cardiovascular-health", "diabetes-management"],
  gdprRights: { access: "GDPR Art. 15", portability: "GDPR Art. 20" },
  totalConditionCount: 8,
};

describe("PatientProfilePage", () => {
  beforeEach(() => {
    mockFetchApi.mockReset();
  });

  it("shows loading state initially", () => {
    mockFetchApi.mockReturnValue(new Promise(() => {}));
    render(<PatientProfilePage />);
    // Page renders heading while patient list loads
    expect(
      screen.getByText("Health Profile & Risk Assessment"),
    ).toBeInTheDocument();
  });

  it("renders page heading and GDPR rights banner", async () => {
    // First call: patient list, second call: profile detail
    mockFetchApi
      .mockReturnValueOnce(mockResponse(PATIENT_LIST))
      .mockReturnValueOnce(mockResponse(PROFILE));
    render(<PatientProfilePage />);
    await waitFor(() => {
      expect(
        screen.getByText("Health Profile & Risk Assessment"),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/Your data rights/)).toBeInTheDocument();
  });

  it("renders patient selector with both patients", async () => {
    mockFetchApi
      .mockReturnValueOnce(mockResponse(PATIENT_LIST))
      .mockReturnValueOnce(mockResponse(PROFILE));
    render(<PatientProfilePage />);
    await waitFor(() => {
      expect(screen.getByText(/Select patient record/)).toBeInTheDocument();
    });
    const select = screen.getByRole("combobox");
    expect(select).toBeInTheDocument();
    expect(select.children).toHaveLength(2);
  });

  it("renders patient demographics after loading", async () => {
    mockFetchApi
      .mockReturnValueOnce(mockResponse(PATIENT_LIST))
      .mockReturnValueOnce(mockResponse(PROFILE));
    render(<PatientProfilePage />);
    await waitFor(() => {
      expect(screen.getByText("Anna Müller")).toBeInTheDocument();
    });
    expect(screen.getByText("female")).toBeInTheDocument();
    expect(screen.getByText("1979-03-15")).toBeInTheDocument();
  });

  it("renders risk score cards with correct levels", async () => {
    mockFetchApi
      .mockReturnValueOnce(mockResponse(PATIENT_LIST))
      .mockReturnValueOnce(mockResponse(PROFILE));
    render(<PatientProfilePage />);
    await waitFor(() => {
      expect(screen.getByText("Health Risk Assessment")).toBeInTheDocument();
    });
    expect(screen.getByTestId("risk-card-cardiovascular")).toBeInTheDocument();
    expect(screen.getByTestId("risk-card-diabetes")).toBeInTheDocument();
    expect(screen.getByText("42%")).toBeInTheDocument();
    expect(screen.getByText("65%")).toBeInTheDocument();
    expect(screen.getByText("moderate risk")).toBeInTheDocument();
    expect(screen.getByText("high risk")).toBeInTheDocument();
  });

  it("renders risk factors", async () => {
    mockFetchApi
      .mockReturnValueOnce(mockResponse(PATIENT_LIST))
      .mockReturnValueOnce(mockResponse(PROFILE));
    render(<PatientProfilePage />);
    await waitFor(() => {
      expect(screen.getByText(/Hypertension/)).toBeInTheDocument();
    });
    expect(screen.getByText(/BMI > 30/)).toBeInTheDocument();
    expect(screen.getByText(/T2D diagnosed/)).toBeInTheDocument();
  });

  it("renders health interests as tags", async () => {
    mockFetchApi
      .mockReturnValueOnce(mockResponse(PATIENT_LIST))
      .mockReturnValueOnce(mockResponse(PROFILE));
    render(<PatientProfilePage />);
    await waitFor(() => {
      expect(screen.getByText("Health Interests & Goals")).toBeInTheDocument();
    });
    expect(screen.getByText("cardiovascular health")).toBeInTheDocument();
    expect(screen.getByText("diabetes management")).toBeInTheDocument();
  });

  it("renders conditions table", async () => {
    mockFetchApi
      .mockReturnValueOnce(mockResponse(PATIENT_LIST))
      .mockReturnValueOnce(mockResponse(PROFILE));
    render(<PatientProfilePage />);
    await waitFor(() => {
      expect(screen.getByText("Active Conditions")).toBeInTheDocument();
    });
    expect(screen.getByText("Diabetes mellitus type 2")).toBeInTheDocument();
    expect(screen.getByText("E11.9")).toBeInTheDocument();
    expect(screen.getByText("Essential hypertension")).toBeInTheDocument();
  });

  it("switches patient when selector changes", async () => {
    const user = userEvent.setup();
    const PROFILE_P2 = {
      ...PROFILE,
      patient: {
        id: "P2",
        name: "Jan de Vries",
        gender: "male",
        birthDate: "1965-07-22",
      },
    };
    mockFetchApi
      .mockReturnValueOnce(mockResponse(PATIENT_LIST))
      .mockReturnValueOnce(mockResponse(PROFILE))
      .mockReturnValueOnce(mockResponse(PROFILE_P2));
    render(<PatientProfilePage />);
    await waitFor(() => {
      expect(screen.getByText("Anna Müller")).toBeInTheDocument();
    });
    const select = screen.getByRole("combobox");
    await user.selectOptions(select, "P2");
    await waitFor(() => {
      expect(screen.getByText("Jan de Vries")).toBeInTheDocument();
    });
  });

  it("renders navigation links (prev/next)", async () => {
    mockFetchApi
      .mockReturnValueOnce(mockResponse(PATIENT_LIST))
      .mockReturnValueOnce(mockResponse(PROFILE));
    render(<PatientProfilePage />);
    await waitFor(() => {
      expect(screen.getByText("Anna Müller")).toBeInTheDocument();
    });
    expect(screen.getByText("Health Records")).toBeInTheDocument();
    expect(screen.getByText("Research Programs")).toBeInTheDocument();
  });

  // Before, a failed list left an empty page and a failed profile was stored
  // as the profile, so the page crashed reading its patient's name.
  describe("a refusal or an error is not an empty or broken page", () => {
    function errorResponse(status: number) {
      return Promise.resolve({
        ok: false,
        status,
        json: () => Promise.resolve({ error: "Forbidden" }),
      });
    }

    it("a 403 on the list says the profile is not the patient's to see", async () => {
      mockFetchApi.mockReturnValueOnce(errorResponse(403));
      render(<PatientProfilePage />);
      expect(await screen.findByTestId("profile-load-error")).toHaveTextContent(
        "You may not see this health profile",
      );
      expect(screen.queryByRole("combobox")).toBeNull();
      expect(mockFetchApi).toHaveBeenCalledTimes(1);
    });

    it("a 500 on the profile says so with the status, and the next patient loads", async () => {
      const user = userEvent.setup();
      const PROFILE_P2 = {
        ...PROFILE,
        patient: { ...PROFILE.patient, id: "P2", name: "Jan de Vries" },
      };
      mockFetchApi
        .mockReturnValueOnce(mockResponse(PATIENT_LIST))
        .mockReturnValueOnce(errorResponse(500))
        .mockReturnValueOnce(mockResponse(PROFILE_P2));
      render(<PatientProfilePage />);
      expect(await screen.findByTestId("profile-load-error")).toHaveTextContent(
        "The health profile could not be loaded (HTTP 500).",
      );
      expect(screen.queryByText("Health Risk Assessment")).toBeNull();

      await user.selectOptions(screen.getByRole("combobox"), "P2");
      expect(
        await screen.findByText("Health Risk Assessment"),
      ).toBeInTheDocument();
      expect(screen.queryByTestId("profile-load-error")).toBeNull();
    });

    it("a network error says loading failed, without a status", async () => {
      mockFetchApi
        .mockReturnValueOnce(mockResponse(PATIENT_LIST))
        .mockImplementationOnce(() =>
          Promise.reject(new TypeError("Failed to fetch")),
        );
      render(<PatientProfilePage />);
      const alert = await screen.findByTestId("profile-load-error");
      expect(alert).toHaveTextContent(
        "The health profile could not be loaded. Please try again later.",
      );
      expect(alert).not.toHaveTextContent("HTTP");
    });
  });
});
