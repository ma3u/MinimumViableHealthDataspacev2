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
 * Captures the pictures of docs/developer/openehr-demo.md (#1386 A8).
 *
 * Needs a hub that path 1 has loaded (scripts/openehr/path1.py load), and a
 * UI on the same Neo4j. A picture without its openEHR content is a failure,
 * not a picture: every shot waits for the text it is there to show.
 *
 *   NEXTAUTH_SECRET=<the UI's> PLAYWRIGHT_BASE_URL=http://localhost:3000 \
 *     npx playwright test capture-screenshots-openehr --project=live
 *
 * Run by hand only: the chromium project ignores capture-screenshots*.
 */
import { expect, test, type Page } from "@playwright/test";
import path from "path";
import { signInPage, NO_FORGED_SESSION } from "./helpers/forged-session";
import type { Persona } from "./helpers/forged-session";

const IMG = path.resolve(__dirname, "../../../docs/developer/img");

async function open(page: Page, persona: Persona, url: string) {
  const signedIn = await signInPage(page, persona, { realmMail: true });
  test.skip(!signedIn, NO_FORGED_SESSION);
  await page.goto(url);
  // Next.js's development button is not part of the hub.
  await page.addStyleTag({ content: "nextjs-portal { display: none }" });
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(1_000);
  await page.screenshot({ path: path.join(IMG, `openehr-demo-${name}.png`) });
}

test.describe("openEHR demo pictures", () => {
  test.use({
    viewport: { width: 1440, height: 900 },
    // The live project always opens port 3003; the session is signed for
    // PLAYWRIGHT_BASE_URL (forged-session.ts), so the pages must be too.
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
  });
  test.setTimeout(90_000);

  test("the dataset in the catalogue", async ({ page }) => {
    await open(page, "researcher", "/catalog?search=openEHR");
    await page
      .getByText("AlphaKlinik Berlin openEHR records")
      .first()
      .waitFor({ timeout: 30_000 });
    await page
      .getByRole("button", { name: "View dataset details" })
      .first()
      .click();
    await expect(
      page.getByText("dataset:alphaklinik-openehr-cdr").last(),
    ).toBeVisible({ timeout: 20_000 });
    await shot(page, "catalogue");
  });

  test("a diagnosis with its composition", async ({ page }) => {
    await open(page, "patient1", "/overview");
    // The scene is a canvas: the node is where the fixed layout puts it at
    // this viewport, and the panel's text says whether it was hit.
    await page.waitForTimeout(6_000);
    // A click counts for the node under the pointer, which the scene looks
    // up as it draws: wait for the node's tooltip first.
    await page.mouse.move(970, 526);
    await page.mouse.move(977, 533, { steps: 4 });
    await expect(page.getByText("since 2015-11-02")).toBeVisible();
    await page.mouse.click(977, 533);
    await expect(
      page.getByText("openEHR CDR, template EPS Patient Summary"),
    ).toBeVisible({ timeout: 10_000 });
    await shot(page, "diagnosis");
  });

  test("openEHR as a validation source", async ({ page }) => {
    await open(page, "clinicuser", "/eehrxf");
    const card = page.getByText("openEHR CDR via openFHIR");
    await card.waitFor({ timeout: 30_000 });
    // The panels above it fill in after it: scroll once they have.
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1_500);
    await card.evaluate((e) => e.scrollIntoView({ block: "center" }));
    await shot(page, "eehrxf-source");
  });

  test("what the validator says about one record", async ({ page }) => {
    await open(page, "clinicuser", "/eehrxf");
    await page
      .getByText("Condition (EU core)", { exact: true })
      .first()
      .locator("xpath=ancestor::div[.//button][1]")
      .getByRole("button", { name: "View resources" })
      .click({ timeout: 30_000 });
    const viewer = page.getByTestId("validation-viewer");
    await expect(
      viewer.getByText("Validated resources: Condition (EU core)"),
    ).toBeVisible({ timeout: 20_000 });
    await viewer.getByLabel("Source").selectOption("openehr");
    await expect(
      viewer.getByText("From the optional openEHR overlay"),
    ).toBeVisible();
    await shot(page, "eehrxf-condition");
  });
});
