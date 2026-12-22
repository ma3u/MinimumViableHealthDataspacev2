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
 * The published security and data-protection reports: /docs/security and
 * /docs/security/<slug>, rendered from ui/src/content/published-docs.json.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { existsSync } from "node:fs";
import { join } from "node:path";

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

vi.mock("@/components/MermaidDiagram", () => ({
  default: ({ chart }: { chart: string }) => (
    <pre data-testid="mermaid-diagram">{chart}</pre>
  ),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import SecurityDocsPage from "@/app/docs/security/page";
import SecurityDocPage, {
  generateStaticParams,
} from "@/app/docs/security/[slug]/page";
import { securityDocs } from "@/lib/docs/security-docs";
import { publishedDocs } from "@/lib/docs/published-docs";

describe("the published reports", () => {
  it("are the nine reports, each with a title, a summary, a source and a body", () => {
    expect(securityDocs.map((d) => d.slug)).toEqual([
      "security-test-report",
      "threat-model-hub",
      "threat-model-klarbefund",
      "klarbefund-self-assessment",
      "klarbefund-evidence",
      "report-for-health-insurers",
      "klarbefund-run-on-mac",
      "bsi-c5-gap-analysis",
      "sbom",
    ]);
    for (const d of securityDocs) {
      expect(d.title.length).toBeGreaterThan(5);
      expect(d.summary.length).toBeGreaterThan(20);
      expect(d.source).toMatch(/^docs\/.+\.md$/);
      expect(d.markdown.length).toBeGreaterThan(500);
    }
  });

  it("link only to reports that are published, never to a bare .md file", () => {
    const routes = new Set(
      publishedDocs.map((d) => `/docs/${d.section}/${d.slug}`),
    );
    for (const d of securityDocs) {
      for (const [, target] of d.markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (target.startsWith("/docs/")) {
          expect(
            routes.has(target.split("#")[0]),
            `${d.slug} links to ${target}`,
          ).toBe(true);
        } else if (target.startsWith("__BASE_PATH__/published-docs/")) {
          const file = target.slice("__BASE_PATH__/".length);
          expect(
            existsSync(join(__dirname, "../../../public", file)),
            `${d.slug} embeds ${file}, which is not copied to public/`,
          ).toBe(true);
        } else {
          expect(target, `${d.slug} keeps a relative link: ${target}`).toMatch(
            /^(https?:|#)/,
          );
        }
      }
    }
  });
});

describe("SecurityDocsPage", () => {
  it("lists every report with a link to its page", () => {
    render(<SecurityDocsPage />);
    expect(
      screen.getByRole("heading", { name: /Security and Data Protection/ }),
    ).toBeInTheDocument();
    for (const d of securityDocs) {
      expect(screen.getByText(d.title).closest("a")).toHaveAttribute(
        "href",
        `/docs/security/${d.slug}`,
      );
    }
  });

  it("states the findings' status after the fixes", () => {
    render(<SecurityDocsPage />);
    expect(screen.getByText(/nine are closed/)).toBeInTheDocument();
  });

  it("links each command to the file it runs, and the Vault decision and CodeQL workflows", () => {
    render(<SecurityDocsPage />);
    const blob =
      "https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main";
    expect(
      screen.getByText("scripts/security/scan-repo.sh").closest("a"),
    ).toHaveAttribute("href", `${blob}/scripts/security/scan-repo.sh`);
    expect(
      screen
        .getByText("cd apps/ios && swift test --filter SecurityPostureTests")
        .closest("a"),
    ).toHaveAttribute(
      "href",
      "https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/SecurityPostureTests.swift",
    );
    expect(screen.getByRole("link", { name: /^Vault/ })).toHaveAttribute(
      "href",
      `${blob}/docs/ADRs/ADR-046-vault-keeps-its-state-on-the-flexible-server.md`,
    );
    expect(screen.getByRole("link", { name: "Swift" })).toHaveAttribute(
      "href",
      "https://github.com/ma3u/relate-hackathon-team/blob/main/.github/workflows/codeql-swift.yml",
    );
  });
});

describe("SecurityDocPage", () => {
  it("prerenders one page per report", () => {
    expect(generateStaticParams().map((p) => p.slug)).toEqual(
      securityDocs.map((d) => d.slug),
    );
  });

  it("renders the security test report with its findings table", async () => {
    render(
      await SecurityDocPage({
        params: Promise.resolve({ slug: "security-test-report" }),
      }),
    );
    expect(
      screen.getByRole("heading", { level: 1, name: /Security test report/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /^\d+\. Findings$/ }),
    ).toHaveAttribute("id", "findings");
    expect(screen.getByText("F10")).toBeInTheDocument();
    expect(screen.getByText(/on GitHub/).closest("a")).toHaveAttribute(
      "href",
      "https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/docs/security/security-test-report-2026-10-15.md",
    );
  });

  it("answers an unknown slug with not found", async () => {
    await expect(
      SecurityDocPage({ params: Promise.resolve({ slug: "nope" }) }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
