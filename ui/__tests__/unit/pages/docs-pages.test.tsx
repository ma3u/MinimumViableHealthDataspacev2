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
 * Tests for Docs pages: Hub, Developer Guide, Architecture, User Guide
 */
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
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

// Mock MermaidDiagram for pages that use it
vi.mock("@/components/MermaidDiagram", () => ({
  default: ({
    chart,
    caption,
  }: {
    chart: string;
    caption?: React.ReactNode;
  }) => (
    <div data-testid="mermaid-diagram">{caption && <span>{caption}</span>}</div>
  ),
}));

import DocsPage from "@/app/docs/page";
import DeveloperPage from "@/app/docs/developer/page";
import ArchitecturePage from "@/app/docs/architecture/page";
import UserGuidePage from "@/app/docs/user-guide/page";

describe("DocsPage (Hub)", () => {
  it("renders heading", () => {
    render(<DocsPage />);
    expect(screen.getByText("Documentation")).toBeInTheDocument();
  });

  it("renders section cards", () => {
    render(<DocsPage />);
    expect(screen.getByText("User Guide")).toBeInTheDocument();
    expect(screen.getByText("Developer Guide")).toBeInTheDocument();
    expect(screen.getByText("Architecture")).toBeInTheDocument();
    expect(
      screen.getByText("Security and Data Protection").closest("a"),
    ).toHaveAttribute("href", "/docs/security");
    expect(screen.getByText("Klarbefund").closest("a")).toHaveAttribute(
      "href",
      "/docs/klarbefund",
    );
    expect(screen.getByText("Operations").closest("a")).toHaveAttribute(
      "href",
      "/docs/operations",
    );
    expect(screen.getByText("Roadmap").closest("a")).toHaveAttribute(
      "href",
      "/docs/roadmap",
    );
    expect(screen.getByText("EHDS Regulation").closest("a")).toHaveAttribute(
      "href",
      "/docs/ehds",
    );
  });

  it("renders correct links", () => {
    render(<DocsPage />);
    expect(screen.getByText("User Guide").closest("a")).toHaveAttribute(
      "href",
      "/docs/user-guide",
    );
    expect(screen.getByText("Developer Guide").closest("a")).toHaveAttribute(
      "href",
      "/docs/developer",
    );
    expect(screen.getByText("Architecture").closest("a")).toHaveAttribute(
      "href",
      "/docs/architecture",
    );
  });

  it("links a source a card cites without putting a link inside the card's link", () => {
    render(<DocsPage />);
    const art105 = screen.getByRole("link", { name: "EHDS dates" });
    expect(art105).toHaveAttribute(
      "href",
      "https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_105",
    );
    expect(art105.parentElement?.closest("a")).toBeNull();
    expect(screen.getByRole("link", { name: "ArchiMate 3.2" })).toHaveAttribute(
      "href",
      "https://pubs.opengroup.org/architecture/archimate32-doc/",
    );
  });

  it("calls the hub a demonstrator on EDC 1.0 that provisions participants itself (ADR-078), CFM only in the cfm profile (ADR-085)", () => {
    render(<DocsPage />);
    expect(screen.queryByText(/EHDS-compliant/)).not.toBeInTheDocument();
    expect(
      screen.getByText(/A demonstrator aligned with the/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Eclipse EDC 1.0" }),
    ).toHaveAttribute(
      "href",
      "https://github.com/eclipse-edc/Connector/releases/tag/v1.0.0",
    );
    expect(screen.getByRole("link", { name: "ADR-078" })).toHaveAttribute(
      "href",
      expect.stringContaining(
        "docs/ADRs/ADR-078-edc-1-on-container-apps-without-cfm.md",
      ),
    );
    expect(screen.queryByText(/edc018/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "cfm profile" })).toHaveAttribute(
      "href",
      "/docs/developer/stack-and-environment#compose-profiles",
    );
    expect(screen.getByRole("link", { name: "ADR-085" })).toHaveAttribute(
      "href",
      expect.stringContaining(
        "docs/ADRs/ADR-085-cfm-stays-as-eclipse-cfm-releases.md",
      ),
    );
  });
});

describe("DeveloperPage", () => {
  it("answers a newcomer's questions in order: what, start, ship, find", () => {
    const { container } = render(<DeveloperPage />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Developer Guide" }),
    ).toBeInTheDocument();
    expect([...container.querySelectorAll("h2")].map((h) => h.id)).toEqual([
      "system",
      "quick-start",
      "lifecycle",
      "checks",
      "claude",
      "project-structure",
      "conventions",
      "find",
      "releases",
    ]);
  });

  it("stays short enough to read in one go", () => {
    const { container } = render(<DeveloperPage />);
    // It was 5,666 words once. Details belong in the documents it links to.
    const words = (container.textContent ?? "").split(/\s+/).length;
    expect(words).toBeLessThan(1200);
  });

  it("draws both ways to share data, with and without the connector", () => {
    render(<DeveloperPage />);
    const ways = within(
      screen.getByRole("list", { name: "Two ways to share data" }),
    );
    const [without, withIt] = [
      "Without a connector",
      /^With the connector/,
    ].map((name) => ways.getByText(name).closest("li") as HTMLElement);
    expect(without).toHaveTextContent(/catalogue.*access body.*secure/);
    expect(without).not.toHaveTextContent(/DCP|Dataspace Protocol/);
    expect(withIt).toHaveTextContent(/DCP.*Dataspace Protocol.*permit/);
  });

  it("cites the articles behind the claim that no connector is required", () => {
    render(<DeveloperPage />);
    for (const [name, article] of [
      ["Art. 60", 60],
      ["Art. 73", 73],
      ["Art. 75(12)", 75],
    ] as const) {
      expect(screen.getByRole("link", { name })).toHaveAttribute(
        "href",
        `https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_${article}`,
      );
    }
  });

  it("says which app does not send to the hub", () => {
    render(<DeveloperPage />);
    const android = screen.getByRole("link", { name: "Android app" });
    expect(android.closest("li")).toHaveTextContent(/not to the hub/);
  });

  it("says who does each step from idea to live, and a person merges", () => {
    render(<DeveloperPage />);
    const steps = within(
      screen.getByRole("list", { name: "From idea to live" }),
    )
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(steps).toHaveLength(5);
    expect(steps[3]).toMatch(/^Merge.*Person$/);
    expect(steps[4]).toMatch(/^Live.*Automatic$/);
  });

  it("links only to repository files and folders that exist", () => {
    const { container } = render(<DeveloperPage />);
    const root = join(__dirname, "../../../..");
    const paths = [...container.querySelectorAll("a[href]")]
      .map((a) => a.getAttribute("href")!)
      .map(
        (h) =>
          /MinimumViableHealthDataspacev2\/(?:blob|tree)\/main\/([^#]+)/.exec(
            h,
          )?.[1],
      )
      .filter((x): x is string => !!x);
    expect(paths.length).toBeGreaterThan(15);
    expect(paths.filter((x) => !existsSync(join(root, x)))).toEqual([]);
  });
});

describe("ArchitecturePage", () => {
  it("renders heading", () => {
    render(<ArchitecturePage />);
    expect(screen.getByText("Architecture")).toBeInTheDocument();
  });

  it("shows the four ArchiMate views and two sequences from the hub, each opening at full size", () => {
    render(<ArchitecturePage />);
    const figures = document.querySelectorAll("a.doc-figure");
    expect([...figures].map((a) => a.getAttribute("href"))).toEqual([
      "/published-docs/knowledge-graph-layers.svg",
      "/published-docs/data-flow-sequence.svg",
      "/published-docs/deployment.svg",
      "/published-docs/dsp-negotiation-sequence.svg",
      "/published-docs/dsp-negotiation.svg",
      "/published-docs/identity-trust.svg",
    ]);
    for (const a of figures) {
      const img = a.querySelector("img")!;
      expect(img.getAttribute("alt")).toMatch(/ArchiMate|sequence diagram/);
      expect(
        existsSync(join(__dirname, "../../../public", a.getAttribute("href")!)),
        `${a.getAttribute("href")} is not copied to public/`,
      ).toBe(true);
    }
    expect(screen.queryByTestId("mermaid-diagram")).not.toBeInTheDocument();
  });
});

describe("UserGuidePage", () => {
  it("renders heading", () => {
    render(<UserGuidePage />);
    expect(screen.getByText("User Guide")).toBeInTheDocument();
  });

  it("renders Mermaid diagrams", () => {
    render(<UserGuidePage />);
    const diagrams = screen.getAllByTestId("mermaid-diagram");
    expect(diagrams.length).toBeGreaterThan(0);
  });

  it("renders feature sections", () => {
    render(<UserGuidePage />);
    expect(
      screen.getByText(/Persona Overview: one view per role/),
    ).toBeInTheDocument();
  });

  it("shows each feature's page on mouse-over", () => {
    render(<UserGuidePage />);
    expect(screen.getByAltText("Screenshot: Protocol TCK")).toHaveAttribute(
      "src",
      "/images/guide/compliance-tck.webp",
    );
  });

  it("opens the screenshot full size on a click on the card's text", () => {
    render(<UserGuidePage />);
    const dialog = screen.getByLabelText("Screenshot: Protocol TCK", {
      selector: "dialog",
    });
    expect(dialog).not.toHaveAttribute("open");

    fireEvent.click(screen.getByRole("heading", { name: "Protocol TCK" }));
    expect(dialog).toHaveAttribute("open");
  });

  it("opens it from the Screenshot button, and not from Try it", () => {
    render(<UserGuidePage />);
    const dialog = screen.getByLabelText("Screenshot: Protocol TCK", {
      selector: "dialog",
    });
    const card = screen
      .getByRole("heading", { name: "Protocol TCK" })
      .closest("div.group") as HTMLElement;

    fireEvent.click(within(card).getByRole("link", { name: /Try it/ }));
    expect(dialog).not.toHaveAttribute("open");

    fireEvent.click(
      screen.getByRole("button", { name: "Show screenshot: Protocol TCK" }),
    );
    expect(dialog).toHaveAttribute("open");
  });

  const EHDS = "https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng";
  const hrefsOf = (name: string) =>
    screen.getAllByRole("link", { name }).map((a) => a.getAttribute("href"));

  it("cites the Trust Center's duties where the Regulation states them", () => {
    render(<UserGuidePage />);
    // Reversible pseudonyms are Art. 66(3); 73(1)(e) is the access log.
    expect(hrefsOf("Art. 66(3)")).toContain(`${EHDS}#066.003`);
    expect(hrefsOf("Art. 73(1)(e)")).toContain(`${EHDS}#073.001`);
    expect(hrefsOf("Art. 53(1)(e)")).toContain(`${EHDS}#053.001`);
    expect(hrefsOf("Art. 68(4)")).toContain(`${EHDS}#068.004`);
  });

  it("names no article that does not say what the text claims", () => {
    const { container } = render(<UserGuidePage />);
    const text = container.textContent ?? "";
    // The proposal's numbers and an operator role the Regulation lacks.
    expect(text).not.toMatch(/Art\. 3[34]\b|Art\. 52\b|EHDS Art\. 75:/);
    expect(text).not.toContain("Credential Federated Manager");
    expect(screen.getAllByText("Not in the Regulation").length).toBe(1);
  });

  it("says the protocol checks are the hub's own, not the Eclipse TCK", () => {
    const { container } = render(<UserGuidePage />);
    expect(hrefsOf("DSP Technology Compatibility Kit")).toEqual([
      "https://github.com/eclipse-dataspacetck/dsp-tck/releases/tag/v1.0.2",
    ]);
    expect(container.textContent).toContain("which has not yet been run");
    expect(hrefsOf("run-ehds-dataspace-checks.sh")[0]).toMatch(
      /scripts\/run-ehds-dataspace-checks\.sh#L5-L9$/,
    );
  });

  it("dates HealthDCAT-AP by the implementing act, not by Release 8", () => {
    render(<UserGuidePage />);
    expect(hrefsOf("latest release")).toEqual([
      "https://data.health.europa.eu/healthdcat-ap/releases/latest/",
    ]);
    expect(hrefsOf("Art. 4")).toEqual([
      "https://eur-lex.europa.eu/eli/reg_impl/2026/2098/oj/eng#art_4",
    ]);
  });

  it("links the sources in the diagram captions", () => {
    render(<UserGuidePage />);
    const [workflow, compliance] = screen.getAllByTestId("mermaid-diagram");
    expect(
      within(workflow).getByRole("link", { name: "EHDS Art. 57" }),
    ).toHaveAttribute("href", `${EHDS}#art_57`);
    expect(
      within(compliance).getByRole("link", { name: "Art. 67" }),
    ).toHaveAttribute("href", `${EHDS}#art_67`);
  });

  it("says the hub provisions participants, CFM only under the cfm profile", () => {
    const { container } = render(<UserGuidePage />);
    expect(container.textContent).toContain(
      "On the default stack the hub provisions it itself",
    );
    expect(container.textContent).not.toContain("edc018");
    expect(container.textContent).toContain("Under the stack's cfm profile");
    expect(hrefsOf("ADR-078")[0]).toMatch(/ADR-078-.*#L62-L72$/);
    expect(hrefsOf("ADR-085")[0]).toMatch(
      /ADR-085-cfm-stays-as-eclipse-cfm-releases\.md$/,
    );
  });
});
