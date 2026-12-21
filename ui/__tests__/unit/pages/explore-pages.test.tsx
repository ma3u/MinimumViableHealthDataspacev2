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
 * Tests for Explore pages: Graph, Catalog, Patient, Analytics, EEHRxF
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

// Mock fetchApi
const mockFetchApi = vi.fn();
vi.mock("@/lib/api", () => ({
  fetchApi: (...args: unknown[]) => mockFetchApi(...args),
}));

// Mock next/link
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

// Mock next/dynamic for ForceGraph2D
vi.mock("next/dynamic", () => ({
  default: () => {
    const Stub = () => <div data-testid="force-graph">ForceGraph</div>;
    Stub.displayName = "DynamicStub";
    return Stub;
  },
}));

import userEvent from "@testing-library/user-event";

import GraphPage from "@/app/graph/page";
import CatalogPage from "@/app/catalog/page";
import PatientPage from "@/app/patient/page";
import AnalyticsPage from "@/app/analytics/page";
import EehrxfPage from "@/app/eehrxf/page";

function mockResponse(data: unknown) {
  return Promise.resolve({ json: () => Promise.resolve(data), ok: true });
}

const sampleGraphData = {
  nodes: [
    {
      id: "n1",
      name: "DataProduct-A",
      label: "DataProduct",
      layer: 1,
      color: "#5B8DEF",
    },
    {
      id: "n2",
      name: "Dataset-B",
      label: "Dataset",
      layer: 2,
      color: "#45B7AA",
    },
    {
      id: "n3",
      name: "Patient-C",
      label: "Patient",
      layer: 3,
      color: "#6ABF69",
    },
  ],
  links: [
    { source: "n1", target: "n2", type: "DESCRIBED_BY" },
    { source: "n2", target: "n3", type: "CONTAINS" },
  ],
};

describe("GraphPage", () => {
  beforeEach(() => {
    mockFetchApi.mockReset();
  });

  it("renders sidebar with layers legend heading", () => {
    mockFetchApi.mockReturnValue(new Promise(() => {}));
    render(<GraphPage />);
    expect(screen.getByText("Layers")).toBeInTheDocument();
  });

  it("shows loading state", () => {
    mockFetchApi.mockReturnValue(new Promise(() => {}));
    render(<GraphPage />);
    expect(screen.getByText(/Loading.*Dataspace/)).toBeInTheDocument();
  });

  it("renders graph after data loads", async () => {
    mockFetchApi.mockReturnValue(mockResponse({ nodes: [], links: [] }));
    render(<GraphPage />);
    await waitFor(() => {
      // 1 node = injected value center (no real data)
      expect(screen.getByText(/1 nodes/)).toBeInTheDocument();
    });
  });

  it("displays all five edc-admin persona layer labels in the sidebar", () => {
    mockFetchApi.mockReturnValue(new Promise(() => {}));
    render(<GraphPage />);
    // EDC_ADMIN persona-specific layer labels
    expect(screen.getByText("Participants & Contracts")).toBeInTheDocument();
    expect(screen.getByText("Data Offerings")).toBeInTheDocument();
    expect(screen.getByText("Clinical Layer")).toBeInTheDocument();
    expect(screen.getByText("Research Layer")).toBeInTheDocument();
    expect(screen.getByText("Events & Credentials")).toBeInTheDocument();
  });

  it("shows node and edge counts after data loads", async () => {
    mockFetchApi.mockReturnValue(mockResponse(sampleGraphData));
    render(<GraphPage />);
    await waitFor(() => {
      // +1 for injected value center node
      expect(screen.getByText(/4 nodes/)).toBeInTheDocument();
    });
  });

  it("shows hint text when no node is selected", async () => {
    mockFetchApi.mockReturnValue(mockResponse(sampleGraphData));
    render(<GraphPage />);
    await waitFor(() => {
      expect(screen.getByText(/Click a node to inspect/)).toBeInTheDocument();
    });
  });

  it("handles fetch error gracefully", async () => {
    mockFetchApi.mockReturnValue(Promise.reject(new Error("Network error")));
    render(<GraphPage />);
    // After error, loading stops and error message renders
    await waitFor(() => {
      expect(screen.getByText(/Neo4j unavailable/)).toBeInTheDocument();
    });
  });

  it("renders ForceGraph component after loading", async () => {
    mockFetchApi.mockReturnValue(mockResponse(sampleGraphData));
    render(<GraphPage />);
    await waitFor(() => {
      expect(screen.getByTestId("force-graph")).toBeInTheDocument();
    });
  });
});

describe("CatalogPage", () => {
  beforeEach(() => {
    mockFetchApi.mockReset();
  });

  it("renders heading", () => {
    mockFetchApi.mockReturnValue(new Promise(() => {}));
    render(<CatalogPage />);
    expect(screen.getByText("Dataset Catalog")).toBeInTheDocument();
  });

  it("shows loading state", () => {
    mockFetchApi.mockReturnValue(new Promise(() => {}));
    render(<CatalogPage />);
    expect(screen.getByText(/Connecting to Neo4j/)).toBeInTheDocument();
  });

  it("renders filter input", () => {
    mockFetchApi.mockReturnValue(new Promise(() => {}));
    render(<CatalogPage />);
    expect(screen.getByPlaceholderText(/Search datasets/)).toBeInTheDocument();
  });

  it("renders datasets after loading", async () => {
    mockFetchApi.mockReturnValue(
      mockResponse([
        {
          id: "ds-1",
          title: "Test Dataset",
          description: "A test",
          license: "CC-BY",
          conformsTo: "HealthDCAT-AP",
          publisher: "SPE-1",
          theme: "Health",
          datasetType: "FHIR",
          legalBasis: "EHDS-Art53",
          recordCount: 42,
        },
      ]),
    );
    render(<CatalogPage />);
    await waitFor(() => {
      expect(screen.getByText("Test Dataset")).toBeInTheDocument();
    });
  });

  it("shows empty state", async () => {
    mockFetchApi.mockReturnValue(mockResponse([]));
    render(<CatalogPage />);
    await waitFor(() => {
      expect(
        screen.getByText("No datasets match the current filters."),
      ).toBeInTheDocument();
    });
  });

  it("filters datasets by title", async () => {
    const user = userEvent.setup();
    mockFetchApi.mockReturnValue(
      mockResponse([
        {
          id: "ds1",
          title: "FHIR Cohort",
          description: "",
          publisher: "SPE-1",
          theme: "",
          datasetType: "",
          legalBasis: "",
          recordCount: 10,
          license: "",
          conformsTo: "",
        },
        {
          id: "ds2",
          title: "OMOP Analysis",
          description: "",
          publisher: "SPE-2",
          theme: "",
          datasetType: "",
          legalBasis: "",
          recordCount: 5,
          license: "",
          conformsTo: "",
        },
      ]),
    );
    render(<CatalogPage />);
    await waitFor(() =>
      expect(screen.getByText("FHIR Cohort")).toBeInTheDocument(),
    );
    // Both visible initially
    expect(screen.getByText("OMOP Analysis")).toBeInTheDocument();
    // Type filter
    const filterInput = screen.getByPlaceholderText(/Search datasets/);
    await user.type(filterInput, "FHIR");
    // After filter, only FHIR dataset should be visible
    expect(screen.getByText("FHIR Cohort")).toBeInTheDocument();
    expect(screen.queryByText("OMOP Analysis")).not.toBeInTheDocument();
  });

  it("opens detail modal when the details button is clicked", async () => {
    const user = userEvent.setup();
    mockFetchApi.mockReturnValue(
      mockResponse([
        {
          id: "ds1",
          title: "Test Dataset",
          description: "Desc",
          publisher: "Pub",
          theme: "Health",
          datasetType: "FHIR",
          legalBasis: "EHDS-Art53-SecondaryUse",
          recordCount: 42,
          license: "CC-BY",
          conformsTo: "https://example.com/spec",
        },
      ]),
    );
    render(<CatalogPage />);
    await waitFor(() =>
      expect(screen.getByText("Test Dataset")).toBeInTheDocument(),
    );
    // Click the Bookmark details button to open the modal
    await user.click(
      screen.getByRole("button", { name: "View dataset details" }),
    );
    // Detail modal should show HealthDCAT-AP Metadata heading
    await waitFor(() => {
      expect(screen.getByText("HealthDCAT-AP Metadata")).toBeInTheDocument();
    });
    // HealthDCAT-AP Spec link is always present in the modal
    expect(screen.getByText("HealthDCAT-AP Spec")).toBeInTheDocument();
  });

  it("renders legal basis label", async () => {
    mockFetchApi.mockReturnValue(
      mockResponse([
        {
          id: "ds1",
          title: "DS",
          description: "",
          publisher: "",
          theme: "",
          datasetType: "",
          legalBasis: "EHDS-Art53-SecondaryUse",
          recordCount: 0,
          license: "",
          conformsTo: "",
        },
      ]),
    );
    render(<CatalogPage />);
    await waitFor(() => {
      expect(screen.getByText(/EHDS Art\. 53/)).toBeInTheDocument();
    });
  });

  it("handles fetch error", async () => {
    mockFetchApi.mockReturnValue(Promise.reject(new Error("fail")));
    render(<CatalogPage />);
    await waitFor(() => {
      expect(
        screen.getByText("No datasets match the current filters."),
      ).toBeInTheDocument();
    });
  });
});

describe("PatientPage", () => {
  beforeEach(() => {
    mockFetchApi.mockReset();
  });

  it("renders heading", () => {
    mockFetchApi.mockReturnValue(new Promise(() => {}));
    render(<PatientPage />);
    expect(screen.getByText("Patient Journey")).toBeInTheDocument();
  });

  it("shows loading state", () => {
    mockFetchApi.mockReturnValue(new Promise(() => {}));
    render(<PatientPage />);
    // Component shows "Loading…" (Unicode ellipsis) when loading is true
    expect(screen.getByText(/Loading/)).toBeInTheDocument();
  });

  const patientData = {
    patients: [
      { id: "p1", name: "John Doe", gender: "male", birthDate: "1990-01-01" },
      {
        id: "p2",
        name: "Jane Smith",
        gender: "female",
        birthDate: "1985-06-15",
      },
    ],
    stats: {
      patients: 2,
      encounters: 5,
      conditions: 3,
      observations: 10,
      medications: 2,
      procedures: 1,
    },
  };

  it("shows the illustration cards for a demo patient's own record", async () => {
    mockFetchApi.mockReturnValue(
      mockResponse({
        ...patientData,
        patients: [patientData.patients[0]],
        restricted: true,
        timeline: [],
      }),
    );
    render(<PatientPage />);
    await waitFor(() => {
      expect(screen.getAllByText(/John Doe/).length).toBeGreaterThan(0);
    });
    expect(screen.getByText("62 %")).toBeInTheDocument();
  });

  it("shows a role browsing the cohort no personal health record", async () => {
    mockFetchApi.mockReturnValue(mockResponse(patientData));
    render(<PatientPage />);
    await waitFor(() => {
      expect(screen.getByText(/John Doe/)).toBeInTheDocument();
    });
    expect(screen.queryByText("My personal health record")).toBeNull();
    expect(screen.queryByTestId("health-cards")).toBeNull();
    expect(screen.queryByText("62 %")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Request EHR data/i }),
    ).toBeNull();
  });

  it("shows a Klarbefund record its own values, not the illustration", async () => {
    mockFetchApi.mockReturnValue(
      mockResponse({
        patients: [
          { id: "kb-1", name: "kb-test0001", gender: "", birthDate: "" },
        ],
        stats: { ...patientData.stats, patients: 1 },
        restricted: true,
        timeline: [],
        ownHealth: {
          devices: [
            {
              code: "40443-4",
              display: "Resting heart rate",
              unit: "/min",
              points: [
                { date: "2026-10-12", value: 56 },
                { date: "2026-10-19", value: 53 },
              ],
            },
          ],
          labs: [],
        },
      }),
    );
    render(<PatientPage />);
    await waitFor(() => {
      expect(
        screen.getByText("Apple Health, weekly means"),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("53 bpm")).toBeInTheDocument();
    expect(screen.queryByText("62 %")).not.toBeInTheDocument();
    expect(screen.queryByText("Mediterranean plan")).not.toBeInTheDocument();
    expect(screen.getByText("Your record")).toBeInTheDocument();
  });

  it("says so when a Klarbefund record has no values yet", async () => {
    mockFetchApi.mockReturnValue(
      mockResponse({
        patients: [
          { id: "kb-1", name: "kb-test0001", gender: "", birthDate: "" },
        ],
        stats: { ...patientData.stats, patients: 1 },
        restricted: true,
        timeline: [],
        ownHealth: { devices: [], labs: [] },
      }),
    );
    render(<PatientPage />);
    await waitFor(() => {
      expect(screen.getByTestId("own-health-empty")).toBeInTheDocument();
    });
    expect(screen.queryByText("62 %")).not.toBeInTheDocument();
  });

  it("renders stats after loading", async () => {
    mockFetchApi.mockReturnValue(mockResponse(patientData));
    render(<PatientPage />);
    await waitFor(() => {
      expect(screen.getByText(/John Doe/)).toBeInTheDocument();
    });
  });

  it("displays stat badges with cohort stats", async () => {
    mockFetchApi.mockReturnValue(mockResponse(patientData));
    render(<PatientPage />);
    await waitFor(() => {
      expect(screen.getByText("5")).toBeInTheDocument(); // encounters (unique value)
    });
    expect(screen.getByText("3")).toBeInTheDocument(); // conditions
    expect(screen.getByText("10")).toBeInTheDocument(); // observations
  });

  it("renders patient selector with all patients", async () => {
    mockFetchApi.mockReturnValue(mockResponse(patientData));
    render(<PatientPage />);
    await waitFor(() => {
      expect(screen.getByText(/John Doe/)).toBeInTheDocument();
      expect(screen.getByText(/Jane Smith/)).toBeInTheDocument();
    });
  });

  it("selects patient and loads timeline", async () => {
    const user = userEvent.setup();
    // Initial load returns patient list
    mockFetchApi.mockReturnValue(mockResponse(patientData));
    render(<PatientPage />);
    await waitFor(() =>
      expect(
        screen.getByText(/Select patient \(\d+ loaded\)/),
      ).toBeInTheDocument(),
    );
    // Now set up mock for patient timeline call
    mockFetchApi.mockReturnValue(
      mockResponse({
        patient: {
          id: "p1",
          name: "John Doe",
          gender: "male",
          birthDate: "1990-01-01",
        },
        timeline: [
          {
            date: "2024-01-15",
            fhirType: "Encounter",
            fhirId: "enc-1",
            display: "Office visit",
            omopType: "Visit",
            omopId: 1,
          },
        ],
      }),
    );
    // Select patient using the <select> element
    const select = screen.getByRole("combobox");
    await user.selectOptions(select, "p1");
    await waitFor(() => {
      expect(mockFetchApi).toHaveBeenCalledWith(
        expect.stringContaining("patientId=p1"),
      );
    });
  });

  it("handles fetch error gracefully", async () => {
    mockFetchApi.mockReturnValue(Promise.reject(new Error("network error")));
    render(<PatientPage />);
    await waitFor(() => {
      // Should not crash; finishes loading
      expect(screen.queryByText(/Loading/)).not.toBeInTheDocument();
    });
  });
});

describe("AnalyticsPage", () => {
  beforeEach(() => {
    mockFetchApi.mockReset();
  });

  it("renders heading", () => {
    mockFetchApi.mockReturnValue(new Promise(() => {}));
    render(<AnalyticsPage />);
    expect(screen.getByText("OMOP Research Analytics")).toBeInTheDocument();
  });

  it("shows loading state", () => {
    mockFetchApi.mockReturnValue(new Promise(() => {}));
    render(<AnalyticsPage />);
    // BarSection components show "Loading…" when loading is true
    expect(screen.getAllByText(/Loading/).length).toBeGreaterThan(0);
  });

  it("renders analytics after loading", async () => {
    mockFetchApi.mockReturnValue(
      mockResponse({
        summary: {
          persons: 100,
          conditions: 80,
          drugs: 60,
          measurements: 150,
          procedures: 30,
          visits: 200,
        },
        topConditions: [{ label: "Diabetes", count: 20 }],
        topDrugs: [{ label: "Metformin", count: 15 }],
        topMeasurements: [{ label: "BMI", count: 50 }],
        topProcedures: [{ label: "ECG", count: 10 }],
        genderBreakdown: [
          { gender: "Male", count: 60 },
          { gender: "Female", count: 40 },
        ],
      }),
    );
    render(<AnalyticsPage />);
    await waitFor(() => {
      expect(screen.getByText("100")).toBeInTheDocument();
    });
  });

  it("names the data permit the analysis ran under (Art. 68)", async () => {
    mockFetchApi.mockReturnValue(
      mockResponse({
        summary: {
          persons: 1,
          conditions: 0,
          drugs: 0,
          measurements: 0,
          procedures: 0,
          visits: 0,
        },
        topConditions: [],
        topDrugs: [],
        topMeasurements: [],
        topProcedures: [],
        genderBreakdown: [],
        permit: {
          permitId: "permit-app-1",
          datasetId: "dataset:synthea-fhir-r4-mvd",
          purpose: "SCIENTIFIC_RESEARCH",
          validUntil: "2027-09-17T23:59:59.000Z",
          article: "Regulation (EU) 2025/327, Art. 61(1) and Art. 68",
        },
      }),
    );
    render(<AnalyticsPage />);
    const line = await screen.findByTestId("analytics-permit");
    expect(line).toHaveTextContent("Under data permit permit-app-1");
    expect(line).toHaveTextContent("valid until 2027-09-17");
    expect(line).toHaveTextContent("Art. 68");
  });

  it("shows the gate's reason when a data user holds no permit (Art. 61(1))", async () => {
    mockFetchApi.mockReturnValue(
      Promise.resolve({
        ok: false,
        status: 403,
        json: () =>
          Promise.resolve({
            error: "No data permit covers this analysis",
            reason:
              "did:web:pharmaco.de:research holds no data permit: no health data access body has decided on an access application for this participant.",
            article: "Regulation (EU) 2025/327, Art. 61(1) and Art. 68",
          }),
      }),
    );
    render(<AnalyticsPage />);
    const box = await screen.findByTestId("analytics-error");
    expect(box).toHaveTextContent("No data permit covers this analysis");
    expect(box).toHaveTextContent("holds no data permit");
    expect(box).toHaveTextContent("Art. 61(1)");
    expect(screen.queryByTestId("analytics-permit")).not.toBeInTheDocument();
  });
});

describe("EehrxfPage", () => {
  beforeEach(() => {
    mockFetchApi.mockReset();
  });

  it("renders heading", () => {
    mockFetchApi.mockReturnValue(new Promise(() => {}));
    render(<EehrxfPage />);
    expect(screen.getByText("EEHRxF Profile Alignment")).toBeInTheDocument();
  });

  it("shows loading state", () => {
    mockFetchApi.mockReturnValue(new Promise(() => {}));
    render(<EehrxfPage />);
    expect(screen.getByText(/Loading/i)).toBeInTheDocument();
  });

  it("renders profile data after loading", async () => {
    mockFetchApi.mockReturnValue(
      mockResponse({
        categories: [
          {
            categoryId: "cat1",
            name: "Patient Summary",
            description: "Core patient summary data",
            ehdsDeadline: "2029",
            ehdsGroup: 1,
            article: "Art. 14(1)(a)",
            status: "partial",
            totalResources: 100,
            profileCount: 1,
            tested: 4,
            passed: 3,
            profiles: [
              {
                profileId: "p1",
                name: "Patient (EU core)",
                igName: "HL7 Europe Base and Core",
                igPackage: "hl7.fhir.eu.base#2.0.1",
                fhirVersion: "R4",
                status: "STU 2",
                canonical:
                  "http://hl7.eu/fhir/base/StructureDefinition/patient-eu-core",
                url: "https://example.com",
                baseResource: "Patient",
                coverage: "partial",
                tested: 4,
                passed: 3,
                failed: 1,
                topIssues: ["1x Patient.name: minimum required = 1"],
                resourceCount: 50,
              },
            ],
          },
        ],
        summary: {
          totalCategories: 1,
          totalProfiles: 1,
          testedProfiles: 1,
          passingProfiles: 0,
          resourcesTested: 4,
          resourcesPassed: 3,
          passRatePercent: 75,
          resourceCounts: {},
        },
        validation: {
          validatorVersion: "7.0.5",
          maxPerSource: 20,
          igs: ["hl7.fhir.eu.base#2.0.1"],
        },
      }),
    );
    render(<EehrxfPage />);
    await waitFor(() => {
      expect(screen.getByText("Patient Summary")).toBeInTheDocument();
    });
    expect(screen.getByText("3/4 pass")).toBeInTheDocument();
    // The summary card and the category's meter.
    expect(screen.getAllByText("75%")).toHaveLength(2);
    expect(screen.getByText(/HL7 FHIR Validator 7\.0\.5/)).toBeInTheDocument();
  });

  it("renders a profile seeded before #1144, without validation fields", async () => {
    mockFetchApi.mockReturnValue(
      mockResponse({
        categories: [
          {
            categoryId: "cat1",
            name: "Patient Summary",
            description: "",
            ehdsDeadline: "2029",
            ehdsGroup: 1,
            status: "partial",
            totalResources: 0,
            profileCount: 1,
            profiles: [
              {
                profileId: "p1",
                name: "Old profile",
                igName: "x",
                igPackage: "x",
                fhirVersion: "R4",
                status: "STU",
                url: "",
                baseResource: "Patient",
                coverage: "full",
                resourceCount: 5,
              },
            ],
          },
        ],
        summary: { totalCategories: 1, totalProfiles: 1, resourceCounts: {} },
      }),
    );
    render(<EehrxfPage />);
    await waitFor(() => {
      expect(screen.getByText("Old profile")).toBeInTheDocument();
    });
  });
});
