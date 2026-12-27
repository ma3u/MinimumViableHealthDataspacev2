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
 * J1120–J1123: a researcher who already holds a valid agreement for an offer
 * goes straight to the transfer, instead of negotiating again (#1451).
 *
 * A DSP negotiation takes seconds on the hub and the control plane's CPU caps
 * how many agree per second (docs/developer/edc-1-0-under-load.md). The page
 * offers an agreement the consumer holds next to "Negotiate anew", never
 * silently, and only while the data permit that covers the request now was
 * issued before the agreement was signed (lib/agreement-reuse.ts).
 *
 * Runs anywhere the API routes run. Without a connector (CI, the nightly) the
 * negotiation is the demonstrator's own record, which the look-up offers in
 * the same way; on the compose stack it is the connector's agreement.
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAs, skipIfKeycloakDown, skipIfNeo4jDown, T } from "./helpers";
import { signedInRequest, NO_FORGED_SESSION } from "../helpers/forged-session";

/** PharmaCo consumes, AlphaKlinik provides, as on J900–J902. */
async function pickParties(page: Page) {
  for (const [name, needle] of [
    [/Requesting as/i, "PharmaCo Research AG"],
    [/^Data Provider$/i, "AlphaKlinik Berlin"],
  ] as const) {
    const select = page.getByRole("combobox", { name });
    const value = await select
      .locator("option", { hasText: needle })
      .first()
      .getAttribute("value");
    expect(value, `no option matching ${needle}`).toBeTruthy();
    await select.selectOption(value!);
  }
}

/**
 * Open /negotiate, ask AlphaKlinik's catalogue, select its first offer and
 * wait until the page has looked for an agreement held for it. Returns the
 * look-up's answer.
 */
async function selectFirstOffer(page: Page) {
  await page.goto("/negotiate");
  await pickParties(page);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("catalog=true"), {
      timeout: T,
    }),
    page.getByRole("button", { name: /Discover Offers/i }).click(),
  ]);
  const lookup = page.waitForResponse(
    (r) => r.url().includes("/api/agreements/reusable?"),
    { timeout: T },
  );
  await page
    .locator("div")
    .filter({ hasText: /offer\(s\) found/ })
    .last()
    .getByRole("button")
    .first()
    .click();
  const response = await lookup;
  expect(response.status()).toBe(200);
  await expect(page.getByTestId("agreement-reuse-checking")).toHaveCount(0, {
    timeout: T,
  });
  return (await response.json()) as {
    reusable: { agreementId: string } | null;
    declined: { code: string; reason: string } | null;
  };
}

test.describe("Using an agreement again (#1451)", () => {
  test("J1120 — no session, no look-up: 401 with an error body", async ({
    request,
  }) => {
    const res = await request.get(
      "/api/agreements/reusable?participantId=pharmaco&assetId=fhir-patient-search&providerDid=did:web:alpha-klinik.de:participant",
      { timeout: 15_000 },
    );
    expect(res.status()).toBe(401);
    expect(typeof (await res.json()).error).toBe("string");
  });

  test("J1121 — the look-up refuses a bad request and answers a good one", async () => {
    // The operator, who may act as any context (ADR-129): a forged test
    // login acts for no organisation, so the good request would be refused.
    const api = await signedInRequest(undefined, "edcadmin");
    test.skip(!api, NO_FORGED_SESSION);
    const missing = await api!.get(
      "/api/agreements/reusable?participantId=pharmaco&assetId=fhir-patient-search",
      { timeout: 15_000 },
    );
    expect(missing.status()).toBe(400);
    expect((await missing.json()).error).toMatch(/providerDid/);

    // An offer nobody negotiated: nothing to use, and no error either.
    const none = await api!.get(
      `/api/agreements/reusable?participantId=pharmaco&assetId=e2e-none-${Date.now()}&providerDid=did:web:alpha-klinik.de:participant`,
      { timeout: 30_000 },
    );
    expect(none.status()).toBe(200);
    const body = await none.json();
    expect(body.reusable).toBeNull();
    expect(body.declined).toBeNull();
    await api!.dispose();
  });

  test("J1122 — an agreement held already leads straight to the transfer", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");
    // The look-up asks the permit register in the graph.
    await skipIfNeo4jDown(page);

    let answer = await selectFirstOffer(page);
    if (!answer.reusable) {
      // Hold one first: agree to the offer's terms and negotiate.
      await page
        .getByRole("checkbox", { name: /I have read these terms and agree/i })
        .check();
      const [created] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().endsWith("/api/negotiations") &&
            r.request().method() === "POST",
          { timeout: T },
        ),
        page.getByRole("button", { name: /Start Negotiation/i }).click(),
      ]);
      expect(created.status()).toBe(201);
      const negotiation = await created.json();
      if (negotiation.demo !== true) {
        // A connector's negotiation is agreed in seconds; wait for it.
        await expect(
          page
            .getByTestId("negotiation-progress")
            .getByRole("link", { name: /Continue to transfer/i }),
        ).toBeVisible({ timeout: 60_000 });
      }
      answer = await selectFirstOffer(page);
    }

    // The permit check is part of the answer: say which rule refused it.
    expect(answer.declined, JSON.stringify(answer.declined)).toBeNull();
    expect(answer.reusable?.agreementId).toBeTruthy();
    const panel = page.getByTestId("agreement-reuse");
    await expect(panel).toBeVisible({ timeout: T });
    await expect(panel).toContainText(/Data permit/);
    await test.info().attach("the agreement offered", {
      body: await panel.screenshot(),
      contentType: "image/png",
    });
    // Offered, not used: no second "Start Negotiation" while it shows.
    await expect(
      page.getByRole("button", { name: /Start Negotiation/i }),
    ).toHaveCount(0);

    const contractId = answer.reusable!.agreementId;
    await panel.getByTestId("use-existing-agreement").click();
    await expect(page).toHaveURL(/\/data\/transfer\?/, { timeout: T });
    expect(new URL(page.url()).searchParams.get("contractId")).toBe(contractId);
    const linked = page.locator(`[id="contract-${contractId}"]`);
    await expect(linked).toBeVisible({ timeout: T });
    await expect(linked.getByTestId("start-transfer")).toBeVisible({
      timeout: T,
    });
  });

  test("J1123 — Negotiate anew brings back the terms and the negotiation", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");
    await skipIfNeo4jDown(page);
    const answer = await selectFirstOffer(page);
    test.skip(
      !answer.reusable,
      `this stack holds no agreement to use for the first offer yet (J1122 makes one): ${JSON.stringify(
        answer.declined,
      )}`,
    );

    await page.getByTestId("negotiate-anew").click();
    await expect(page.getByTestId("agreement-reuse")).toHaveCount(0);
    const negotiate = page.getByRole("button", { name: /Start Negotiation/i });
    await expect(negotiate).toBeDisabled({ timeout: T });
    await page
      .getByRole("checkbox", { name: /I have read these terms and agree/i })
      .check();
    await expect(negotiate).toBeEnabled({ timeout: T });
  });
});
