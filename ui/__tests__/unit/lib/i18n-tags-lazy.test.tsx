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
 * On a page over 3,200 bytes React hands a client component some elements of
 * the server page as lazy references. T once cloned such a reference, and
 * /docs/roadmap answered 500 (docs/gotchas.md, 2026-12-30). The app router
 * runs the React that Next.js bundles, not the React 18 of package.json, so
 * this test does too.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("react", async () => {
  const react = await import("next/dist/compiled/react");
  return { ...react.default, default: react.default };
});
vi.mock("react/jsx-runtime", async () => {
  const jsx = await import("next/dist/compiled/react/jsx-runtime");
  return { ...jsx.default };
});
vi.mock("react/jsx-dev-runtime", async () => {
  const jsx = await import("next/dist/compiled/react/jsx-dev-runtime");
  return { ...jsx.default };
});

import { lazy, type ReactElement } from "react";
// @ts-expect-error Next.js ships no types for its bundled react-dom
import { renderToString } from "next/dist/compiled/react-dom/server";
import { T } from "@/lib/i18n/translate";

/** An element as the browser gets it once React has sent it in its own row. */
function sentLater(element: ReactElement): ReactElement {
  const reference = lazy(async () => ({ default: () => null }));
  return Object.assign(reference, {
    _payload: element,
    _init: (payload: ReactElement) => payload,
  }) as unknown as ReactElement;
}

const text = "Read <a>the act</a> and <b>the issue</b>.";
const html = 'Read <a href="/act">the act</a> and <b>the issue</b>.';

describe("T with tags from a server component", () => {
  it("puts the words in the elements", () => {
    expect(
      renderToString(
        <T area="docsCommon" tags={{ a: <a href="/act" />, b: <b /> }}>
          {text}
        </T>,
      ).replaceAll("<!-- -->", ""),
    ).toBe(html);
  });

  it("puts the words in an element that arrives as a lazy reference", () => {
    expect(
      renderToString(
        <T
          area="docsCommon"
          tags={{ a: sentLater(<a href="/act" />), b: <b /> }}
        >
          {text}
        </T>,
      ).replaceAll("<!-- -->", ""),
    ).toBe(html);
  });
});
