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
 * J1109–J1112: the researcher's OMOP catalogue (#1432, step 8).
 *
 * An OMOP CDM extract the HL7 FHIR to OMOP IG's maps made from the hub's
 * Synthea sample is described in the catalogue by
 * neo4j/register-omop-ig-catalogue.cypher, which scripts/fhir-omop/catalog.py
 * generates from the mapper's run. A researcher finds it by its standard and
 * reads how it was made and how far it agrees with the hub's own transform
 * before asking for access.
 *
 *   E2E_FORGED_SESSIONS=1 NEXTAUTH_SECRET=... PLAYWRIGHT_BASE_URL=http://localhost:3000 \
 *     npx playwright test __tests__/e2e/journeys/57-omop-ig-catalogue.spec.ts --project=chromium
 */
import { test, expect } from "@playwright/test";
import { loginAs, skipIfKeycloakDown } from "./helpers";

const EXTRACT = "dataset:omop-ig:synthea-fhir-r4-mvd";
const TITLE = /OMOP CDM 5\.4 extract of the hub's Synthea FHIR R4 sample/;

test.describe("Researcher's OMOP catalogue from the FHIR to OMOP IG", () => {
  test.beforeEach(async ({ page }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");
  });

  test("J1109 the catalogue lists the extract with how it was made", async ({
    page,
  }) => {
    const res = await page.request.get("/api/catalog");
    expect(res.status()).toBe(200);
    const rows = (await res.json()) as {
      id: string;
      conformsTo: string;
      generatedBy?: { standard: string; sourceDatasets: string[] };
      quality?: { table: string; rows: number }[];
    }[];
    const extract = rows.find((r) => r.id === EXTRACT);
    expect(extract, `${EXTRACT} in /api/catalog`).toBeTruthy();
    expect(extract?.conformsTo).toContain("ohdsi");
    expect(extract?.generatedBy?.standard).toBe("hl7.fhir.uv.omop#2.0.0");
    expect(extract?.generatedBy?.sourceDatasets).toContain(
      "dataset:synthea-fhir-r4-mvd",
    );
    expect(extract?.quality?.map((q) => q.table)).toContain("person");
  });

  test("J1110 the Standard filter finds it among the OMOP CDM datasets", async ({
    page,
  }) => {
    // The hub's FHIR dataset, which the extract was made from.
    const fhirSource = page.getByRole("heading", {
      name: "Synthea Synthetic FHIR R4 Patient Cohort",
    });
    await page.goto("/catalog", { waitUntil: "networkidle" });
    await expect(page.getByText(TITLE).first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(fhirSource.first()).toBeVisible();
    await page.getByRole("checkbox", { name: "Standard: OMOP CDM" }).check();
    await expect(page.getByText(TITLE).first()).toBeVisible();
    // A FHIR dataset is not an OMOP CDM one.
    await expect(fhirSource).toHaveCount(0);
  });

  test("J1111 the detail says how it was made and what was measured", async ({
    page,
  }) => {
    await page.goto("/catalog", { waitUntil: "networkidle" });
    await page
      .getByRole("searchbox", { name: "Search datasets" })
      .fill("FHIR to OMOP IG");
    await expect(page.getByTestId("dataset-details")).toHaveCount(1, {
      timeout: 30_000,
    });
    await page.getByTestId("dataset-details").click();
    const made = page.getByTestId("dataset-provenance");
    await expect(made).toContainText("dataset:synthea-fhir-r4-mvd");
    await expect(
      made.getByRole("link", { name: "hl7.fhir.uv.omop#2.0.0" }),
    ).toHaveAttribute("href", /hl7\.org\/fhir\/uv\/omop\/2\.0\.0/);
    await expect(page.getByTestId("adapted-note")).toContainText("keys, dates");
    const quality = page.getByTestId("dataset-quality");
    await expect(quality).toContainText("visit_occurrence");
    await expect(quality).toContainText("100 %");
    await expect(page.getByTestId("dataset-variables")).toContainText(
      "measurement:",
    );
  });

  test("J1112 its HealthDCAT-AP description carries prov and dqv", async ({
    page,
  }) => {
    const res = await page.request.get(
      `/api/catalog/jsonld?id=${encodeURIComponent(EXTRACT)}`,
    );
    test.skip(
      res.status() >= 500,
      `the Neo4j proxy does not answer (${res.status()}); the description is serialised there`,
    );
    expect(res.status()).toBe(200);
    const ds = (await res.json()) as Record<string, unknown>;
    expect(ds["dct:identifier"]).toBe(EXTRACT);
    const activity = ds["prov:wasGeneratedBy"] as Record<string, unknown>;
    expect(activity["@type"]).toBe("prov:Activity");
    expect(JSON.stringify(activity["prov:used"])).toContain(
      "dataset%3Asynthea-fhir-r4-mvd",
    );
    const measurements = ds["dqv:hasQualityMeasurement"] as unknown[];
    expect(measurements.length).toBeGreaterThan(0);
  });
});
