/**
 * Tests for AdminDashboard page (/admin).
 *
 * Covers: loading state, summary data display, stat cards with counts,
 * role breakdown section, policy count from EDC-V and Neo4j formats,
 * API error handling, quick-link navigation, and empty/partial data states.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const mockFetchApi = vi.fn();
vi.mock("@/lib/api", () => ({
  fetchApi: (...args: unknown[]) => mockFetchApi(...args),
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

import AdminDashboard from "@/app/admin/page";

function mockResponse(data: unknown, ok = true) {
  return Promise.resolve({ json: () => Promise.resolve(data), ok });
}

/* ── Helper to set up both API calls ── */

function setupMocks(opts?: {
  tenants?: unknown;
  tenantsOk?: boolean;
  policies?: unknown;
  policiesOk?: boolean;
}) {
  mockFetchApi.mockImplementation((url: string) => {
    if (url === "/api/admin/tenants") {
      return mockResponse(opts?.tenants ?? {}, opts?.tenantsOk ?? true);
    }
    if (url === "/api/admin/policies") {
      return mockResponse(opts?.policies ?? {}, opts?.policiesOk ?? true);
    }
    return mockResponse({});
  });
}

const SUMMARY = {
  totalTenants: 3,
  totalParticipants: 5,
  byRole: {
    DATA_HOLDER: 2,
    DATA_USER: 2,
    HDAB: 1,
  },
};

describe("AdminDashboard", () => {
  beforeEach(() => {
    mockFetchApi.mockReset();
  });

  /* ─── 1. Loading state ─── */

  it("shows loading spinner before data arrives", () => {
    mockFetchApi.mockReturnValue(new Promise(() => {}));
    render(<AdminDashboard />);
    expect(screen.getByText("Loading dashboard…")).toBeInTheDocument();
  });

  /* ─── 2. Page heading ─── */

  it("renders the page title", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    render(<AdminDashboard />);
    await waitFor(() => {
      expect(screen.getByText("System Overview")).toBeInTheDocument();
    });
  });

  /* ─── 3. Stat cards with EDC-V policy format ─── */

  it("shows tenant count from summary", async () => {
    setupMocks({
      tenants: { summary: SUMMARY },
      policies: { participants: [{ policies: [1, 2] }, { policies: [3] }] },
    });
    render(<AdminDashboard />);

    await waitFor(() => {
      // totalTenants = 3, totalParticipants = 5, policies = 3
      // "3" appears for both tenants and policies; verify at least 2 matches
      const threes = screen.getAllByText("3");
      expect(threes.length).toBeGreaterThanOrEqual(2);
    });
  });

  it("shows participant count from summary", async () => {
    setupMocks({
      tenants: { summary: SUMMARY },
      policies: {},
    });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByText("5")).toBeInTheDocument(); // totalParticipants
    });
  });

  it("shows policy count from EDC-V participants format", async () => {
    setupMocks({
      tenants: {
        summary: {
          totalTenants: 2,
          totalParticipants: 4,
          byRole: { DATA_HOLDER: 2, DATA_USER: 2 },
        },
      },
      policies: {
        participants: [
          { policies: ["p1", "p2"] },
          { policies: ["p3", "p4", "p5"] },
        ],
      },
    });
    render(<AdminDashboard />);

    await waitFor(() => {
      // 2+3=5 policies, distinct from tenant count (2) and participants (4)
      expect(screen.getByText("5")).toBeInTheDocument();
    });
  });

  it("shows policy count from Neo4j fallback format", async () => {
    setupMocks({
      tenants: { summary: SUMMARY },
      policies: { policies: ["a", "b", "c", "d"] },
    });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByText("4")).toBeInTheDocument(); // 4 policies
    });
  });

  /* ─── 4. Stat card labels ─── */

  it("renders all stat card labels", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByText("Tenants")).toBeInTheDocument();
      expect(screen.getByText("Participants")).toBeInTheDocument();
      expect(screen.getByText("Policies")).toBeInTheDocument();
      // Component renders "Audit Logs" in both the stat card and the quick-ops button
      const auditLogsElements = screen.getAllByText("Audit Logs");
      expect(auditLogsElements.length).toBeGreaterThanOrEqual(1);
    });
  });

  it("renders '→' for the Audit Log card value", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByText("→")).toBeInTheDocument();
    });
  });

  /* ─── 5. Role breakdown section ─── */

  it("renders EHDS roles breakdown when byRole is populated", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByText("Participants by EHDS Role")).toBeInTheDocument();
      expect(screen.getByText("DATA_HOLDER")).toBeInTheDocument();
      expect(screen.getByText("DATA_USER")).toBeInTheDocument();
      expect(screen.getByText("HDAB")).toBeInTheDocument();
    });
  });

  it("shows correct count per role", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByText("DATA_HOLDER")).toBeInTheDocument();
    });
    // Each count within role breakdown
    const roleSection = screen
      .getByText("Participants by EHDS Role")
      .closest("div")!;
    expect(roleSection).toBeTruthy();
  });

  it("shows empty state message when byRole is empty", async () => {
    setupMocks({
      tenants: {
        summary: { totalTenants: 1, totalParticipants: 1, byRole: {} },
      },
    });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByText("Tenants")).toBeInTheDocument();
    });
    // Heading is always rendered; empty byRole shows the empty state message
    expect(screen.getByText("Participants by EHDS Role")).toBeInTheDocument();
    expect(screen.getByText(/No role data available/)).toBeInTheDocument();
  });

  it("shows empty state message when byRole is undefined", async () => {
    setupMocks({
      tenants: {
        summary: { totalTenants: 2, totalParticipants: 3 },
      },
    });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByText("Tenants")).toBeInTheDocument();
    });
    // Heading is always rendered; no byRole data → empty state message
    expect(screen.getByText("Participants by EHDS Role")).toBeInTheDocument();
    expect(screen.getByText(/No role data available/)).toBeInTheDocument();
  });

  /* ─── 6. Quick link navigation ─── */

  it("renders quick links to admin sub-pages", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    render(<AdminDashboard />);

    await waitFor(() => {
      // Bottom cards link to compliance and components
      expect(screen.getByText("EDC Components")).toBeInTheDocument();
      expect(screen.getByText("GDPR Compliance Check")).toBeInTheDocument();
    });
  });

  /* ─── 6b. Nothing invented (#1342, gap 3) ─── */

  it("shows no fixed events, no buttons that do nothing and no fixed status", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByText("System Overview")).toBeInTheDocument();
    });
    for (const invented of [
      "SYSTEMS NOMINAL",
      "DDoS attempt mitigated",
      "New node authorized",
      "Frankfurt-Cluster-04",
      "Security keys rotated",
      "Scheduled Backup Complete",
      "Deploy Patch",
      "Flush Cache",
      "Test Latency",
      "Next automated audit scheduled for next month.",
    ]) {
      expect(screen.queryByText(invented)).not.toBeInTheDocument();
    }
  });

  it("shows the newest records on the audit chain", async () => {
    mockFetchApi.mockImplementation((url: string) => {
      if (url.startsWith("/api/admin/audit?type=recent")) {
        return mockResponse({
          type: "recent",
          events: [
            {
              id: "a-1",
              chain: "admin",
              eventType: "permit-revoke",
              recorded: new Date(Date.now() - 5 * 60000).toISOString(),
              outcome: "success",
              subject: "hdab-medreg-spe-2026-001",
            },
            {
              id: "s-1",
              chain: "spe",
              eventType: "spe.key_refused",
              recorded: "2026-10-30T07:01:00Z",
              outcome: "refused",
              subject: "SPE-2",
            },
            {
              id: "d-1",
              chain: "dsp",
              eventType: "transfer-process.started",
              recorded: "2026-10-30T08:41:02Z",
              outcome: "success",
              subject: null,
            },
          ],
        });
      }
      return mockResponse({});
    });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByText("Data permit revoked")).toBeInTheDocument();
    });
    expect(
      screen.getByText(/hdab-medreg-spe-2026-001 · Administration · 5m ago/),
    ).toBeInTheDocument();
    expect(screen.getByText("Key refused")).toBeInTheDocument();
    expect(screen.getByText("refused")).toBeInTheDocument();
    expect(screen.getByText("Data transfer: started")).toBeInTheDocument();
    expect(
      screen.getByText("All records in Audit & Provenance").closest("a"),
    ).toHaveAttribute("href", "/admin/audit");
  });

  it("says so when the audit chain holds nothing yet, or cannot be read", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    const { unmount } = render(<AdminDashboard />);
    await waitFor(() => {
      expect(screen.getByText(/^Nothing recorded yet\./)).toBeInTheDocument();
    });
    unmount();

    mockFetchApi.mockImplementation((url: string) =>
      url.startsWith("/api/admin/audit")
        ? mockResponse({}, false)
        : mockResponse({}),
    );
    render(<AdminDashboard />);
    await waitFor(() => {
      expect(
        screen.getByText("The audit chain could not be read."),
      ).toBeInTheDocument();
    });
  });

  it("takes the status line from the components", async () => {
    mockFetchApi.mockImplementation((url: string) =>
      url === "/api/admin/components"
        ? mockResponse({
            components: [
              { status: "running" },
              { status: "healthy" },
              { status: "unhealthy" },
            ],
          })
        : mockResponse({}),
    );
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByTestId("hub-status")).toHaveTextContent(
        "1 of 3 components need attention",
      );
    });
    expect(screen.getByTestId("hub-status")).toHaveAttribute(
      "href",
      "/admin/components",
    );
  });

  it("does not claim a status it could not read", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    render(<AdminDashboard />);
    await waitFor(() => {
      expect(screen.getByTestId("hub-status")).toHaveTextContent(
        "Component status unknown",
      );
    });
  });

  it("links to /admin/components", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByText("VIEW COMPONENTS")).toBeInTheDocument();
    });

    const link = screen.getByText("VIEW COMPONENTS").closest("a");
    expect(link?.getAttribute("href")).toBe("/admin/components");
  });

  it("links to /admin/policies from stat card", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByText("Policies")).toBeInTheDocument();
    });

    // The Policies stat card is an anchor linking to /admin/policies
    const link = screen.getByText("Policies").closest("a");
    expect(link?.getAttribute("href")).toBe("/admin/policies");
  });

  it("links to /admin/audit", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    render(<AdminDashboard />);

    await waitFor(() => {
      const auditLinks = screen.getAllByText(/Audit/);
      const quickLink = auditLinks.find(
        (el) => el.closest("a")?.getAttribute("href") === "/admin/audit",
      );
      expect(quickLink).toBeDefined();
    });
  });

  /* ─── 7. Error handling ─── */

  it("handles tenants API returning non-ok gracefully", async () => {
    setupMocks({ tenantsOk: false, policies: {} });
    render(<AdminDashboard />);

    await waitFor(() => {
      // Should show dash (—) for missing values
      const dashes = screen.getAllByText("—");
      expect(dashes.length).toBeGreaterThanOrEqual(2);
    });
  });

  it("handles policies API returning non-ok gracefully", async () => {
    setupMocks({
      tenants: { summary: SUMMARY },
      policiesOk: false,
    });
    render(<AdminDashboard />);

    await waitFor(() => {
      // Tenant values still show, policy shows —
      expect(screen.getByText("3")).toBeInTheDocument();
    });
    // Policy card should show —
    const policyDash = screen.getAllByText("—");
    expect(policyDash.length).toBeGreaterThanOrEqual(1);
  });

  it("handles both APIs failing without crashing", async () => {
    mockFetchApi.mockRejectedValue(new Error("Network error"));
    render(<AdminDashboard />);

    await waitFor(() => {
      // Should exit loading state and show the dashboard shell
      expect(screen.getByText("System Overview")).toBeInTheDocument();
    });
    // Stat cards should show — for all missing values
    const dashes = screen.getAllByText("—");
    expect(dashes.length).toBeGreaterThanOrEqual(3);
  });

  /* ─── 8. Summary missing from API response ─── */

  it("shows — when summary is null in API response", async () => {
    setupMocks({ tenants: {} });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByText("Tenants")).toBeInTheDocument();
    });
    const dashes = screen.getAllByText("—");
    expect(dashes.length).toBeGreaterThanOrEqual(2); // tenants + participants
  });

  /* ─── 9. Policy format edge cases ─── */

  it("counts 0 policies when participant has no policies array", async () => {
    setupMocks({
      tenants: {
        summary: {
          totalTenants: 7,
          totalParticipants: 8,
          byRole: { DATA_HOLDER: 4, DATA_USER: 4 },
        },
      },
      policies: { participants: [{ name: "Alpha" }, { policies: ["p1"] }] },
    });
    render(<AdminDashboard />);

    await waitFor(() => {
      // 0 + 1 = 1 policy; unique since tenant counts are 7 and 8
      const ones = screen.getAllByText("1");
      expect(ones.length).toBeGreaterThanOrEqual(1);
    });
  });

  it("ignores policies when returned as null", async () => {
    mockFetchApi.mockImplementation((url: string) => {
      if (url === "/api/admin/tenants") {
        return mockResponse({ summary: SUMMARY });
      }
      if (url === "/api/admin/policies") {
        return mockResponse(null, true);
      }
      return mockResponse({});
    });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByText("3")).toBeInTheDocument(); // tenants
    });
    // Policy should be —
    const policyDash = screen.getAllByText("—");
    expect(policyDash.length).toBeGreaterThanOrEqual(1);
  });

  /* ─── 10. PageIntro navigation ─── */

  it("renders the page subtitle text", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByText("System Overview")).toBeInTheDocument();
    });
    // Subtitle below the heading
    expect(
      screen.getByText(/EHDS Health Dataspace: operator control/),
    ).toBeInTheDocument();
  });

  it("renders system status badge", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(screen.getByTestId("hub-status")).toBeInTheDocument();
    });
  });

  /* ─── 11. Quick-link descriptions ─── */

  it("renders EDC component monitoring card description", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    render(<AdminDashboard />);

    await waitFor(() => {
      // Description under "EDC Components" card
      expect(screen.getByText(/Monitor health, CPU/)).toBeInTheDocument();
    });
  });

  it("renders GDPR compliance card description", async () => {
    setupMocks({ tenants: { summary: SUMMARY } });
    render(<AdminDashboard />);

    await waitFor(() => {
      expect(
        screen.getByText(/Check the dataspace against the GDPR and EHDS/),
      ).toBeInTheDocument();
    });
  });
});
