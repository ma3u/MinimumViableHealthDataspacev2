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
 * The id the share page gives a new asset (lib/asset-id.ts). POST /api/assets
 * refuses a body without one, and the page sent none until this was added.
 */
import { describe, it, expect } from "vitest";
import { assetIdFromName, ASSET_ID_MAX_LENGTH } from "@/lib/asset-id";

describe("assetIdFromName", () => {
  it("names an asset the way the seeded ones are named", () => {
    // jad/seed-data-assets.sh registers "FHIR Patient Search" as this id.
    expect(assetIdFromName("FHIR Patient Search")).toBe("fhir-patient-search");
    expect(assetIdFromName("OMOP CDM Cohort Statistics")).toBe(
      "omop-cdm-cohort-statistics",
    );
  });

  it("keeps an id that is already one", () => {
    expect(assetIdFromName("fhir-patient-cohort")).toBe("fhir-patient-cohort");
  });

  it("drops accents and spells out the sharp s", () => {
    expect(assetIdFromName("Kardiologie Köln, Große Straße")).toBe(
      "kardiologie-koln-grosse-strasse",
    );
    expect(assetIdFromName("Données de santé")).toBe("donnees-de-sante");
  });

  it("joins words with one hyphen and trims the ends", () => {
    expect(assetIdFromName("  --Cardiology: Cohort (2026)!  ")).toBe(
      "cardiology-cohort-2026",
    );
  });

  it("is empty for a blank name, so the page shows no id", () => {
    expect(assetIdFromName("")).toBe("");
    expect(assetIdFromName("   ")).toBe("");
  });

  it(`stops at ${ASSET_ID_MAX_LENGTH} characters without a trailing hyphen`, () => {
    const id = assetIdFromName(`${"a".repeat(63)} b c`);
    expect(id.length).toBeLessThanOrEqual(ASSET_ID_MAX_LENGTH);
    expect(id).toBe("a".repeat(63));
  });

  it("gives a name in another script an id, the same one every time", () => {
    const greek = assetIdFromName("Καρδιολογία");
    expect(greek).toMatch(/^asset-[0-9a-z]+$/);
    expect(assetIdFromName("Καρδιολογία")).toBe(greek);
    expect(assetIdFromName("Кардиология")).not.toBe(greek);
  });
});
