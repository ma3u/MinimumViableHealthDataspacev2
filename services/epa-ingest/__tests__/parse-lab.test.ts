/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseLabReport,
  parseNumber,
  parseReferenceRange,
  printedReference,
} from "../src/parse-lab.js";

const FIXTURE = readFileSync(
  join(__dirname, "fixtures/lab-report-de.txt"),
  "utf8",
);

describe("parseNumber", () => {
  it("reads a German decimal comma", () => {
    expect(parseNumber("87,3")).toBe(87.3);
    expect(parseNumber("0,92")).toBe(0.92);
  });

  it("treats a dot before exactly three digits as thousands grouping", () => {
    // 1.240 pg/ml NT-proBNP is 1240, not 1.24 - the difference between a normal
    // result and one that would send someone to a cardiologist.
    expect(parseNumber("1.240")).toBe(1240);
  });

  it("treats a dot before one or two digits as a decimal point", () => {
    expect(parseNumber("0.92")).toBe(0.92);
    expect(parseNumber("2.4")).toBe(2.4);
  });

  it("uses the rightmost separator as the decimal when both appear", () => {
    expect(parseNumber("1.234,5")).toBe(1234.5);
    expect(parseNumber("1,234.5")).toBe(1234.5);
  });

  it("refuses anything that is not a number", () => {
    expect(parseNumber("n.b.")).toBeNull();
    expect(parseNumber("")).toBeNull();
    expect(parseNumber("negativ")).toBeNull();
  });
});

describe("parseReferenceRange", () => {
  it("reads an interval with a hyphen, an en dash or 'bis'", () => {
    expect(parseReferenceRange("0,70 - 1,20")).toEqual({ low: 0.7, high: 1.2 });
    expect(parseReferenceRange("4,8 – 5,9")).toEqual({ low: 4.8, high: 5.9 });
    expect(parseReferenceRange("197 bis 771")).toEqual({ low: 197, high: 771 });
  });

  it("reads an interval separated by an em dash", () => {
    // A style sweep twice replaced the em dash inside this parser's own regex
    // alternation, and both suites stayed green because nothing covered it.
    expect(parseReferenceRange("0,70 — 1,20")).toEqual({ low: 0.7, high: 1.2 });
  });

  it("reads an upper bound", () => {
    expect(parseReferenceRange("< 200")).toEqual({ high: 200 });
    expect(parseReferenceRange("bis 150")).toEqual({ high: 150 });
  });

  it("reads a lower bound", () => {
    expect(parseReferenceRange("> 40")).toEqual({ low: 40 });
  });

  it("returns nothing for free text", () => {
    expect(parseReferenceRange("siehe Vorbefund")).toEqual({});
    expect(parseReferenceRange("")).toEqual({});
  });
});

describe("parseLabReport", () => {
  const { values, suspiciousLines } = parseLabReport(FIXTURE);
  const byLabel = (label: string) => values.find((v) => v.label === label);

  it("reads a plain row", () => {
    expect(byLabel("LDL-Cholesterin")).toMatchObject({
      value: 141,
      unitRaw: "mg/dl",
      referenceHigh: 116,
    });
  });

  it("keeps labels that contain their own digits intact", () => {
    // "Vitamin B12" and "HbA1c" must not be split at the digit.
    expect(byLabel("Vitamin B12")?.value).toBe(412);
    expect(byLabel("HbA1c")).toMatchObject({ value: 5.7, unitRaw: "%" });
  });

  it("keeps a label with parentheses intact", () => {
    expect(byLabel("Lp(a)")?.value).toBe(87.3);
  });

  it("captures a comparator on the value itself", () => {
    expect(byLabel("Ferritin")).toMatchObject({ comparator: "<", value: 10 });
  });

  it("reads a lower-bound-only reference range", () => {
    expect(byLabel("HDL-Cholesterin")).toMatchObject({ referenceLow: 40 });
    expect(byLabel("HDL-Cholesterin")?.referenceHigh).toBeUndefined();
  });

  it("records the source line and its number for every value", () => {
    const ldl = byLabel("LDL-Cholesterin");
    expect(ldl?.line).toContain("LDL-Cholesterin");
    expect(ldl?.lineNumber).toBeGreaterThan(0);
  });

  it("does not invent values from headers or the address block", () => {
    expect(byLabel("Patient")).toBeUndefined();
    expect(byLabel("Eingang")).toBeUndefined();
    expect(values.every((v) => v.value > 0)).toBe(true);
  });

  it("reports a measurement-looking line it could not parse instead of dropping it", () => {
    // "Troponin T hs  n.b.  ng/l  < 14" carries a unit and a number but no
    // result - "nicht bestimmt". It cannot be coded, and it must not vanish.
    const troponin = suspiciousLines.find((s) => s.line.includes("Troponin"));
    expect(troponin).toBeDefined();
    expect(troponin?.lineNumber).toBeGreaterThan(0);
  });

  it("does not emit a value for a row whose result is 'n.b.'", () => {
    expect(values.some((v) => v.label.startsWith("Troponin"))).toBe(false);
  });
});

describe("a lone leading zero", () => {
  it("makes the dot decimal, whatever follows it", () => {
    // No German grouping produces `0.300`, and a real sheet prints Lp(a) that
    // way. Reading it as 300 rather than 0.3 is a thousandfold error.
    expect(parseNumber("0.300")).toBe(0.3);
    expect(parseNumber("0.100")).toBe(0.1);
    expect(parseNumber("1.240")).toBe(1240);
    expect(parseNumber("10.300")).toBe(10300);
  });
});

describe("printed reference range (#186 criterion 4)", () => {
  it("keeps the range exactly as printed beside the numbers read from it", () => {
    const [v] = parseLabReport("HbA1c  5,4  %  4,0 - 6,0").values;
    expect(v).toMatchObject({
      referenceLow: 4,
      referenceHigh: 6,
      referenceText: "4,0 - 6,0",
    });
  });

  it("keeps a range no number can be read from, as text alone", () => {
    const [v] = parseLabReport("CRP  0,31  mg/dl  Erw. unter 0,5").values;
    expect(v.referenceLow).toBeUndefined();
    expect(v.referenceHigh).toBeUndefined();
    expect(v.referenceText).toBe("Erw. unter 0,5");
  });

  it("keeps a unit printed in the range column", () => {
    expect(printedReference("< 116 mg/dl")).toBe("< 116 mg/dl");
    expect(printedReference("Erw. < 5,0 mg/l")).toBe("Erw. < 5,0 mg/l");
  });

  it("trims a recogniser's column separator and nothing else", () => {
    expect(printedReference(" : 33-36 ")).toBe("33-36");
  });

  it("does not keep a second analyte merged onto the line as a range", () => {
    expect(printedReference("Natrium  141  mmol/l  136 - 145")).toBeUndefined();
  });

  it("has no text when nothing follows the unit", () => {
    const [v] = parseLabReport("Glucose  92  mg/dl").values;
    expect(v.referenceText).toBeUndefined();
  });
});
