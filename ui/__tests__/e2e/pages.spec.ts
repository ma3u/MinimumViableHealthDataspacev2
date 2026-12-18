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
 * E2E tests — Verify all pages load correctly.
 *
 * Public pages: verify heading renders.
 * Protected pages: verify redirect to sign-in (auth middleware).
 */
import { test, expect } from "@playwright/test";
import { signInOrSkip } from "./helpers/forged-session";

const TIMEOUT = 15_000;

/* ── Explore pages, signed in ─────────────────────────────────────── */

test.describe("Explore Pages (signed in since #404)", () => {
  test.beforeEach(async ({ page }) => {
    await signInOrSkip(page, test.skip);
  });

  test("Dataset Catalog renders heading", async ({ page }) => {
    await page.goto("/catalog");
    await expect(
      page.locator("h1", { hasText: "Dataset Catalog" }),
    ).toBeVisible({ timeout: TIMEOUT });
  });

  test("OMOP Analytics renders heading", async ({ page }) => {
    await page.goto("/analytics");
    await expect(
      page.locator("h1", { hasText: "OMOP Research Analytics" }),
    ).toBeVisible({ timeout: TIMEOUT });
  });

  test("EEHRxF Profile Alignment renders heading", async ({ page }) => {
    await page.goto("/eehrxf");
    await expect(
      page.locator("h1", { hasText: "EEHRxF Profile Alignment" }),
    ).toBeVisible({ timeout: TIMEOUT });
  });
});

/* ── Protected pages redirect to sign-in ──────────────────────── */

test.describe("Protected Pages (redirect to sign-in)", () => {
  // Moved here from "Explore Pages (public)" on 2026-09-28. /patient joined
  // PROTECTED_PATHS with #357/#376; it was listed as public because it used
  // to be. The static export has no middleware, so this passed there either
  // way, and the spec's workflows are continue-on-error, so nothing said.
  // /graph and the access body's pages joined PROTECTED_PATHS with #404:
  // every API route needs a session (ADR-044).
  for (const path of [
    "/graph",
    "/permits",
    "/information",
    "/activity-report",
    "/catalog",
    "/analytics",
    "/query",
    "/eehrxf",
    "/tasks",
  ]) {
    test(`${path} redirects unauthenticated users`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/signin/, { timeout: TIMEOUT });
    });
  }

  test("Patient Journey redirects unauthenticated users", async ({ page }) => {
    await page.goto("/patient");
    await expect(page).toHaveURL(/signin/, { timeout: TIMEOUT });
  });

  test("Compliance redirects unauthenticated users", async ({ page }) => {
    await page.goto("/compliance");
    await expect(page).toHaveURL(/signin/, { timeout: TIMEOUT });
  });

  test("Credentials redirects unauthenticated users", async ({ page }) => {
    await page.goto("/credentials");
    await expect(page).toHaveURL(/signin/, { timeout: TIMEOUT });
  });

  test("Discover Data redirects unauthenticated users", async ({ page }) => {
    await page.goto("/data/discover");
    await expect(page).toHaveURL(/signin/, { timeout: TIMEOUT });
  });

  test("Contract Negotiation redirects unauthenticated users", async ({
    page,
  }) => {
    await page.goto("/negotiate");
    await expect(page).toHaveURL(/signin/, { timeout: TIMEOUT });
  });

  test("Admin Dashboard redirects unauthenticated users", async ({ page }) => {
    await page.goto("/admin");
    await expect(page).toHaveURL(/signin/, { timeout: TIMEOUT });
  });

  test("Onboarding redirects unauthenticated users", async ({ page }) => {
    await page.goto("/onboarding");
    await expect(page).toHaveURL(/signin/, { timeout: TIMEOUT });
  });

  test("Settings redirects unauthenticated users", async ({ page }) => {
    await page.goto("/settings");
    await expect(page).toHaveURL(/signin/, { timeout: TIMEOUT });
  });
});

/* ── Public Documentation pages ───────────────────────────────── */

test.describe("Documentation Pages (public)", () => {
  test("Docs overview renders heading", async ({ page }) => {
    await page.goto("/docs");
    await expect(page.locator("h1", { hasText: "Documentation" })).toBeVisible({
      timeout: TIMEOUT,
    });
  });

  test("Architecture page renders heading", async ({ page }) => {
    await page.goto("/docs/architecture");
    await expect(page.locator("h1", { hasText: "Architecture" })).toBeVisible({
      timeout: TIMEOUT,
    });
  });

  test("Developer Guide renders heading", async ({ page }) => {
    await page.goto("/docs/developer");
    await expect(
      page.locator("h1", { hasText: "Developer Guide" }),
    ).toBeVisible({ timeout: TIMEOUT });
  });

  test("User Guide renders heading", async ({ page }) => {
    await page.goto("/docs/user-guide");
    await expect(page.locator("h1", { hasText: "User Guide" })).toBeVisible({
      timeout: TIMEOUT,
    });
  });
});
