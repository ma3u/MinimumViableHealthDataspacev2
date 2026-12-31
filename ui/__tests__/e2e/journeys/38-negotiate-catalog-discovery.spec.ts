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
 * J900-J902: the negotiation flow returns offers and leads on to the transfer.
 * J1142: Discover Data's "Negotiate Access" hands its provider over.
 * J1143-J1144: the Data Provider list shows the provider the page asks, also
 * when the link names one the list does not offer.
 *
 * This guards a regression that reached the live demo: the participant dropdown
 * is served from public/mock/participants.json whenever the connector reports no
 * ACTIVATED contexts, so "Discover Offers" was sending a demo context id to the
 * live connector, getting a correct 404, and printing the raw EDC error where
 * the offer list should be.
 *
 * The assertion is on the contract the demo depends on, not on which path served
 * it: offers appear and no connector error is shown. It therefore keeps passing
 * once the Azure EDC stack is seeded (issue #25) and the catalogue becomes live.
 *
 * J902 carries that through to the end of the walkthrough. Each fix so far moved
 * the dead end one click further along: the catalogue, then the negotiation, then
 * the agreement that the transfer page reads. This asserts the whole path, so the
 * next such break shows up here rather than in front of an audience.
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAs, skipIfKeycloakDown, T } from "./helpers";

/**
 * PharmaCo consumes, AlphaKlinik provides. The other way round returns
 * nothing even when everything works, because a data user holds no datasets.
 *
 * The selects are found by their labels. The first <select> on the page is
 * the language picker in the navigation (#782), so picking by position chose
 * a language and waited for an option that list never has.
 */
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

test.describe("Contract negotiation, catalog discovery", () => {
  test("J900 Discover Offers returns offers, never a raw connector error", async ({
    page,
  }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");

    await page.goto("/negotiate");
    await expect(
      page.getByRole("heading", { name: /Contract Negotiation/i }),
    ).toBeVisible({ timeout: T });

    await pickParties(page);

    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("catalog=true"), {
        timeout: T,
      }),
      page.getByRole("button", { name: /Discover Offers/i }).click(),
    ]);

    expect(response.status()).toBe(200);
    await expect(page.getByText(/offer\(s\) found/i)).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText(/EDC API error/i)).toHaveCount(0);
  });

  test("J901 a demo catalogue says so, a live one does not", async ({
    page,
  }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");
    await page.goto("/negotiate");

    await pickParties(page);

    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("catalog=true"), {
        timeout: T,
      }),
      page.getByRole("button", { name: /Discover Offers/i }).click(),
    ]);
    const body = await response.json();

    // Whichever path served it, the page must not misrepresent which one it was.
    const note = page.getByText(/demonstrator's own catalogue/i);
    await expect(note).toHaveCount(body.demo === true ? 1 : 0);
  });

  test("J902 a negotiation leads on to the transfer step", async ({ page }) => {
    // A connector's negotiation takes seconds to be agreed; room for that.
    test.setTimeout(90_000);
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");
    await page.goto("/negotiate");

    await pickParties(page);

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("catalog=true"), {
        timeout: T,
      }),
      page.getByRole("button", { name: /Discover Offers/i }).click(),
    ]);

    // Pick the first offer, which enables Step 2. The offers are the buttons of
    // the container holding the "N offer(s) found" line, so this does not depend
    // on which datasets the catalogue happens to carry.
    const offerList = page
      .locator("div")
      .filter({ hasText: /offer\(s\) found/ })
      .last();
    const lookup = page
      .waitForResponse((r) => r.url().includes("/api/agreements/reusable?"), {
        timeout: T,
      })
      .catch(() => null);
    await offerList.getByRole("button").first().click();
    // An agreement held already is offered before a new negotiation (#1451,
    // J1122); this journey negotiates, so it takes "Negotiate anew".
    await lookup;
    await expect(page.getByTestId("agreement-reuse-checking")).toHaveCount(0, {
      timeout: T,
    });
    if (await page.getByTestId("negotiate-anew").isVisible()) {
      await page.getByTestId("negotiate-anew").click();
    }
    const negotiate = page.getByRole("button", { name: /Start Negotiation/i });

    // The offer's terms gate the negotiation (#876, ADR-077): Start Negotiation
    // stays disabled until the user agrees to them.
    const agree = page.getByRole("checkbox", {
      name: /I have read these terms and agree/i,
    });
    await expect(agree).toBeVisible({ timeout: T });
    await expect(negotiate).toBeDisabled();
    await agree.check();
    await expect(negotiate).toBeEnabled({ timeout: T });

    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/negotiations") &&
          r.request().method() === "POST",
        { timeout: T },
      ),
      negotiate.click(),
    ]);

    // Whether the connector took the negotiation or the demonstrator recorded it,
    // the step must not end here: the walkthrough's next stop is the transfer
    // page, which only lists agreements from finalized negotiations. A demo
    // negotiation left at REQUESTED was a dead end one click later.
    expect(response.status()).toBe(201);
    const body = await response.json();
    expect(body["@id"]).toBeTruthy();

    if (body.demo === true) {
      await expect(page.getByText(/Demo negotiation recorded/i)).toBeVisible({
        timeout: T,
      });
      // Finalized here rather than by a counter-party, so the row has to say so.
      await expect(page.getByText("Demo").first()).toBeVisible({ timeout: T });
      expect(body.contractAgreementId).toContain("demo-agreement:");
    }

    // The link to this negotiation's agreement, not the first of the history:
    // on a stack with a connector the history holds earlier agreements too.
    // A connector's negotiation is followed until it is agreed and then offers
    // "Continue to transfer" (#879); a demo one is agreed at once and its row
    // links its demo agreement.
    const transferLink =
      body.demo === true
        ? page
            .locator(
              `a[href*="contractId=${encodeURIComponent(
                body.contractAgreementId,
              )}"]`,
            )
            .first()
        : page
            .getByTestId("negotiation-progress")
            .getByRole("link", { name: /Continue to transfer/i });
    await expect(transferLink).toBeVisible({ timeout: 60_000 });
    const contractId = new URL(
      (await transferLink.getAttribute("href")) ?? "",
      page.url(),
    ).searchParams.get("contractId");
    expect(contractId).toBeTruthy();

    await transferLink.click();
    await expect(
      page.getByRole("heading", { name: /Data Transfer/i }).first(),
    ).toBeVisible({ timeout: T });

    // The agreement the negotiation produced is listed here and can be
    // transferred, not absent. The page lists agreements with their next
    // action since #876, where it had a checkbox per agreement before; the
    // linked one is the row the page scrolls to.
    const linked = page.locator(`[id="contract-${contractId}"]`);
    await expect(linked).toBeVisible({ timeout: T });
    await expect(linked.getByTestId("start-transfer")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText(/EDC API error/i)).toHaveCount(0);
  });

  test("J1142 Negotiate Access on Discover Data asks the provider it names", async ({
    page,
  }) => {
    // Found in the ADR-141 browser check (2026-12-30). Discover names the
    // provider by its context id, a UUID on the EDC 1.0 stack and a hex id in
    // the fixtures, which says nothing about the DID. The negotiate page built
    // a DID from it that no context has, and the catalogue answered 502 until
    // the provider was chosen again in the list.
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");
    await page.goto("/data/discover");

    // An asset of AlphaKlinik's connector context. Its row, not the page: an
    // asset id the graph layer's AlphaKlinik shares opens that row as well.
    const asset = page
      .getByRole("button")
      .filter({ hasText: "Provider: identityhub:7083:alpha-klinik" })
      .first();
    await expect(asset).toBeVisible({ timeout: T });
    await asset.click();
    const link = asset
      .locator("xpath=..")
      .getByRole("link", { name: /Negotiate Access/i });
    const href = new URL((await link.getAttribute("href")) ?? "", page.url());
    const providerId = href.searchParams.get("providerId") ?? "";
    const assetId = href.searchParams.get("assetId") ?? "";
    expect(providerId, "the link names the provider").toBeTruthy();

    const listed = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/participants",
      { timeout: T },
    );
    await link.click();
    await expect(page).toHaveURL(/\/negotiate\?/, { timeout: T });
    const contexts = (await (await listed).json()) as {
      "@id": string;
      identity?: string;
    }[];
    const identity = contexts.find((c) => c["@id"] === providerId)?.identity;
    expect(identity, `GET /api/participants lists ${providerId}`).toBeTruthy();

    // Preselected: nobody chooses the provider again
    await expect(
      page.getByRole("combobox", { name: /^Data Provider$/i }),
    ).toHaveValue(providerId, { timeout: T });

    const [catalog] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("catalog=true"), {
        timeout: T,
      }),
      page.getByRole("button", { name: /Discover Offers/i }).click(),
    ]);
    expect(new URL(catalog.url()).searchParams.get("providerDid")).toBe(
      identity,
    );
    expect(catalog.status()).toBe(200);
    await expect(page.getByText(/offer\(s\) found/i)).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText(/Failed to fetch/i)).toHaveCount(0);

    // The offer for the linked asset is selected, where the catalogue lists
    // it. Every fixture asset has a demo offer, so it always does in CI.
    const body = (await catalog.json()) as { dataset?: unknown };
    const offered = ([] as { "@id"?: string }[]).concat(
      (body.dataset ?? []) as { "@id"?: string }[],
    );
    if (offered.some((d) => d["@id"] === assetId)) {
      await expect(page.getByText("Selected:")).toBeVisible({ timeout: T });
    }
  });

  test("J1143 a linked provider the participant list does not hold is the one the list shows", async ({
    page,
  }) => {
    // The graph layer's AlphaKlinik Berlin (did:web:alpha-klinik.de:participant)
    // is an asset group of /api/assets and no participant context. Discover
    // Offers asked it by the link's DID while the Data Provider list showed
    // its first entry, AlphaKlinik's own context on the compose stack.
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");
    await page.goto("/data/discover");

    const asset = page
      .getByRole("button")
      .filter({ hasText: "FHIR Care Plan Registry" })
      .filter({ hasText: "Provider: alpha-klinik.de:participant" })
      .first();
    await expect(asset).toBeVisible({ timeout: T });
    await asset.click();
    const link = asset
      .locator("xpath=..")
      .getByRole("link", { name: /Negotiate Access/i });
    const href = new URL((await link.getAttribute("href")) ?? "", page.url());
    const providerId = href.searchParams.get("providerId") ?? "";
    const providerDid = href.searchParams.get("providerDid");
    expect(providerDid).toBe("did:web:alpha-klinik.de:participant");

    await link.click();
    await expect(page).toHaveURL(/\/negotiate\?/, { timeout: T });

    const provider = page.getByRole("combobox", { name: /^Data Provider$/i });
    await expect(provider).toHaveValue(providerId, { timeout: T });
    await expect(provider.locator("option:checked")).toHaveText(
      "AlphaKlinik Berlin (alpha-klinik.de:participant)",
    );

    const [catalog] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("catalog=true"), {
        timeout: T,
      }),
      page.getByRole("button", { name: /Discover Offers/i }).click(),
    ]);
    expect(new URL(catalog.url()).searchParams.get("providerDid")).toBe(
      providerDid,
    );
    expect(catalog.status()).toBe(200);
    await expect(page.getByText(/offer\(s\) found/i)).toBeVisible({
      timeout: T,
    });
    // The demo catalogue of that group offers the linked asset
    await expect(page.getByText("Selected:")).toBeVisible({ timeout: T });
  });

  test("J1144 Negotiate Access on the requester's own asset says so and asks the provider the list shows", async ({
    page,
  }) => {
    // Discover Data lists PharmaCo Research AG's own assets too. Its link
    // named the requester itself, whom the Data Provider list leaves out: the
    // list showed its first entry while Discover Offers asked the requester.
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");
    await page.goto("/data/discover");

    const asset = page
      .getByRole("button")
      .filter({ hasText: "Provider: identityhub:7083:pharmaco" })
      .first();
    await expect(asset).toBeVisible({ timeout: T });
    await asset.click();
    const link = asset
      .locator("xpath=..")
      .getByRole("link", { name: /Negotiate Access/i });
    const providerId =
      new URL(
        (await link.getAttribute("href")) ?? "",
        page.url(),
      ).searchParams.get("providerId") ?? "";
    expect(providerId, "the link names the provider").toBeTruthy();

    const listed = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/participants",
      { timeout: T },
    );
    await link.click();
    await expect(page).toHaveURL(/\/negotiate\?/, { timeout: T });
    const contexts = (await (await listed).json()) as {
      "@id": string;
      identity?: string;
    }[];

    await expect(page.getByTestId("linked-provider-note")).toContainText(
      "the participant you request as",
      { timeout: T },
    );
    const provider = page.getByRole("combobox", { name: /^Data Provider$/i });
    await expect(provider).toBeEnabled({ timeout: T });
    const shownId = await provider.inputValue();
    expect(shownId, "not the requester itself").not.toBe(providerId);
    const identity = contexts.find((c) => c["@id"] === shownId)?.identity;
    expect(identity, `GET /api/participants lists ${shownId}`).toBeTruthy();

    const [catalog] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("catalog=true"), {
        timeout: T,
      }),
      page.getByRole("button", { name: /Discover Offers/i }).click(),
    ]);
    expect(new URL(catalog.url()).searchParams.get("providerDid")).toBe(
      identity,
    );
    expect(catalog.status()).toBe(200);
  });
});
