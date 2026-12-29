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
 * The developer guide follows the language picker (ADR-071). The route table
 * of its API page shows the descriptions of lib api-groups through t(), which
 * the i18n test's search for t("...") literals cannot see, so they are listed
 * here; and the quality gates chart has a variant per language that must
 * still parse, with the node ids of the English one.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import mermaid from "mermaid";
import { MESSAGES } from "@/messages";
import { API_GROUP_DESCRIPTIONS } from "@/components/docs/api-groups";
import { DIAGRAMS } from "@/content/diagrams";
import { setLanguage } from "@/lib/use-language";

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

import DeveloperPage from "@/app/docs/developer/page";

const LANGS = ["de", "fr", "nl", "es"] as const;

describe("the developer pages' dictionary", () => {
  it("translates every API group description in every language", () => {
    const texts = Object.values(API_GROUP_DESCRIPTIONS);
    expect(texts.length).toBeGreaterThan(20);
    expect(texts.filter((x) => !(x in MESSAGES.en.docsDeveloper))).toEqual([]);
    for (const lang of LANGS) {
      const dict = MESSAGES[lang].docsDeveloper as Record<string, string>;
      for (const x of texts) {
        expect(dict[x], `${lang}: ${x}`).toBeTruthy();
        expect(dict[x], `${lang}: ${x}`).not.toBe(x);
      }
    }
  });
});

describe("DeveloperPage in another language", () => {
  afterEach(() => {
    act(() => setLanguage("en"));
    localStorage.clear();
  });

  it("shows its headings and paragraphs in German, code and paths unchanged", () => {
    render(<DeveloperPage />);
    act(() => setLanguage("de"));
    expect(
      screen.getByRole("heading", { level: 1, name: "Entwicklerhandbuch" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Von der Idee bis live" }),
    ).toBeInTheDocument();
    // A marked part keeps its element and its words.
    const merge = screen.getByText("MERGE");
    expect(merge.tagName).toBe("CODE");
    expect(merge.parentElement?.textContent).toContain(
      "Nutzen Sie MERGE, nie ein bloßes CREATE",
    );
    expect(screen.getByRole("link", { name: "Glossar" })).toHaveAttribute(
      "href",
      "/docs/developer/stack-and-environment#glossary",
    );
  });

  it("names the Regulation EEDS in French", () => {
    render(<DeveloperPage />);
    act(() => setLanguage("fr"));
    expect(
      screen.getByRole("link", { name: "Règlement EEDS" }),
    ).toBeInTheDocument();
  });
});

describe("the quality-gates pipeline chart", () => {
  const variants = DIAGRAMS["quality-gates-pipeline"] as Record<string, string>;
  const ids = (chart: string) =>
    [...chart.matchAll(/^\s+([A-Z]+\d+)\[/gm)].map((m) => m[1]);

  it("has every language, with the English node ids", () => {
    expect(Object.keys(variants).sort()).toEqual([
      "de",
      "en",
      "es",
      "fr",
      "nl",
    ]);
    for (const lang of LANGS) {
      expect(ids(variants[lang]), lang).toEqual(ids(variants.en));
      expect(variants[lang], lang).not.toContain(String.fromCharCode(0x2014));
    }
  });

  it("parses in every language", async () => {
    mermaid.initialize({ startOnLoad: false });
    for (const [lang, chart] of Object.entries(variants)) {
      await expect(mermaid.parse(chart), lang).resolves.toBeTruthy();
    }
  });
});
