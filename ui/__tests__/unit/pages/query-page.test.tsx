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
 * Unit tests for /query page (Phase 24 additions)
 *
 * Tests: ODRL scope indicator, GraphRAG method badge,
 * ODRL enforced badge, and NLQ query flow.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// Mock fetchApi — controls what the page receives on mount
const mockFetchApi = vi.fn();
vi.mock("@/lib/api", () => ({
  fetchApi: (...args: unknown[]) => mockFetchApi(...args),
}));

import NlqPage from "@/app/query/page";

function mockFetchApiResponses(
  overrides: Partial<Record<string, unknown>> = {},
) {
  const defaults: Record<string, unknown> = {
    "/api/nlq": { templates: [] },
    "/api/federated": { totals: null },
    "/api/odrl/scope": {
      participantId: "did:web:pharmaco.de:research",
      participantName: "PharmaCo Research AG",
      permissions: ["scientific_research", "statistics"],
      prohibitions: ["re_identification"],
      accessibleDatasets: ["dataset-synthea-fhir-r4-2026"],
      temporalLimit: "2027-12-31T23:59:59",
      policyIds: ["policy-1"],
      hasActiveContract: true,
      hdabApproved: true,
    },
    ...overrides,
  };

  mockFetchApi.mockImplementation((url: string, _opts?: unknown) => {
    const data = defaults[url] ?? null;
    return Promise.resolve({
      ok: data !== null,
      json: () => Promise.resolve(data),
    });
  });
}

describe("NlqPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should render the page title", async () => {
    mockFetchApiResponses();
    render(<NlqPage />);
    expect(screen.getByText("Natural Language Query")).toBeInTheDocument();
  });

  it("should fetch ODRL scope on mount", async () => {
    mockFetchApiResponses();
    render(<NlqPage />);

    await waitFor(() => {
      expect(mockFetchApi).toHaveBeenCalledWith("/api/odrl/scope");
    });
  });

  it("should display ODRL policy scope indicator", async () => {
    mockFetchApiResponses();
    render(<NlqPage />);

    await waitFor(() => {
      expect(screen.getByText("Policy Scope")).toBeInTheDocument();
    });
    expect(screen.getByText("Active Contract")).toBeInTheDocument();
    expect(screen.getByText("HDAB Approved")).toBeInTheDocument();
  });

  it("should display permissions from ODRL scope", async () => {
    mockFetchApiResponses();
    render(<NlqPage />);

    await waitFor(() => {
      expect(screen.getByText("scientific_research")).toBeInTheDocument();
    });
    expect(screen.getByText("statistics")).toBeInTheDocument();
  });

  it("should display prohibitions from ODRL scope", async () => {
    mockFetchApiResponses();
    render(<NlqPage />);

    await waitFor(() => {
      expect(screen.getByText("re_identification")).toBeInTheDocument();
    });
  });

  it("should display accessible datasets from ODRL scope", async () => {
    mockFetchApiResponses();
    render(<NlqPage />);

    await waitFor(() => {
      expect(
        screen.getByText("dataset-synthea-fhir-r4-2026"),
      ).toBeInTheDocument();
    });
  });

  it("should display temporal limit", async () => {
    mockFetchApiResponses();
    render(<NlqPage />);

    await waitFor(() => {
      expect(screen.getByText("2027-12-31T23:59:59")).toBeInTheDocument();
    });
  });

  it("should not show policy scope when ODRL scope fetch fails", async () => {
    mockFetchApiResponses({
      "/api/odrl/scope": null,
    });
    render(<NlqPage />);

    // Give time for fetch to resolve
    await waitFor(() => {
      expect(mockFetchApi).toHaveBeenCalledWith("/api/odrl/scope");
    });

    expect(screen.queryByText("Policy Scope")).not.toBeInTheDocument();
  });

  it("should render example question buttons", async () => {
    mockFetchApiResponses();
    render(<NlqPage />);

    expect(
      screen.getByText("How many patients are there?"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("What are the top 10 conditions?"),
    ).toBeInTheDocument();
  });

  it("should submit query on Ask button click", async () => {
    mockFetchApiResponses();
    render(<NlqPage />);

    const input = screen.getByPlaceholderText(
      /ask a question about the health data/i,
    );
    const askButton = screen.getByText("Ask");

    // Simulate query submission
    mockFetchApi.mockImplementation(
      (url: string, opts?: { method?: string }) => {
        if (url === "/api/nlq" && opts?.method === "POST") {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                question: "How many patients?",
                cypher: "MATCH (p:Patient) RETURN count(p)",
                method: "template",
                templateName: "patient_count",
                federated: false,
                results: [{ count: 127 }],
                totalRows: 1,
                odrlEnforced: true,
              }),
          });
        }
        // Default mount responses
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ templates: [] }),
        });
      },
    );

    await userEvent.type(input, "How many patients?");
    await userEvent.click(askButton);

    await waitFor(() => {
      expect(screen.getByText("Template: patient_count")).toBeInTheDocument();
    });
    expect(screen.getByText("1 row")).toBeInTheDocument();
  });

  it("should show ODRL Enforced badge when result has odrlEnforced", async () => {
    mockFetchApiResponses();

    // Override NLQ POST to return odrlEnforced result
    mockFetchApi.mockImplementation(
      (url: string, opts?: { method?: string }) => {
        if (url === "/api/nlq" && opts?.method === "POST") {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                question: "Test",
                cypher: "MATCH (n) RETURN n",
                method: "llm",
                federated: false,
                results: [],
                totalRows: 0,
                odrlEnforced: true,
              }),
          });
        }
        if (url === "/api/odrl/scope") {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                participantId: "did:web:test",
                permissions: [],
                prohibitions: [],
                accessibleDatasets: [],
                temporalLimit: null,
                policyIds: [],
                hasActiveContract: false,
                hdabApproved: false,
              }),
          });
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ templates: [] }),
        });
      },
    );

    render(<NlqPage />);

    const input = screen.getByPlaceholderText(
      /ask a question about the health data/i,
    );
    await userEvent.type(input, "Test query");
    await userEvent.click(screen.getByText("Ask"));

    await waitFor(() => {
      expect(screen.getByText("ODRL Enforced")).toBeInTheDocument();
    });
  });

  it("says how many values k-anonymity withheld from a federated answer", async () => {
    mockFetchApiResponses();
    mockFetchApi.mockImplementation(
      (url: string, opts?: { method?: string }) => {
        if (url === "/api/nlq" && opts?.method === "POST") {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                question: "What is the age distribution?",
                cypher: "MATCH (p:Patient) RETURN count(*) AS count",
                method: "template",
                templateName: "age_distribution",
                federated: true,
                results: [
                  { _source: "SPE-1", ageGroup: "0-17", count: "<5" },
                  { _source: "SPE-2", ageGroup: "0-17", count: "<5" },
                ],
                totalRows: 2,
                minKApplied: 5,
                filtered: 2,
                aggregateSuppressed: false,
                suppressionReason: "small_cells",
              }),
          });
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ templates: [] }),
        });
      },
    );

    render(<NlqPage />);
    await userEvent.type(
      screen.getByPlaceholderText(/ask a question about the health data/i),
      "What is the age distribution?",
    );
    await userEvent.click(screen.getByText("Ask"));

    await waitFor(() => {
      expect(screen.getByTestId("k-anonymity-badge")).toHaveTextContent(
        "k = 5: 2 values suppressed",
      );
    });
    expect(screen.getByTestId("k-anonymity-note")).toHaveTextContent(
      "Counts below 5 are shown as <5",
    );
  });

  it("says why a small cohort has no data quality figures (#1581)", async () => {
    mockFetchApiResponses({
      "/api/nlq": {
        templates: [],
        question: "q",
        cypher: "RETURN 1",
        method: "template",
        results: [],
        totalRows: 0,
        dataQuality: {
          snomedCoveragePct: 97,
          rxnormCoveragePct: 64.2,
          totalConditions: 6080,
          totalMedicationRequests: 9325,
          cohortWithheldBelow: 5,
        },
      },
    });
    render(<NlqPage />);
    await userEvent.type(
      screen.getByPlaceholderText(/ask a question about the health data/i),
      "q",
    );
    await userEvent.click(screen.getByText("Ask"));

    await waitFor(() => {
      expect(screen.getByTestId("cohort-withheld-note")).toHaveTextContent(
        "number fewer than 5",
      );
    });
    expect(screen.queryByText("Cohort size")).not.toBeInTheDocument();
    expect(screen.getByText("Across the whole graph")).toBeInTheDocument();
  });

  it("says why a federated list of records about persons is withheld (#1236)", async () => {
    mockFetchApiResponses();
    mockFetchApi.mockImplementation(
      (url: string, opts?: { method?: string }) => {
        if (url === "/api/nlq" && opts?.method === "POST") {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                question: "Show me patients by gender",
                cypher: "MATCH (p:Patient) RETURN p.gender AS gender",
                method: "template",
                federated: true,
                results: [],
                totalRows: 0,
                minKApplied: 5,
                filtered: 0,
                aggregateSuppressed: true,
                suppressionReason: "row_level_in_federation",
              }),
          });
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ templates: [] }),
        });
      },
    );

    render(<NlqPage />);
    await userEvent.type(
      screen.getByPlaceholderText(/ask a question about the health data/i),
      "Show me patients by gender",
    );
    await userEvent.click(screen.getByText("Ask"));

    await waitFor(() => {
      expect(screen.getByTestId("k-anonymity-note")).toHaveTextContent(
        "only counts are shared",
      );
    });
  });

  it("should show GraphRAG badge for graphrag method results", async () => {
    mockFetchApiResponses();

    mockFetchApi.mockImplementation(
      (url: string, opts?: { method?: string }) => {
        if (url === "/api/nlq" && opts?.method === "POST") {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                question: "Find diabetes datasets",
                cypher: "MATCH (d:HealthDataset)...",
                method: "graphrag",
                federated: false,
                results: [{ title: "Diabetes Cohort" }],
                totalRows: 1,
              }),
          });
        }
        return Promise.resolve({
          ok: false,
          json: () => Promise.resolve(null),
        });
      },
    );

    render(<NlqPage />);

    const input = screen.getByPlaceholderText(
      /ask a question about the health data/i,
    );
    await userEvent.type(input, "Find diabetes datasets");
    await userEvent.click(screen.getByText("Ask"));

    await waitFor(() => {
      expect(screen.getByText("GraphRAG")).toBeInTheDocument();
    });
  });

  it("should show federated stats in header when available", async () => {
    mockFetchApiResponses({
      "/api/federated": {
        speCount: 3,
        totals: {
          patients: 127,
          encounters: 450,
          conditions: 312,
          observations: 1200,
        },
        spes: [],
      },
    });

    render(<NlqPage />);

    await waitFor(() => {
      expect(screen.getByText("127")).toBeInTheDocument();
    });
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("SPEs")).toBeInTheDocument();
    expect(screen.getByText("Patients")).toBeInTheDocument();
  });

  it("shows a suppressed feasibility count as <k, per SPE and in the header (ADR-094)", async () => {
    mockFetchApiResponses({
      "/api/federated": {
        speCount: 2,
        totals: {
          patients: 12,
          encounters: 450,
          conditions: "<5",
          observations: 1200,
        },
        aggregatedConditions: [],
        aggregatedGenders: [],
        perSpe: [
          {
            source: "SPE-1",
            patients: 12,
            encounters: 450,
            conditions: 4096,
            observations: 1200,
          },
          {
            source: "SPE-2",
            patients: "<5",
            encounters: 7,
            conditions: "<5",
            observations: 9,
          },
        ],
        minKApplied: 5,
        filtered: 3,
      },
    });

    render(<NlqPage />);

    await waitFor(() => {
      expect(screen.getByText("SPE-2")).toBeInTheDocument();
    });
    // Header total, SPE-2 patients and SPE-2 conditions: the suppressed form.
    expect(screen.getAllByText("<5")).toHaveLength(3);
    // A number is still grouped as before.
    expect(screen.getByText((4096).toLocaleString())).toBeInTheDocument();
    expect(screen.getByTestId("stats-k-anonymity-note")).toHaveTextContent(
      "Counts below 5 are shown as <5",
    );
  });

  it("should handle query error gracefully", async () => {
    mockFetchApiResponses();

    mockFetchApi.mockImplementation(
      (url: string, opts?: { method?: string }) => {
        if (url === "/api/nlq" && opts?.method === "POST") {
          return Promise.reject(new Error("Network error"));
        }
        return Promise.resolve({
          ok: false,
          json: () => Promise.resolve(null),
        });
      },
    );

    render(<NlqPage />);

    const input = screen.getByPlaceholderText(
      /ask a question about the health data/i,
    );
    await userEvent.type(input, "Test query");
    await userEvent.click(screen.getByText("Ask"));

    await waitFor(() => {
      expect(screen.getByText("Network error")).toBeInTheDocument();
    });
  });

  it("should toggle federated mode", async () => {
    mockFetchApiResponses();
    render(<NlqPage />);

    const federatedBtn = screen.getByText("Federated");
    await userEvent.click(federatedBtn);

    // After clicking, the button should have the active styles
    expect(federatedBtn.closest("button")).toHaveClass("bg-blue-500/20");
  });

  it("shows the gate's reason and article when the query is refused (Art. 61(1))", async () => {
    mockFetchApiResponses();
    render(<NlqPage />);
    const input = screen.getByPlaceholderText(
      /ask a question about the health data/i,
    );

    mockFetchApi.mockImplementation(
      (url: string, opts?: { method?: string }) => {
        if (url === "/api/nlq" && opts?.method === "POST") {
          return Promise.resolve({
            ok: false,
            status: 403,
            json: () =>
              Promise.resolve({
                error: "No data permit covers this query",
                reason:
                  "Data permit permit-app-1 for dataset:synthea-fhir-r4-mvd was revoked on 2026-09-16 (Art. 63(3)): output left the SPE with identifiers.",
                article: "Regulation (EU) 2025/327, Art. 61(1) and Art. 68",
                odrlEnforced: true,
              }),
          });
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ templates: [] }),
        });
      },
    );

    await userEvent.type(input, "How many patients?");
    await userEvent.click(screen.getByText("Ask"));

    const box = await screen.findByTestId("nlq-error");
    expect(box).toHaveTextContent("No data permit covers this query");
    expect(box).toHaveTextContent("revoked on 2026-09-16 (Art. 63(3))");
    expect(box).toHaveTextContent("Art. 61(1)");
  });

  it("lists the data permits the scope is derived from (Art. 68)", async () => {
    mockFetchApiResponses({
      "/api/odrl/scope": {
        participantId: "did:web:pharmaco.de:research",
        participantName: "PharmaCo Research AG",
        permissions: ["scientific_research"],
        prohibitions: [],
        accessibleDatasets: ["dataset:synthea-fhir-r4-mvd"],
        temporalLimit: "2027-12-31T23:59:59.000Z",
        policyIds: [],
        hasActiveContract: false,
        hdabApproved: true,
        permits: [
          {
            permitId: "hdab-decision-medreg-2025-001",
            datasetId: "dataset:synthea-fhir-r4-mvd",
            datasetTitle: "Synthea Synthetic FHIR R4 Patient Cohort",
            purpose: "SCIENTIFIC_RESEARCH",
            validUntil: "2027-12-31T23:59:59.000Z",
          },
        ],
      },
    });
    render(<NlqPage />);

    const permits = await screen.findByTestId("scope-permits");
    expect(permits).toHaveTextContent("Data permits (Art. 68)");
    expect(permits).toHaveTextContent("hdab-decision-medreg-2025-001");
    expect(permits).toHaveTextContent(
      "for Synthea Synthetic FHIR R4 Patient Cohort",
    );
    expect(permits).toHaveTextContent("valid until 2027-12-31");
  });

  describe("a workspace that is still starting (ADR-072)", () => {
    const COLD = {
      error: "SPE-1 is starting (cold start, about 3 to 4 minutes)",
      spe: { id: "SPE-1", state: "starting", etaSeconds: 240 },
      spes: [{ id: "SPE-1", state: "starting", etaSeconds: 240 }],
      started: true,
    };
    const coldReply = () =>
      Promise.resolve({
        ok: false,
        status: 503,
        json: () => Promise.resolve(COLD),
      });

    it("says the workspace is starting instead of the federated statistics", async () => {
      mockFetchApiResponses();
      const base = mockFetchApi.getMockImplementation()!;
      mockFetchApi.mockImplementation((url: string, opts?: unknown) =>
        url === "/api/federated" ? coldReply() : base(url, opts),
      );
      render(<NlqPage />);
      const notice = await screen.findByRole("status", {
        name: "Secure processing environment not ready",
      });
      expect(notice).toHaveTextContent(
        "SPE-1 is starting (cold start, about 3 to 4 minutes): attesting, releasing the key, loading the data. Try again in a few minutes.",
      );
    });

    it("answers a federated question with the cold-start message, not an error", async () => {
      mockFetchApiResponses();
      const base = mockFetchApi.getMockImplementation()!;
      mockFetchApi.mockImplementation((url: string, opts?: unknown) =>
        url === "/api/nlq" && (opts as { method?: string })?.method === "POST"
          ? Promise.resolve({
              ok: false,
              status: 503,
              json: () =>
                Promise.resolve({
                  ...COLD,
                  spe: { id: "SPE-2", state: "stopped", etaSeconds: 240 },
                  spes: [{ id: "SPE-2", state: "stopped", etaSeconds: 240 }],
                  started: false,
                }),
            })
          : base(url, opts),
      );
      render(<NlqPage />);
      await userEvent.type(
        screen.getByLabelText("Ask a question about the health data"),
        "How many patients per SPE?{enter}",
      );
      const notice = await screen.findByRole("status", {
        name: "Secure processing environment not ready",
      });
      expect(notice).toHaveTextContent(
        "SPE-2 is stopped. An operator or the access body can start it.",
      );
      expect(screen.queryByTestId("nlq-error")).toBeNull();
    });
  });
});
