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
 * E2E tests — Documentation content and interactive elements.
 *
 * Verifies doc pages contain expected sections, Mermaid diagrams render,
 * and table of contents links work.
 */
import { test, expect } from "@playwright/test";

const TIMEOUT = 15_000;

test.describe("Documentation Content", () => {
  test("Developer Guide shows how to start and how a change goes live", async ({
    page,
  }) => {
    await page.goto("/docs/developer");
    for (const name of ["Start in three steps", "From idea to live"]) {
      await expect(page.getByRole("heading", { level: 2, name })).toBeVisible({
        timeout: TIMEOUT,
      });
    }
  });

  test("Release notes list the releases, reached from the Developer Guide", async ({
    page,
  }) => {
    await page.goto("/docs/developer");
    await page
      .getByRole("link", { name: "release notes", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Release Notes" }),
    ).toBeVisible({ timeout: TIMEOUT });
    await expect(page).toHaveURL(/\/docs\/developer\/releases\/?$/);
    await expect(
      page.getByRole("link", { name: /^v\d+\.\d+\.\d+$/ }).first(),
    ).toHaveAttribute("href", /\/releases\/tag\/v\d+\.\d+\.\d+$/);
  });

  test("Architecture page contains Mermaid diagram", async ({ page }) => {
    await page.goto("/docs/architecture");
    // Mermaid renders SVG or figure element
    await expect(
      page.locator("figure").or(page.locator("svg")).first(),
    ).toBeVisible({ timeout: TIMEOUT });
  });

  test("Docs overview links to sub-pages", async ({ page }) => {
    await page.goto("/docs");
    // The overview links to each page from its card and again from the text.
    await expect(
      page.locator("a[href='/docs/architecture']").first(),
    ).toBeVisible();
    await expect(
      page.locator("a[href='/docs/developer']").first(),
    ).toBeVisible();
  });
});

test.describe("Responsive Layout", () => {
  test("page has correct title tag", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/Health Data Space/i);
  });

  test("mobile viewport still renders navigation", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    // Brand text should still be visible
    await expect(page.locator("text=Health Dataspace").first()).toBeVisible({
      timeout: TIMEOUT,
    });
  });
});
