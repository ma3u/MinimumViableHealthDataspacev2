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
 * #1219 (ADR-103): the facade serves the mapped code beside the original.
 * An ATC coding after the RxNorm one, the EDQM dose form as Medication.form,
 * an Orphacode after the SNOMED CT code; each once, and nothing for a code
 * no mapping starts from.
 */
import { describe, it, expect, vi } from "vitest";
import {
  CODE_MAPPING_QUERY,
  applyMappedCodings,
  mappableCodes,
  mappedCodingOf,
  withMappedCodings,
  type MappedCoding,
} from "../src/code-mappings.js";
import { RXNORM, SNOMED, toFhirResource } from "../src/fhir-resource.js";
import { forSecondaryUse } from "../src/opt-out.js";

const ATC: MappedCoding = {
  sourceSystem: RXNORM,
  sourceCode: "314076",
  element: "code",
  system: "http://www.whocc.no/atc",
  code: "C09AA03",
  display: "lisinopril",
  version: "2026",
};
const FORM: MappedCoding = {
  sourceSystem: RXNORM,
  sourceCode: "314076",
  element: "form",
  system: "http://standardterms.edqm.eu",
  code: "10219000",
  display: "Tablet",
  version: "5 February 2025",
};
const ORPHA: MappedCoding = {
  sourceSystem: SNOMED,
  sourceCode: "56717001",
  element: "code",
  system: "http://www.orpha.net",
  code: "3389",
  display: "Tuberculosis",
  version: "2026-06-23",
};

const prescription = () =>
  toFhirResource(
    "MedicationRequest",
    { resourceId: "mr-1", code: "314076", display: "Lisinopril 10 mg" },
    "P1",
  );
const condition = (code: string) =>
  toFhirResource("Condition", { resourceId: `c-${code}`, code }, "P1");

type Med = {
  code: { coding: { system: string; code: string }[] };
  form?: { coding: { system: string; code: string; version?: string }[] };
};

describe("code mappings in the FHIR facade", () => {
  it("collects each coded (system, code) once", () => {
    const codes = mappableCodes([
      prescription(),
      prescription(),
      condition("56717001"),
      toFhirResource("Observation", { resourceId: "o1", code: "4548-4" }),
    ]);
    expect(codes).toEqual([
      { system: RXNORM, code: "314076" },
      { system: SNOMED, code: "56717001" },
    ]);
  });

  it("puts ATC after RxNorm and the EDQM dose form in Medication.form", () => {
    const mr = prescription();
    applyMappedCodings([mr], [ATC, FORM]);
    const med = (mr.contained as Med[])[0];
    expect(med.code.coding.map((c) => c.system)).toEqual([
      RXNORM,
      "http://www.whocc.no/atc",
    ]);
    expect(med.code.coding[1]).toMatchObject({
      code: "C09AA03",
      version: "2026",
    });
    expect(med.form?.coding).toEqual([
      {
        system: "http://standardterms.edqm.eu",
        version: "5 February 2025",
        code: "10219000",
        display: "Tablet",
      },
    ]);
  });

  it("adds a mapping once, however often it is applied", () => {
    const mr = prescription();
    applyMappedCodings([mr], [ATC, ATC]);
    applyMappedCodings([mr], [ATC]);
    expect((mr.contained as Med[])[0].code.coding).toHaveLength(2);
  });

  it("puts the Orphacode after the SNOMED CT code of a rare disease only", () => {
    const tb = condition("56717001");
    const asthma = condition("195967001");
    applyMappedCodings([tb, asthma], [ORPHA]);
    const codings = (r: typeof tb) =>
      (r.code as { coding: { code: string }[] }).coding.map((c) => c.code);
    expect(codings(tb)).toEqual(["56717001", "3389"]);
    expect(codings(asthma)).toEqual(["195967001"]);
  });

  it("skips a result row that lacks a field", () => {
    const row = { ...ATC, element: "code" } as Record<string, unknown>;
    expect(mappedCodingOf((k) => row[k])).toMatchObject({ code: "C09AA03" });
    expect(mappedCodingOf((k) => ({ ...row, code: null })[k])).toBeUndefined();
    expect(
      mappedCodingOf((k) => ({ ...row, element: "x" })[k]),
    ).toBeUndefined();
  });

  it("asks the graph once per answer, and not at all without a code", async () => {
    const run = vi.fn().mockResolvedValue({
      records: [
        { get: (k: string) => (ATC as unknown as Record<string, unknown>)[k] },
      ],
    });
    const mr = prescription();
    await withMappedCodings({ run }, [mr, condition("56717001")]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0]).toBe(CODE_MAPPING_QUERY);
    expect(run.mock.calls[0][1]).toEqual({
      codes: [
        { system: RXNORM, code: "314076" },
        { system: SNOMED, code: "56717001" },
      ],
      rxnorm: RXNORM,
    });
    expect((mr.contained as Med[])[0].code.coding).toHaveLength(2);

    run.mockClear();
    await withMappedCodings({ run }, [
      toFhirResource("Patient", { resourceId: "P1" }),
    ]);
    expect(run).not.toHaveBeenCalled();
  });

  it("matches CodeMapping by its literal label and indexed key", () => {
    // The Azure seed stalled on `label IN labels(n)` (#1288); this lookup
    // runs on every $everything, so it seeks CodeMapping(sourceSystem, sourceCode).
    expect(CODE_MAPPING_QUERY).toContain(
      "MATCH (cm:CodeMapping {sourceSystem: k.system, sourceCode: k.code})",
    );
    expect(CODE_MAPPING_QUERY).not.toMatch(/labels\(/);
  });

  it("reads no person-level data, so the opt-out rewrite leaves it alone", () => {
    expect(forSecondaryUse(CODE_MAPPING_QUERY)).toBe(CODE_MAPPING_QUERY);
  });
});
