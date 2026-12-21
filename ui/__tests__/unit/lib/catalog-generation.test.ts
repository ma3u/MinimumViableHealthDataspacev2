/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/** The provenance of a generated dataset and the standard filter (#1432). */
import { describe, it, expect } from "vitest";
import { generationOf } from "@/lib/catalog-generation";
import { standardOf } from "@/lib/catalog-standard";

describe("generationOf", () => {
  it("gives nothing for a dataset that was not generated", () => {
    expect(generationOf(null)).toEqual({});
    expect(generationOf({ provSoftware: "x" })).toEqual({});
  });

  it("survives a quality value that is not JSON", () => {
    const g = generationOf({ provStandard: "ig#1", omopIgQuality: "{oops" });
    expect(g.quality).toEqual([]);
    expect(g.generatedBy?.maps).toEqual([]);
  });
});

describe("standardOf", () => {
  it("reads the standard from conformsTo", () => {
    expect(
      standardOf("https://ohdsi.github.io/CommonDataModel/cdm54.html"),
    ).toBe("OMOP CDM");
    expect(standardOf("http://hl7.org/fhir/R4")).toBe("FHIR R4");
    expect(standardOf("https://example.org/csv")).toBe("Other");
    expect(standardOf(undefined)).toBe("Other");
  });
});
