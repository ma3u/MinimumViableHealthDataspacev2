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
 * Journey Group N — Trust Center & Pseudonym Resolution (Phase 18)
 * EHDS Art. 66 (pseudonymisation), Art. 73 (Secure Processing Environment),
 * Art. 75 (HealthData@EU, cross-border); adopted numbers, Reg. (EU) 2025/327
 *
 * Tests the Trust Center UI section on /compliance and the
 * /api/trust-center API endpoint with seeded graph data.
 *
 * Run with:  npx playwright test __tests__/e2e/journeys/14-trust-center.spec.ts
 *   or:      PLAYWRIGHT_BASE_URL=http://localhost:3003 npx playwright test
 */
import { test, expect, type Page } from "@playwright/test";
import { T, apiGet, skipIfNeo4jDown, expectHeading } from "./helpers";
import { signInOrSkip } from "../helpers/forged-session";

/**
 * Wait until the trust centre section has loaded: its cards, or the line
 * saying there are none. Counting the cards right after page.goto() read 0
 * while the section still said "Loading trust centers…", so J139, J141 and
 * J142 skipped as "not seeded" on a seeded graph.
 */
async function trustCentersLoaded(page: Page) {
  await expect(
    page
      .getByTestId("trust-center-card")
      .or(page.getByText(/No trust centers found/i))
      .first(),
  ).toBeVisible({ timeout: T });
}

test.describe("N · Trust Center: EHDS Art. 66 and 73", () => {
  // /api/trust-center needs TRUST_CENTER_OPERATOR or EDC_ADMIN and /compliance
  // HDAB_AUTHORITY or EDC_ADMIN; every API route needs a session (ADR-044).
  test.beforeEach(async ({ page }) => {
    await signInOrSkip(page, test.skip, "edcadmin");
  });

  /* ── API: Trust Center status endpoint ────────────────────── */

  test("J130 — /api/trust-center returns trust centers array", async ({
    page,
  }) => {
    await skipIfNeo4jDown(page);
    const data = await apiGet(page, "/api/trust-center");
    expect(Array.isArray(data.trustCenters)).toBe(true);
  });

  test("J131 — /api/trust-center returns the MedReg DE Trust Centre after seeding", async ({
    page,
  }) => {
    await skipIfNeo4jDown(page);
    const data = await apiGet(page, "/api/trust-center");

    if (data.trustCenters.length === 0) {
      test.skip(
        true,
        "Trust center seed data not loaded — run seed-trust-center.cypher",
      );
      return;
    }

    const de = data.trustCenters.find(
      (tc: { name: string }) => tc.name === "MedReg DE Trust Centre",
    );
    expect(de).toBeDefined();
    expect(de.country).toBe("DE");
    expect(de.status).toBe("active");
    expect(de.did).toBe("did:web:medreg.de:trustcentre");
    // Governed by a permit that exists and resolves AlphaKlinik's two
    // datasets; both edges were missing on every stack until #404.
    expect(de.hdabApprovalId).toBe("hdab-medreg-pharmaco-2026-001");
    expect(de.datasetCount).toBe(2);
    expect(de.activeRpsnCount).toBe(1);
  });

  test("J132 — /api/trust-center returns the Limburg Trust Centre NL after seeding", async ({
    page,
  }) => {
    await skipIfNeo4jDown(page);
    const data = await apiGet(page, "/api/trust-center");

    if (data.trustCenters.length < 2) {
      test.skip(true, "Trust center seed data not loaded");
      return;
    }

    const nl = data.trustCenters.find(
      (tc: { name: string }) => tc.name === "Limburg Trust Centre NL",
    );
    expect(nl).toBeDefined();
    expect(nl.country).toBe("NL");
    expect(nl.status).toBe("active");
    expect(nl.hdabApprovalId).toBe("hdab-irs-lmc-2026-001");
    expect(nl.datasetCount).toBe(1);
  });

  test("J133 — Trust centers include mutual recognition countries", async ({
    page,
  }) => {
    await skipIfNeo4jDown(page);
    const data = await apiGet(page, "/api/trust-center");

    if (data.trustCenters.length < 2) {
      test.skip(true, "Trust center seed data not loaded");
      return;
    }

    const de = data.trustCenters.find(
      (tc: { name: string }) => tc.name === "MedReg DE Trust Centre",
    );
    expect(de?.recognisedCountries).toContain("NL");
  });

  test("J134 — /api/trust-center returns SPE sessions array", async ({
    page,
  }) => {
    await skipIfNeo4jDown(page);
    const data = await apiGet(page, "/api/trust-center");
    expect(Array.isArray(data.speSessions)).toBe(true);
  });

  test("J135 — SPE sessions have k-anonymity threshold and output policy", async ({
    page,
  }) => {
    await skipIfNeo4jDown(page);
    const data = await apiGet(page, "/api/trust-center");

    if (data.speSessions.length === 0) {
      test.skip(true, "No SPE sessions seeded");
      return;
    }

    const session = data.speSessions[0];
    expect(typeof session.kAnonymityThreshold).toBe("number");
    expect(session.kAnonymityThreshold).toBeGreaterThanOrEqual(5);
    expect(session.outputPolicy).toBe("aggregate-only");
  });

  /* ── UI: /compliance page Trust Center section ────────────── */

  test("J136 — /compliance page renders Trust Center section heading", async ({
    page,
  }) => {
    await page.goto("/compliance");
    await expectHeading(page, "Trust Center");
    await expect(page.getByText(/Pseudonym Resolution/i).first()).toBeVisible({
      timeout: T,
    });
  });

  test("J137 — /compliance page renders EHDS Art. 66 and 73 description", async ({
    page,
  }) => {
    await page.goto("/compliance");
    await expect(page.getByText(/EHDS Art\. 66 and 73/i).first()).toBeVisible({
      timeout: T,
    });
  });

  test("J138 — /compliance shows trust center cards or fallback message", async ({
    page,
  }) => {
    await page.goto("/compliance");
    // Either trust center cards are shown (seeded) or fallback message
    await trustCentersLoaded(page);
  });

  test("J139 — /compliance trust center card shows status and protocol", async ({
    page,
  }) => {
    await page.goto("/compliance");
    await trustCentersLoaded(page);

    const cards = page.getByTestId("trust-center-card");
    const count = await cards.count();
    if (count === 0) {
      test.skip(
        true,
        "No trust center seed data — run seed-trust-center.cypher",
      );
      return;
    }

    const firstCard = cards.first();
    await expect(firstCard).toBeVisible({ timeout: T });
    // Status should be visible
    await expect(firstCard.getByText(/active|inactive/i).first()).toBeVisible({
      timeout: T,
    });
  });

  test("J140 — /compliance shows security model threat mitigations", async ({
    page,
  }) => {
    await page.goto("/compliance");
    await expect(
      page.getByText(/Security Model.*Threat Mitigations/i),
    ).toBeVisible({ timeout: T });
    await expect(page.getByText(/Researcher accesses raw data/i)).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText(/Trust Center collusion/i)).toBeVisible({
      timeout: T,
    });
  });

  test("J141 — /compliance shows pseudonym resolution flow diagram", async ({
    page,
  }) => {
    await page.goto("/compliance");
    await trustCentersLoaded(page);

    const cards = page.getByTestId("trust-center-card");
    const count = await cards.count();
    if (count === 0) {
      test.skip(true, "No trust center seed data");
      return;
    }

    // Flow diagram labels within a trust center card
    await expect(page.getByText("Provider PSN").first()).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText(/SPE \(TEE\)/i).first()).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("Researcher").first()).toBeVisible({
      timeout: T,
    });
  });

  test("J142 — /compliance shows SPE session table when sessions seeded", async ({
    page,
  }) => {
    await page.goto("/compliance");
    // The sessions arrive with the trust centres, in the same response.
    await trustCentersLoaded(page);

    const speTable = page.getByText(/Active SPE Sessions/i);
    const isVisible = await speTable.isVisible().catch(() => false);
    if (!isVisible) {
      test.skip(true, "No SPE sessions seeded — run seed-trust-center.cypher");
      return;
    }

    await expect(speTable).toBeVisible({ timeout: T });
    const sessionRows = page.getByTestId("spe-session-row");
    await expect(sessionRows.first()).toBeVisible({ timeout: T });
  });
});
