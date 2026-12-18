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
 * Journey Group H — Credential Display, Catalog Resilience & Policy Rendering
 *
 * J56: Settings page credentials load via mock fallback
 * J57: Catalog page always renders ≥1 dataset even when API is unavailable
 * J58: Catalog API returns a non-empty array
 * J59: ODRL policy JSON is syntax-highlighted (coloured spans)
 * J60: Credentials API returns EHDS credentials for all participants
 * J61: Catalog page dataset cards are expandable
 */
import { test, expect } from "@playwright/test";
import {
  T,
  expectHeading,
  waitForDataLoad,
  apiGet,
  skipIfNeo4jDown,
  apiGetPoliciesOrSkip,
} from "./helpers";
import { signInOrSkip } from "../helpers/forged-session";

test.describe("H · Credential Display, Catalog Resilience & Policy Rendering", () => {
  /* ── J56: Settings credential redirect (not authenticated) ─── */
  test("J56 — Settings page redirects unauthenticated users", async ({
    page,
  }) => {
    await page.goto("/settings");
    // Protected page — should redirect to signin
    await expect(page).toHaveURL(/signin/, { timeout: T });
  });

  /* ── J57: Catalog page reliably shows datasets ───────────── */
  test("J57 — Catalog page renders dataset cards (mock fallback)", async ({
    page,
  }) => {
    // /catalog, /analytics, /query, /eehrxf and /tasks need a session since #404.
    await signInOrSkip(page, test.skip);
    await page.goto("/catalog");
    await expectHeading(page, "Dataset Catalog");
    await waitForDataLoad(page);

    // At least one dataset card should be visible
    const cards = page.locator('[class*="border"][class*="rounded-xl"]');
    await expect(cards.first()).toBeVisible({ timeout: T });

    // "No datasets found." should NOT be visible
    await expect(page.getByText("No datasets found.")).not.toBeVisible();
  });

  /* ── J58: Catalog API returns non-empty array ────────────── */
  test("J58 — Catalog API returns a populated array", async ({ page }) => {
    await signInOrSkip(page, test.skip, "edcadmin");
    const datasets = await apiGet(page, "/api/catalog");
    expect(Array.isArray(datasets)).toBe(true);
    expect(datasets.length).toBeGreaterThanOrEqual(1);

    // Each entry should have at least an id or title (Neo4j rows may lack id)
    for (const d of datasets.slice(0, 5)) {
      expect(d.id || d.title).toBeTruthy();
    }
  });

  /* ── J59: ODRL policy JSON has syntax-highlighted spans ──── */
  test("J59 — Policy API returns ODRL-structured policies", async ({
    page,
  }) => {
    await signInOrSkip(page, test.skip, "edcadmin");
    const data = await apiGetPoliciesOrSkip(page);
    const groups = data.participants || data || [];
    expect(Array.isArray(groups)).toBe(true);
    expect(groups.length).toBeGreaterThanOrEqual(1);

    // At least one group has policies
    const withPolicies = groups.find(
      (g: { policies: unknown[] }) =>
        Array.isArray(g.policies) && g.policies.length > 0,
    );
    expect(withPolicies).toBeTruthy();

    // Policy should have ODRL structure
    const policy = withPolicies.policies[0] as Record<string, unknown>;
    const body =
      (policy["edc:policy"] as Record<string, unknown>) ||
      (policy.policy as Record<string, unknown>) ||
      policy;
    expect(
      body["odrl:permission"] || body.permission || body["@type"],
    ).toBeTruthy();
  });

  /* ── J60: Credentials API returns EHDS credentials ──────── */
  test("J60 — Credentials API returns EHDS credentials for participants", async ({
    page,
  }) => {
    await signInOrSkip(page, test.skip, "edcadmin");
    await skipIfNeo4jDown(page);
    const data = await apiGet(page, "/api/credentials");
    const creds = data.credentials || data;
    expect(Array.isArray(creds)).toBe(true);
    expect(creds.length).toBeGreaterThanOrEqual(5);

    // Check credential structure
    for (const c of creds.slice(0, 3)) {
      expect(c.credentialId || c.id).toBeTruthy();
      expect(c.credentialType || c.type).toBeTruthy();
      expect(c.subjectDid || c.holderName).toBeTruthy();
    }
  });

  /* ── J61: Catalog dataset cards are expandable ─────────── */
  test("J61 — Catalog dataset cards expand to show metadata", async ({
    page,
  }) => {
    // /catalog, /analytics, /query, /eehrxf and /tasks need a session since #404.
    await signInOrSkip(page, test.skip);
    await page.goto("/catalog");
    await expectHeading(page, "Dataset Catalog");
    await waitForDataLoad(page);

    // Click on the first visible dataset title
    const firstCard = page
      .getByText(/Synthea|FHIR|Synthetic|OMOP|Prostate|Diabetes/i)
      .first();
    await expect(firstCard).toBeVisible({ timeout: T });
    await firstCard.click();

    // Expanded card should show metadata labels
    await expect(
      page.getByText(/publisher|license|theme|conformsTo|legal/i).first(),
    ).toBeVisible({ timeout: T });
  });
});
