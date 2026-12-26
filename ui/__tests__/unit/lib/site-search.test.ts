/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from "vitest";
import { indexUrl, isRelevant, toHit } from "@/lib/site-search";

describe("site search results", () => {
  it("finds a language's index under public/pagefind/<lang>/", () => {
    expect(indexUrl("de")).toBe("/pagefind/de/pagefind.js");
  });

  it("reads the title and kind from the meta the index wrote", () => {
    const hit = toHit({
      url: "/docs/ehds/glossary",
      excerpt: "x",
      meta: { title: "EHDS glossary", kind: "doc" },
    });
    expect(hit).toMatchObject({ title: "EHDS glossary", kind: "doc" });
    expect(toHit({ url: "/demo", excerpt: "", meta: {} })).toMatchObject({
      title: "/demo",
      kind: "page",
    });
  });

  it("keeps at most three headings, and only real anchors", () => {
    const sub = (url: string) => ({ url, title: url, excerpt: "" });
    const hit = toHit({
      url: "/docs/x",
      excerpt: "",
      meta: { title: "X" },
      sub_results: [
        sub("/docs/x"),
        sub("/docs/x#a"),
        sub("/docs/x#b"),
        sub("/docs/x#c"),
        sub("/docs/x#d"),
      ],
    });
    expect(hit.anchors.map((a) => a.url)).toEqual([
      "/docs/x#a",
      "/docs/x#b",
      "/docs/x#c",
    ]);
  });

  it("drops a result that only matches a letter of a word nobody wrote", () => {
    const aql = "-d @- <mark>{&quot;q&quot;:</mark> SELECT diagnosis";
    expect(isRelevant("qqqxyzzy", aql)).toBe(false);
    expect(isRelevant("kkkqqq", "a <mark>&lt;k,</mark> b <mark>k</mark>")).toBe(
      false,
    );
  });

  it("keeps a word's beginning, and a letter that was asked for", () => {
    expect(isRelevant("diabetis", "<mark>“diabetes”</mark>")).toBe(true);
    expect(isRelevant("SPE", "<mark>spec</mark>")).toBe(true);
    expect(isRelevant("k-anonymity", "<mark>k</mark>")).toBe(true);
    expect(isRelevant("permit", "no mark at all")).toBe(true);
  });
});
