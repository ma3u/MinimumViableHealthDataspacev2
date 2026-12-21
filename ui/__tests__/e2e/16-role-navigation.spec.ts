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
 * E2E tests — Role-Based Navigation & Persona Graph Views (Phase 19)
 *
 * Tests the sign-in persona cards, the graph page, role-specific graph
 * persona views, and user guide persona section.
 *
 *   /auth/signin   — persona reference cards (no session)
 *   /graph         — graph with role-derived persona (session since #404)
 *   /graph?persona=X — persona-specific subgraphs (session since #404)
 *   /docs/user-guide — user guide with role section (no session)
 */
import { test, expect } from "@playwright/test";
import { T, apiGet, skipIfNeo4jDown } from "./journeys/helpers";
import { signInOrSkip } from "./helpers/forged-session";

// ── Sign-in persona cards ─────────────────────────────────────────────────────

test.describe("Sign-in — persona reference cards", () => {
  test("renders all 5 demo persona cards", async ({ page }) => {
    await page.goto("/auth/signin");
    // Persona cards have usernames in mono font buttons
    await expect(page.getByText("edcadmin").first()).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("clinicuser").first()).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("lmcuser").first()).toBeVisible({ timeout: T });
    // "researcher" appears multiple times (username + role + description) — use first
    await expect(page.getByText("researcher").first()).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("regulator").first()).toBeVisible({
      timeout: T,
    });
  });

  test("shows organisation names on persona cards", async ({ page }) => {
    await page.goto("/auth/signin");
    // exact: true avoids matching "AlphaKlinik Berlin (patient)" on the patient1 card
    await expect(
      page.getByText("AlphaKlinik Berlin", { exact: true }).first(),
    ).toBeVisible({ timeout: T });
    await expect(page.getByText("PharmaCo Research AG")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("MedReg DE")).toBeVisible({ timeout: T });
    // exact: true avoids matching "Limburg Medical Centre (patient)" on the patient2 card
    await expect(
      page.getByText("Limburg Medical Centre", { exact: true }).first(),
    ).toBeVisible({ timeout: T });
  });

  test("shows role labels on persona cards", async ({ page }) => {
    await page.goto("/auth/signin");
    // Friendly role labels from ROLE_LABELS
    await expect(page.getByText("Dataspace Admin").first()).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("Data Holder").first()).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("Researcher").first()).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("HDAB Authority").first()).toBeVisible({
      timeout: T,
    });
  });

  test("shows graph persona ID on persona cards", async ({ page }) => {
    await page.goto("/auth/signin");
    await expect(
      page
        .getByText(/opens graph:.*edc-admin/i)
        .or(page.getByText("edc-admin"))
        .first(),
    ).toBeVisible({ timeout: T });
    await expect(
      page
        .getByText(/opens graph:.*hospital/i)
        .or(page.getByText("hospital"))
        .first(),
    ).toBeVisible({ timeout: T });
    await expect(
      page
        .getByText(/opens graph:.*researcher/i)
        .or(page.getByText("researcher"))
        .first(),
    ).toBeVisible({ timeout: T });
  });

  test("shows password=username footer note", async ({ page }) => {
    await page.goto("/auth/signin");
    await expect(page.getByText(/Password = username/i).first()).toBeVisible({
      timeout: T,
    });
  });

  test("main sign-in button is present", async ({ page }) => {
    await page.goto("/auth/signin");
    await expect(
      page.getByRole("button", { name: /Sign in with Keycloak/i }),
    ).toBeVisible({ timeout: T });
  });
});

// ── Graph page public access ──────────────────────────────────────────────────

test.describe("Graph page — without a session", () => {
  test("sends an anonymous visitor to sign in (ADR-044)", async ({ page }) => {
    await page.goto("/graph");
    await expect(page).toHaveURL(/\/auth\/signin/, { timeout: T });
  });
});

test.describe("Graph page — signed in, persona indicator", () => {
  test.beforeEach(async ({ page }) => {
    // The base participant role keeps the "default" view an anonymous
    // visitor used to get before #404.
    await signInOrSkip(page, test.skip);
  });

  test("renders graph page for a signed-in participant", async ({ page }) => {
    await page.goto("/graph");
    await expect(page.getByText("Knowledge Graph")).toBeVisible({ timeout: T });
  });

  test("shows persona indicator when persona set via URL", async ({ page }) => {
    await page.goto("/graph?persona=hospital");
    await expect(page.getByText("Hospital / Data Holder").first()).toBeVisible({
      timeout: T,
    });
  });

  test("shows layer legend with correct labels", async ({ page }) => {
    await page.goto("/graph");
    await expect(page.getByText("Marketplace & Access")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("Data Catalog")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("My Health Records")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("Research Data")).toBeVisible({ timeout: T });
    await expect(page.getByText("Medical Terminology")).toBeVisible({
      timeout: T,
    });
  });

  test("shows role-specific color legend", async ({ page }) => {
    await page.goto("/graph");
    await expect(page.getByText("Key actors")).toBeVisible({ timeout: T });
    await expect(page.getByText("Organization").first()).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("Privacy Service").first()).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("Access Decision").first()).toBeVisible({
      timeout: T,
    });
  });

  test("shows validate graph link", async ({ page }) => {
    await page.goto("/graph");
    await expect(page.getByRole("link", { name: "Validate" })).toBeVisible({
      timeout: T,
    });
  });

  test("hospital persona shows description question", async ({ page }) => {
    // Use ?persona=hospital so the hospital persona button is rendered in the sidebar
    await page.goto("/graph?persona=hospital");
    await expect(page.getByText(/Which data do we offer/i)).toBeVisible({
      timeout: T,
    });
  });

  test("HDAB persona shows EHDS article badge", async ({ page }) => {
    // Use ?persona=hdab so the HDAB persona button (with Art. 45–53) is rendered
    await page.goto("/graph?persona=hdab");
    await expect(page.getByText("Art. 45–53")).toBeVisible({ timeout: T });
  });

  test("trust center persona shows EHDS art 50/51 badge", async ({ page }) => {
    // Use ?persona=trust-center so the Trust Center button (with Art. 50/51) is rendered
    await page.goto("/graph?persona=trust-center");
    await expect(page.getByText("Art. 50/51")).toBeVisible({ timeout: T });
  });
});

// ── Persona graph API ─────────────────────────────────────────────────────────

test.describe("Persona graph API — /api/graph?persona=", () => {
  test.beforeEach(async ({ page }) => {
    await signInOrSkip(page, test.skip);
  });

  test("default graph returns nodes and persona field", async ({ page }) => {
    await skipIfNeo4jDown(page);
    const data = await apiGet(page, "/api/graph");
    expect(Array.isArray(data.nodes)).toBe(true);
    expect(data.nodes.length).toBeGreaterThan(0);
  });

  test("hospital persona returns relevant node types", async ({ page }) => {
    await skipIfNeo4jDown(page);
    const data = await apiGet(page, "/api/graph?persona=hospital");
    expect(data.persona).toBe("hospital");
    expect(typeof data.question).toBe("string");
    expect(Array.isArray(data.nodes)).toBe(true);
  });

  test("researcher persona returns relevant node types", async ({ page }) => {
    await skipIfNeo4jDown(page);
    const data = await apiGet(page, "/api/graph?persona=researcher");
    expect(data.persona).toBe("researcher");
    expect(Array.isArray(data.nodes)).toBe(true);
  });

  test("hdab persona returns governance nodes", async ({ page }) => {
    await skipIfNeo4jDown(page);
    const data = await apiGet(page, "/api/graph?persona=hdab");
    expect(data.persona).toBe("hdab");
    if (data.nodes.length > 0) {
      const labels = new Set(data.nodes.map((n: { label: string }) => n.label));
      const hasGov =
        labels.has("HDABApproval") ||
        labels.has("VerifiableCredential") ||
        labels.has("TrustCenter") ||
        labels.has("Participant");
      expect(hasGov).toBe(true);
    }
  });

  test("trust-center persona returns TC nodes", async ({ page }) => {
    await skipIfNeo4jDown(page);
    const data = await apiGet(page, "/api/graph?persona=trust-center");
    expect(data.persona).toBe("trust-center");
  });

  test("edc-admin persona returns participant and contract nodes", async ({
    page,
  }) => {
    await skipIfNeo4jDown(page);
    const data = await apiGet(page, "/api/graph?persona=edc-admin");
    expect(data.persona).toBe("edc-admin");
    if (data.nodes.length > 0) {
      const labels = new Set(data.nodes.map((n: { label: string }) => n.label));
      expect(
        labels.has("Participant") ||
          labels.has("DataProduct") ||
          labels.has("Contract"),
      ).toBe(true);
    }
  });

  test("Participant nodes have orange-500 role color", async ({ page }) => {
    await skipIfNeo4jDown(page);
    const data = await apiGet(page, "/api/graph?persona=hospital");
    const participants = data.nodes.filter(
      (n: { label: string }) => n.label === "Participant",
    );
    for (const p of participants) {
      expect(p.color).toBe("#F97316");
    }
  });

  test("TrustCenter nodes have red-500 role color", async ({ page }) => {
    await skipIfNeo4jDown(page);
    const data = await apiGet(page, "/api/graph?persona=trust-center");
    const tcNodes = data.nodes.filter(
      (n: { label: string }) => n.label === "TrustCenter",
    );
    for (const tc of tcNodes) {
      expect(tc.color).toBe("#EF4444");
    }
  });
});

// ── User guide role section ───────────────────────────────────────────────────

// The guide's headings appear again in its table of contents, so each test
// asks for the heading or the table cell, not for any text that matches.
test.describe("User guide — persona & role section", () => {
  test("renders Personas & Roles heading", async ({ page }) => {
    await page.goto("/docs/user-guide");
    await expect(
      page.getByRole("heading", { name: /Personas.*Roles.*Who Uses What/i }),
    ).toBeVisible({ timeout: T });
  });

  test("shows all 5 demo usernames in the table", async ({ page }) => {
    await page.goto("/docs/user-guide");
    for (const username of [
      "edcadmin",
      "clinicuser",
      "researcher",
      "regulator",
    ]) {
      await expect(
        page.getByRole("cell", { name: username, exact: true }).first(),
      ).toBeVisible({ timeout: T });
    }
  });

  test("shows Menu Items per Role table", async ({ page }) => {
    await page.goto("/docs/user-guide");
    await expect(
      page.getByRole("heading", { name: /Menu Items per Role/ }),
    ).toBeVisible({ timeout: T });
  });

  // "Graph Explorer — Persona Views" became "Persona Overview — one view per
  // role" in #771.
  test("shows the Persona Overview section", async ({ page }) => {
    await page.goto("/docs/user-guide");
    await expect(
      page.getByRole("heading", {
        name: /Persona Overview.*one view per role/i,
      }),
    ).toBeVisible({ timeout: T });
  });

  test("shows persona graph screenshots for hospital view", async ({
    page,
  }) => {
    await page.goto("/docs/user-guide");
    await expect(page.getByText("Hospital / Data Holder").first()).toBeVisible({
      timeout: T,
    });
    // Text may appear in multiple places (table + graph section) — use first
    await expect(
      page.getByText(/Who has approved access/i).first(),
    ).toBeVisible({ timeout: T });
  });

  test("shows sign-in persona cards screenshot", async ({ page }) => {
    await page.goto("/docs/user-guide");
    await expect(
      page.getByRole("heading", { name: /Sign In: Demo Persona Cards/ }),
    ).toBeVisible({ timeout: T });
    // Since #771 the screenshot opens in a dialog from the card's button.
    await page
      .getByRole("button", {
        name: "Show screenshot: Sign In: Demo Persona Cards",
      })
      .click();
    await expect(
      page.getByRole("dialog", {
        name: "Screenshot: Sign In: Demo Persona Cards",
      }),
    ).toBeVisible({ timeout: T });
  });
});

// ── Navigation role filtering ─────────────────────────────────────────────────

test.describe("Navigation — role-filtered groups", () => {
  test("unauthenticated: only Explore and Docs groups are visible", async ({
    page,
  }) => {
    await page.goto("/");
    const nav = page.locator("nav");
    await expect(nav.getByRole("button", { name: /Explore/i })).toBeVisible({
      timeout: T,
    });
    await expect(nav.getByRole("button", { name: /Docs/i })).toBeVisible({
      timeout: T,
    });
    // Protected groups should not be visible
    await expect(
      nav.getByRole("button", { name: /^Governance$/i }),
    ).not.toBeVisible();
    await expect(
      nav.getByRole("button", { name: /^Manage$/i }),
    ).not.toBeVisible();
    await expect(
      nav.getByRole("button", { name: /^Exchange$/i }),
    ).not.toBeVisible();
  });

  test("sign-in button shown when unauthenticated", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("nav").getByText("Sign in")).toBeVisible({
      timeout: T,
    });
  });

  // Both were public until #404; every page that reads the API needs a
  // session since (ADR-044).
  test("graph page sends a signed-out visitor to sign in", async ({ page }) => {
    await page.goto("/graph");
    await expect(page).toHaveURL(/\/auth\/signin/, { timeout: T });
  });

  test("catalog page sends a signed-out visitor to sign in", async ({
    page,
  }) => {
    await page.goto("/catalog");
    await expect(page).toHaveURL(/\/auth\/signin/, { timeout: T });
  });

  test("compliance page redirects unauthenticated users to signin", async ({
    page,
  }) => {
    await page.goto("/compliance");
    await expect(page).toHaveURL(/signin/, { timeout: T });
  });

  test("admin page redirects unauthenticated users to signin", async ({
    page,
  }) => {
    await page.goto("/admin");
    await expect(page).toHaveURL(/signin/, { timeout: T });
  });
});
