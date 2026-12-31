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
 * J1113, J1114, J1138, J1139 and J1141: a data holder registers an asset on the
 * share page.
 *
 * The page sent no asset id and POST /api/assets answers 400 without one, so
 * the form failed on every stack with a connector. The static build hid it:
 * fetchApi answers every mutation there with a 200. The page now makes the id
 * from the name, shows it, and sends it with the data source as an HttpData
 * address.
 *
 * No route deletes an asset, so J1114 registers nothing where a connector
 * answers: it submits the name of an asset the connector already holds, once
 * the page shows that asset's id, and expects the 409. Only where no connector
 * answers, as in CI, does it send a new name, which nothing can register there.
 *
 * J1138 picks the dataset the asset releases (ADR-130). It sends only what the
 * hub refuses before it asks the connector, so it registers nothing either.
 *
 * J1141 is the offer (ADR-141): the form names one of the proxy's searches as
 * the data source and a standard policy as the terms, and the hub refuses any
 * other terms and any other host, again before it asks the connector. That an
 * offered asset reaches another participant's catalogue and a pull returns its
 * dataset's patients is the browser check in the pull request, since every run
 * would leave an asset and its offer behind.
 *
 *   E2E_FORGED_SESSIONS=1 NEXTAUTH_SECRET=... PLAYWRIGHT_BASE_URL=http://localhost:3000 \
 *     npx playwright test __tests__/e2e/journeys/59-share-register-asset.spec.ts --project=chromium
 */
import { test, expect, type Page } from "@playwright/test";
import {
  apiGet,
  loginAs,
  skipIfKeycloakDown,
  skipIfNeo4jDown,
  T,
} from "./helpers";

/** The proxy's patient search, as the form names it (ADR-141). */
const SOURCE = "/fhir/Patient";

interface ListedAsset {
  "@id"?: string;
  "@type"?: string;
  name?: string;
  "edc:name"?: string;
  properties?: { name?: string };
}

const nameOf = (a: ListedAsset) =>
  a.name || a["edc:name"] || a.properties?.name || a["@id"] || "";

/** The seed's ids are their names in lower case, joined by hyphens. */
const plainSlug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** Opens Register New and waits for a participant context to be selected. */
async function openRegisterNew(page: Page): Promise<string> {
  await page.goto("/data/share?lang=en");
  await page.getByRole("button", { name: "Register New" }).click();
  await expect(
    page.getByRole("heading", { name: "Register Data Asset" }),
  ).toBeVisible({ timeout: T });
  // The contexts arrive with the asset list, seconds later on a live stack.
  const ctx = page.getByLabel("Participant Context");
  await expect.poll(() => ctx.inputValue(), { timeout: 30_000 }).not.toBe("");
  return ctx.inputValue();
}

test.describe("Data holder registers an asset on the share page", () => {
  test.beforeEach(async ({ page }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "clinicuser", "clinicuser");
  });

  test("J1113 Register New shows the id it will register and none of My Assets", async ({
    page,
  }) => {
    const res = await page.request.get("/api/assets");
    expect(res.status()).toBe(200);
    const groups = (await res.json()) as { assets?: ListedAsset[] }[];
    const names = groups.flatMap((g) => g.assets ?? []).map(nameOf);
    test.skip(names.length === 0, "no asset on this stack for My Assets");

    // Every clinic is seeded with the same ids. The list was keyed by the id
    // alone, and React left such cards behind in the Register New box.
    await page.goto("/data/share?lang=en");
    await expect(page.getByText(names[0], { exact: true }).first()).toBeVisible(
      { timeout: 30_000 },
    );
    await page.getByRole("button", { name: "Register New" }).click();
    await expect(
      page.getByRole("heading", { name: "Register Data Asset" }),
    ).toBeVisible({ timeout: T });
    await expect(page.getByText(names[0], { exact: true })).toHaveCount(0);

    await page.getByLabel("Asset Name").fill("Kardiologie Kohorte Köln 2026");
    const preview = page.getByTestId("asset-id-preview");
    await expect(preview).toContainText(
      "Asset ID: kardiologie-kohorte-koln-2026",
    );
    await expect(preview).toContainText(
      "It cannot be changed after registering.",
    );
  });

  test("J1114 the form sends the id with its data source and the connector answers for it", async ({
    page,
  }) => {
    const ctx = await openRegisterNew(page);
    const res = await page.request.get(
      `/api/assets?participantId=${encodeURIComponent(ctx)}`,
    );
    expect(res.status()).toBe(200);
    const body = (await res.json()) as (ListedAsset & { assets?: unknown })[];
    // A connector answers with the assets it holds. Without one the route
    // falls back to its demo groups, each with an assets array.
    const connector =
      Array.isArray(body) && !body.some((x) => Array.isArray(x?.assets));

    let name: string;
    let heldId: string | undefined;
    if (connector) {
      const twin = body.find(
        (a) =>
          a["@type"] === "Asset" &&
          typeof a["@id"] === "string" &&
          plainSlug(nameOf(a)) === a["@id"],
      );
      test.skip(
        !twin,
        "the connector holds no asset whose id is made from its name; a new " +
          "name would register an asset, and no route deletes one",
      );
      name = nameOf(twin!);
      heldId = twin!["@id"];
    } else {
      name = `Kardiologie Kohorte Köln ${Date.now()}`;
    }

    await page.getByLabel("Asset Name").fill(name);
    const shown = page.getByTestId("asset-id-preview").locator("code");
    await expect(shown).not.toBeEmpty();
    const id = ((await shown.textContent()) ?? "").trim();
    // Where a connector answers, submit only an id it already holds.
    if (heldId) expect(id).toBe(heldId);
    await expect(page.getByLabel("Data source")).toHaveValue(SOURCE);

    const [request] = await Promise.all([
      page.waitForRequest(
        (r) =>
          r.method() === "POST" && new URL(r.url()).pathname === "/api/assets",
      ),
      page.getByRole("button", { name: "Register Asset" }).click(),
    ]);
    expect(request.postDataJSON()).toMatchObject({
      participantId: ctx,
      assetId: id,
      name,
      baseUrl: SOURCE,
      policyId: "mvhd-ehds-permit-spe",
    });
    const response = await request.response();
    if (heldId) {
      expect(response?.status()).toBe(409);
      await expect(
        page.getByText(`An asset with the id "${id}" already exists`),
      ).toBeVisible({ timeout: T });
    } else {
      // No connector: the route reached for one and says so, not the 400.
      expect(response?.status()).toBe(502);
      await expect(page.getByText("Error: Failed to create asset")).toBeVisible(
        { timeout: T },
      );
    }
  });

  test("J1138 the holder picks one of its own datasets, and no other is accepted", async ({
    page,
  }) => {
    const ctx = await openRegisterNew(page);
    const list = `/api/assets/datasets?participantId=${encodeURIComponent(
      ctx,
    )}`;
    await skipIfNeo4jDown(page, list);
    const own = ((await apiGet(page, list)) as { datasetId: string }[]).map(
      (d) => d.datasetId,
    );
    expect(own).toContain("dataset:synthea-fhir-r4-mvd");
    expect(own).toContain("dataset:alphaklinik-openehr-cdr");
    // Limburg Medical Centre's.
    expect(own).not.toContain("dataset:prostate-cancer-registry");

    const picker = page.getByLabel("Dataset", { exact: true });
    await expect(picker).toBeEnabled({ timeout: T });
    const hint = page.getByTestId("asset-dataset-hint");
    await expect(hint).toContainText(
      "Without a dataset the asset is registered but not offered",
    );
    await picker.selectOption("dataset:synthea-fhir-r4-mvd");
    await expect(hint).toContainText(
      "A transfer of this offer needs a data permit for this dataset",
    );
    expect(await picker.locator("option").count()).toBe(own.length + 1);

    const register = (assetId: string, datasetId: string) =>
      page.request.post("/api/assets", {
        data: { participantId: ctx, assetId, name: "J1138", datasetId },
      });
    const foreign = await register(
      `e2e-j1138-${Date.now()}`,
      "dataset:prostate-cancer-registry",
    );
    expect(foreign.status(), await foreign.text()).toBe(403);

    // fhir-patient-search releases the FHIR cohort. A second link would stop
    // every transfer of it, at every holder.
    const second = await register(
      "fhir-patient-search",
      "dataset:alphaklinik-openehr-cdr",
    );
    expect(second.status(), await second.text()).toBe(409);
    expect((await second.json()).error).toContain(
      "already linked to another dataset",
    );
  });

  test("J1141 the form offers the proxy's searches under standard terms, and the hub takes no other", async ({
    page,
  }) => {
    const ctx = await openRegisterNew(page);

    const source = page.getByLabel("Data source");
    await expect(source).toHaveValue(SOURCE);
    await expect(source.locator("option")).toHaveText([
      "FHIR R4 patients of the dataset",
      "FHIR R4 observations of the dataset, with their patients",
    ]);
    await expect(source).toHaveAccessibleDescription(
      /It fetches no other address\./,
    );
    // No address to type: the hub serves the asset from its own search.
    await expect(page.getByLabel("Data Source URL")).toHaveCount(0);

    const terms = page.getByLabel("Terms of the offer");
    await expect(terms).toHaveValue("mvhd-ehds-permit-spe");
    expect(
      await terms
        .locator("option")
        .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value)),
    ).toEqual(["mvhd-ehds-permit-spe", "mvhd-ehds-ai-training"]);

    const register = (data: Record<string, string>) =>
      page.request.post("/api/assets", {
        data: {
          participantId: ctx,
          assetId: `e2e-j1141-${Date.now()}`,
          name: "J1141",
          datasetId: "dataset:synthea-fhir-r4-mvd",
          baseUrl: SOURCE,
          ...data,
        },
      });

    // A bonus programme's terms are not a data permit's (ADR-077).
    const bonus = await register({ policyId: "mvhd-bonus-programme" });
    expect(bonus.status(), await bonus.text()).toBe(400);
    expect((await bonus.json()).error).toContain("mvhd-ehds-permit-spe");

    // A URL parser reads both paths as another host.
    for (const baseUrl of [
      "//evil.example/fhir/Patient",
      "/\\evil.example/fhir/Patient",
    ]) {
      const elsewhere = await register({ baseUrl });
      expect(elsewhere.status(), baseUrl).toBe(400);
    }
  });

  test("J1139 My Assets names the dataset an offer releases", async ({
    page,
  }) => {
    const ctx = await openRegisterNew(page);
    await skipIfNeo4jDown(
      page,
      `/api/assets/fhir-patient-search/dataset?participantId=${encodeURIComponent(
        ctx,
      )}`,
    );
    await page.getByRole("button", { name: "My Assets" }).click();
    // Every clinic is seeded with the same offers: open them until one is held
    // in this session's own context, which alone shows its dataset.
    const cards = page.locator("button[aria-expanded]", {
      hasText: /FHIR/i,
    });
    await expect(cards.first()).toBeVisible({ timeout: T });
    const link = page.getByTestId("asset-dataset-link");
    for (let i = 0; i < (await cards.count()); i++) {
      await cards.nth(i).click();
      if (await link.isVisible()) break;
    }
    await expect(link).toContainText("dataset:synthea-fhir-r4-mvd", {
      timeout: T,
    });
    await expect(link.getByRole("combobox")).toHaveCount(0);
  });
});
