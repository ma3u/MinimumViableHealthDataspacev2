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
import {
  ANALYTE_LABELS,
  UNIT_SPELLINGS,
  buildIndexes,
  repairUnit,
  looseLabelKey,
  lookupAnalyte,
  normaliseLabel,
  normaliseUnit,
  dropStrayLeading,
} from "../src/analytes.js";

describe("normaliseLabel", () => {
  it("folds case, spacing, punctuation and German diacritics", () => {
    expect(normaliseLabel("LDL-Cholesterin")).toBe(
      normaliseLabel("ldl cholesterin"),
    );
    expect(normaliseLabel("Harnsäure")).toBe("harnsaeure");
    expect(normaliseLabel("Lp(a)")).toBe("lpa");
    // Any letter outside a-z is dropped, and the Swift fold must do the same.
    expect(normaliseLabel("Kreatinin (Jaffé)")).toBe("kreatininjaff");
  });
});

describe("normaliseUnit", () => {
  it("maps printed units onto UCUM", () => {
    expect(normaliseUnit("mg/dl")).toBe("mg/dL");
    expect(normaliseUnit("µg/l")).toBe("ug/L");
    expect(normaliseUnit("mU/l")).toBe("m[IU]/L");
    expect(normaliseUnit("ml/min/1,73m2")).toBe("mL/min/{1.73_m2}");
  });

  it("returns null rather than passing an unmapped unit into FHIR", () => {
    expect(normaliseUnit("Titer")).toBeNull();
    expect(normaliseUnit("")).toBeNull();
  });
});

describe("lookupAnalyte", () => {
  it("codes a known analyte in a known unit", () => {
    const hit = lookupAnalyte("LDL-Cholesterin", "mg/dl");
    expect(hit).toMatchObject({ status: "ok", analyteKey: "cholesterol-ldl" });
    if (hit.status === "ok") {
      expect(hit.coding.loincNumber).toBe("2089-1");
      expect(hit.coding.ucum).toBe("mg/dL");
    }
  });

  it("picks the code by unit, not by label alone", () => {
    // Lp(a) as mass and as moles are different measurements with different
    // LOINC codes; coding on the label would put the wrong one on a real value.
    const mass = lookupAnalyte("Lp(a)", "mg/dl");
    const molar = lookupAnalyte("Lp(a)", "nmol/l");
    expect(mass.status).toBe("ok");
    expect(molar.status).toBe("ok");
    if (mass.status === "ok" && molar.status === "ok") {
      expect(mass.coding.loincNumber).toBe("10835-7");
      expect(molar.coding.loincNumber).toBe("43583-4");
      expect(mass.coding.loincNumber).not.toBe(molar.coding.loincNumber);
    }
  });

  it("does the same for HbA1c percent vs IFCC", () => {
    const pct = lookupAnalyte("HbA1c", "%");
    const ifcc = lookupAnalyte("HbA1c", "mmol/mol");
    expect(pct.status === "ok" && pct.coding.loincNumber).toBe("4548-4");
    expect(ifcc.status === "ok" && ifcc.coding.loincNumber).toBe("59261-8");
  });

  it("distinguishes hs-CRP from ordinary CRP", () => {
    const hs = lookupAnalyte("hs-CRP", "mg/l");
    const plain = lookupAnalyte("CRP", "mg/l");
    expect(hs.status === "ok" && hs.coding.loincNumber).toBe("30522-7");
    expect(plain.status === "ok" && plain.coding.loincNumber).toBe("1988-5");
  });

  it("reports an unknown analyte rather than guessing", () => {
    expect(lookupAnalyte("Zonulin", "ng/ml")).toEqual({
      status: "unknown-analyte",
    });
  });

  it("reports a unit the analyte is not defined for", () => {
    const hit = lookupAnalyte("HbA1c", "mg/dl");
    expect(hit).toMatchObject({ status: "unit-mismatch", analyteKey: "hba1c" });
    if (hit.status === "unit-mismatch") {
      expect(hit.expectedUnits).toContain("%");
    }
  });

  it("reports an unmappable unit", () => {
    expect(lookupAnalyte("Ferritin", "Titer")).toEqual({
      status: "unknown-unit",
    });
  });
});

describe("the blood count (#186, first real scan)", () => {
  it("codes the differential by the printed unit: count versus share", () => {
    const count = lookupAnalyte("Neutrophile absolut", "/nl");
    const share = lookupAnalyte("Neutrophile", "%");
    expect(count.status === "ok" && count.coding.loincNumber).toBe("751-8");
    expect(count.status === "ok" && count.coding.ucum).toBe("10*9/L");
    expect(share.status === "ok" && share.coding.loincNumber).toBe("770-8");
  });

  it("knows the label suffixes German sheets print", () => {
    for (const label of [
      "Lymphozyten abs.",
      "Lymphozyten absolut",
      "Lymphozyten",
      "LYMPH",
    ]) {
      const hit = lookupAnalyte(label, "/nl");
      expect(hit.status === "ok" && hit.coding.loincNumber, label).toBe(
        "731-0",
      );
    }
    const ig = lookupAnalyte("unreife Granulozyten absolut", "/nl");
    expect(ig.status === "ok" && ig.coding.loincNumber).toBe("53115-2");
  });

  it("codes the red-cell indices in their own units", () => {
    expect(
      lookupAnalyte("MCV", "fl").status === "ok" &&
        (lookupAnalyte("MCV", "fl") as { coding: { loincNumber: string } })
          .coding.loincNumber,
    ).toBe("787-2");
    const mch = lookupAnalyte("MCH", "pg");
    const mchc = lookupAnalyte("MCHC", "g/dl");
    const rdw = lookupAnalyte("RDW-CV", "%");
    const hct = lookupAnalyte("Hämatokrit", "%");
    expect(mch.status === "ok" && mch.coding.loincNumber).toBe("785-6");
    expect(mchc.status === "ok" && mchc.coding.loincNumber).toBe("786-4");
    expect(rdw.status === "ok" && rdw.coding.loincNumber).toBe("788-0");
    expect(hct.status === "ok" && hct.coding.loincNumber).toBe("4544-3");
  });

  it("leaves RDW-SD uncoded because its LOINC codes are deprecated", () => {
    expect(lookupAnalyte("RDW-SD", "fl")).toEqual({
      status: "unknown-analyte",
    });
  });

  it("reads reticulocytes in per mille as well as percent", () => {
    const perMille = lookupAnalyte("Retikulozyten", "‰");
    expect(perMille.status === "ok" && perMille.coding.ucum).toBe("[ppth]");
    expect(perMille.status === "ok" && perMille.coding.loincNumber).toBe(
      "17849-1",
    );
  });
});

describe("units that only case can tell apart", () => {
  it("reads G/l as a giga count and g/l as a gram mass", () => {
    expect(normaliseUnit("G/l")).toBe("10*9/L");
    expect(normaliseUnit("T/l")).toBe("10*12/L");
    expect(normaliseUnit("g/l")).toBe("g/L");
    const leukocytes = lookupAnalyte("Leukozyten", "G/l");
    const haemoglobin = lookupAnalyte("Hämoglobin", "g/l");
    expect(leukocytes.status === "ok" && leukocytes.coding.loincNumber).toBe(
      "6690-2",
    );
    expect(haemoglobin.status === "ok" && haemoglobin.coding.loincNumber).toBe(
      "718-7",
    );
  });

  it("maps the count units a German haematology sheet prints", () => {
    expect(normaliseUnit("/pl")).toBe("10*12/L");
    expect(normaliseUnit("Mio/µl")).toBe("10*6/uL");
    expect(normaliseUnit("Tsd/µl")).toBe("10*3/uL");
    expect(normaliseUnit("fl")).toBe("fL");
    expect(normaliseUnit("pg")).toBe("pg");
  });
});

describe("OCR that drops the umlaut", () => {
  it("collapses ae, oe and ue on both sides", () => {
    expect(looseLabelKey("Hämoglobin")).toBe(looseLabelKey("Hamoglobin"));
    expect(looseLabelKey("Harnsäure")).toBe(looseLabelKey("Harnsaure"));
    // The strict key stays what it was; only the fallback is new.
    expect(normaliseLabel("Hämoglobin")).toBe("haemoglobin");
  });

  it("codes Hamoglobin, the spelling the first real scan produced", () => {
    const hit = lookupAnalyte("Hamoglobin", "g/dl");
    expect(hit).toMatchObject({ status: "ok", analyteKey: "haemoglobin" });
    if (hit.status === "ok") expect(hit.coding.loincNumber).toBe("718-7");
  });

  it("codes Hamnstoff, an r read as m with the n kept", () => {
    const hit = lookupAnalyte("Hamnstoff", "mg/dl");
    expect(hit.status === "ok" && hit.coding.loincNumber).toBe("3091-6");
  });

  it("still refuses an analyte it has never heard of", () => {
    expect(lookupAnalyte("Hamatologie", "g/dl")).toEqual({
      status: "unknown-analyte",
    });
  });

  it("refuses to build a dictionary where two analytes share a loose key", () => {
    const coding = { loincNumber: "0-0", display: "x", ucum: "%" };
    expect(() =>
      buildIndexes([
        { key: "a", labels: ["Härte"], byUnit: { "%": coding } },
        { key: "b", labels: ["Harte"], byUnit: { "%": coding } },
      ]),
    ).toThrow(/same loose key/);
  });
});

describe("the rows two real Berlin sheets refused (#186)", () => {
  it("codes the coagulation and chemistry batch", () => {
    const cases: [string, string, string][] = [
      ["Quick (TPZ)", "%", "5894-1"],
      ["Fibrinogen", "g/l", "3255-7"],
      ["Harnstoff", "mg/dl", "3091-6"],
      ["Glucose im Fluorid", "mg/dl", "2345-7"],
      ["Kreatinin (Jaffé)", "mg/dl", "2160-0"],
      ["Reti% gemessen", "%", "17849-1"],
      ["Erythroblasten absolut", "/nl", "771-6"],
      ["Transferrin", "g/l", "3034-6"],
      ["Transferrin-Sättigung", "%", "2502-3"],
      ["Kortisol", "nmol/l", "14675-3"],
      ["Lp(a)", "g/l", "10835-7"],
      ["aPTT", "sec", "3173-2"],
    ];
    for (const [label, unit, loinc] of cases) {
      const hit = lookupAnalyte(label, unit);
      expect(
        hit.status === "ok" && hit.coding.loincNumber,
        `${label} [${unit}]`,
      ).toBe(loinc);
    }
  });
});

describe("a unit the recogniser mangled", () => {
  it("repairs the confusions a real sheet produced", () => {
    expect(repairUnit("U/I")).toBe("U/L");
    expect(repairUnit("UII")).toBe("U/L");
    expect(repairUnit("ulU/ml")).toBe("u[IU]/mL");
    expect(repairUnit("f1")).toBe("fL");
  });

  it("repairs a cell count's unit to giga and tera, never to grams", () => {
    // A practice sheet's blood count, 2026-12-08: `G/l` and `T/l` came back
    // as `G/I` and `T/I`. Lowercased, `G/I` repairs to `g/l`, a gram per
    // litre, and a leukocyte count is then refused for its unit.
    expect(normaliseUnit("G/I")).toBe("10*9/L");
    expect(normaliseUnit("T/I")).toBe("10*12/L");
    expect(normaliseUnit("g/I")).toBe("g/L");
  });

  it("never rewrites a unit that is already a unit", () => {
    // The guard that makes this safe: a real spelling is resolved before any
    // repair is attempted, so mg/dL can never become something else.
    expect(normaliseUnit("mg/dl")).toBe("mg/dL");
    expect(normaliseUnit("/nl")).toBe("10*9/L");
    expect(normaliseUnit("G/l")).toBe("10*9/L");
  });

  it("refuses a token made only of confusable characters", () => {
    // `III` could be repaired into `l/l`, which is a haematocrit. A token with
    // nothing recognisable in it is not evidence of anything.
    expect(repairUnit("III")).toBeNull();
    expect(repairUnit("ll")).toBeNull();
    expect(repairUnit("|||")).toBeNull();
  });

  it("refuses an ambiguous repair rather than picking one", () => {
    expect(repairUnit("Titer")).toBeNull();
    expect(repairUnit("")).toBeNull();
    expect(repairUnit("negativ")).toBeNull();
  });
});

describe("a quantity LOINC does not code", () => {
  // A bioimpedance scale prints visceral fat as a mass in kilograms. LOINC
  // codes it as an area (73707-2) and has no term for the mass, and the two
  // are not convertible. The unit therefore decides whether there is a code
  // at all, which is the same rule as everywhere else in this table.
  it("codes visceral fat in cm² and refuses to code it in kg", () => {
    const area = lookupAnalyte("Viszeralfett", "cm²");
    expect(area.status).toBe("ok");
    if (area.status !== "ok") return;
    expect(area.coding.loincNumber).toBe("73707-2");
    expect(area.coding.uncodedReason).toBeUndefined();

    const mass = lookupAnalyte("Viszeralfett", "kg");
    expect(mass.status).toBe("ok");
    if (mass.status !== "ok") return;
    expect(mass.analyteKey).toBe(area.analyteKey);
    expect(mass.coding.loincNumber).toBeNull();
    expect(mass.coding.uncodedReason).toMatch(/73707-2/);
  });

  it("reads the label a scale prints, which is one word", () => {
    // "Viszeralfett", not "Viszerales Fett", is what the gym scale shows, and
    // the dictionary matched only the two-word form.
    for (const label of ["Viszeralfett", "Viszerales Fett", "Visceral fat"]) {
      expect(lookupAnalyte(label, "kg").status).toBe("ok");
    }
  });

  it("carries only quantities LOINC genuinely has no term for", () => {
    // Uncoded is deliberate, never a shortcut. Two classes qualify, both
    // checked against the NLM clinical tables API before being added:
    // body-composition quantities LOINC codes in another dimension or not at
    // all, and the gut microbiome, where LOINC names tests and an organism
    // needs naming instead.
    const uncoded = new Set<string>();
    for (const label of ANALYTE_LABELS) {
      for (const unit of UNIT_SPELLINGS) {
        const hit = lookupAnalyte(label, unit);
        if (hit.status === "ok" && hit.coding.loincNumber === null) {
          uncoded.add(`${hit.analyteKey}|${hit.coding.ucum}`);
        }
      }
    }
    const outside = [...uncoded].filter(
      (entry) =>
        !entry.startsWith("mb-") &&
        !entry.startsWith("ratio-") &&
        ![
          "ecw-tbw|%",
          "visceral-fat|kg",
          "cholesterol-remnant|mg/dL",
          "cholesterol-remnant|mmol/L",
          // NLM has no term for the night-to-day fall (searched 2026-10-05).
          "nocturnal-dipping|%",
          // Red-cell fatty acids as mass per volume of blood, or as the
          // red-cell omega-3 share: LOINC codes them in serum or plasma, or
          // as an amount of substance (searched 2026-10-11).
          "epa|mg/L",
          "dha|mg/L",
          "omega-3-index|%",
          "fatty-acids-total-rbc|mg/L",
          // Pyridoxal phosphate by mass in whole blood: LOINC has it by
          // amount in blood and by mass only in serum (searched 2026-10-11).
          "vitamin-b6-blood|ng/mL",
          // A Holter summary: counts LOINC has only as rates, and times above
          // or below a rate limit it has no term for (searched 2026-10-11).
          "supraventricular-ectopics|{beats}",
          "ecg-pauses|{beats}",
          "time-heart-rate-high|min",
          "time-heart-rate-low|min",
          "ecg-artifacts|%",
          // Exercise testing: lactate thresholds, working capacity, the
          // ventilatory slope and reserves have no term; nor has a DXA
          // scan's lean tissue, bone, regional fat or whole-body density
          // (searched 2026-10-11).
          "exercise-met-max|{MET}",
          "pwc-130|W",
          "pwc-150|W",
          "pwc-170|W",
          "ventilatory-threshold-1-absolute|mL/min",
          "ve-vco2-slope|{ratio}",
          "breathing-reserve|%",
          "minute-ventilation-peak|L/min",
          "rer-peak|{ratio}",
          "heart-rate-reserve|/min",
          "heart-rate-recovery-1min|/min",
          "vo2-work-rate-slope|mL/min/W",
          "lactate-threshold-power|W",
          "lactate-threshold-lactate|mmol/L",
          "lactate-threshold-heart-rate|/min",
          "anaerobic-threshold-power|W",
          "anaerobic-threshold-power-per-kg|W/kg",
          "anaerobic-threshold-lactate|mmol/L",
          "anaerobic-threshold-heart-rate|/min",
          "power-at-lactate-2|W",
          "heart-rate-at-lactate-2|/min",
          "power-at-lactate-4|W",
          "heart-rate-at-lactate-4|/min",
          "vlamax|mmol/L/s",
          "critical-power|W",
          "vo2-max-estimated|L/min",
          "vo2-max-estimated-per-kg|mL/min/kg",
          "lean-soft-tissue|kg",
          "bone-mineral-content|kg",
          "android-fat|%",
          "gynoid-fat|%",
          "android-gynoid-ratio|{ratio}",
          "bmd-total-body|g/cm2",
          "bmd-total-body-t-score|{SD}",
          "bmd-total-body-z-score|{SD}",
          "rsmi|kg/m2",
        ].includes(entry),
    );
    expect(outside).toEqual([]);
    // And the microbiome is the bulk of it, which is the honest shape: a
    // whole panel LOINC does not reach.
    expect(
      [...uncoded].filter((e) => e.startsWith("mb-")).length,
    ).toBeGreaterThan(50);
  });

  it("never leaves a null code without a reason", () => {
    for (const label of ANALYTE_LABELS) {
      for (const unit of UNIT_SPELLINGS) {
        const hit = lookupAnalyte(label, unit);
        if (hit.status !== "ok") continue;
        expect(
          hit.coding.loincNumber === null
            ? typeof hit.coding.uncodedReason === "string" &&
                hit.coding.uncodedReason.length > 20
            : hit.coding.uncodedReason === undefined,
        ).toBe(true);
      }
    }
  });
});

describe("the microbiome names its organisms", () => {
  const FUNCTIONAL = new Set([
    "mb-acetat-und-propionatproduktion",
    "mb-butyratproduktion",
    "mb-laktatproduktion",
    "mb-mucindegradation",
    "mb-lps-tragende-bakterien",
  ]);

  it("gives every organism an NCBI Taxonomy id, and nothing else one", () => {
    const seen = new Map<string, string>();
    for (const label of ANALYTE_LABELS) {
      for (const unit of UNIT_SPELLINGS) {
        const hit = lookupAnalyte(label, unit);
        if (hit.status !== "ok") continue;
        const organism =
          hit.analyteKey.startsWith("mb-") && !FUNCTIONAL.has(hit.analyteKey);
        expect(hit.coding.taxon !== undefined, hit.analyteKey).toBe(organism);
        if (!hit.coding.taxon) continue;
        // A share of the bacteria found is always uncoded: LOINC names tests.
        expect(hit.coding.loincNumber).toBeNull();
        expect(hit.coding.taxon.ncbiTaxId).toMatch(/^\d+$/);
        expect(hit.coding.taxon.scientificName.length).toBeGreaterThan(3);
        expect(["phylum", "class", "genus", "species"]).toContain(
          hit.coding.taxon.rank,
        );
        seen.set(hit.analyteKey, hit.coding.taxon.ncbiTaxId);
      }
    }
    expect(seen.size).toBe(57);
    // One id per organism: two rows of a sheet never resolve to one taxon.
    expect(new Set(seen.values()).size).toBe(seen.size);
  });

  it("keeps the printed name and records NCBI's current one where they differ", () => {
    const taxon = (label: string) => {
      const hit = lookupAnalyte(label, "%");
      if (hit.status !== "ok") throw new Error(`${label}: ${hit.status}`);
      return hit.coding.taxon;
    };
    // NCBI renamed the phylum; the id did not move, and the sheet's word is
    // still the label a person searches for.
    expect(taxon("Firmicutes")).toEqual({
      ncbiTaxId: "1239",
      scientificName: "Bacillota",
      rank: "phylum",
    });
    expect(taxon("Prevotella copri")).toEqual({
      ncbiTaxId: "165179",
      scientificName: "Segatella copri",
      rank: "species",
    });
    expect(taxon("Clostridium difficile")).toEqual({
      ncbiTaxId: "1496",
      scientificName: "Clostridioides difficile",
      rank: "species",
    });
    expect(taxon("Akkermansia muciniphila")).toEqual({
      ncbiTaxId: "239935",
      scientificName: "Akkermansia muciniphila",
      rank: "species",
    });
    // `spp.` on the sheet is the genus.
    expect(taxon("Lactobacillus spp.")).toEqual({
      ncbiTaxId: "1578",
      scientificName: "Lactobacillus",
      rank: "genus",
    });
    // The sheet's misspelling still finds the organism.
    expect(taxon("Hafnia alveii")?.scientificName).toBe("Hafnia alvei");
  });
});

describe("what nineteen real scans taught (2026-10-04)", () => {
  const code = (label: string, unit: string) => {
    const r = lookupAnalyte(label, unit);
    return r.status === "ok" ? r.coding.loincNumber : r.status;
  };

  it("codes B12 in pmol/L as moles in serum, not mass in whole blood", () => {
    expect(code("Vitamin B12", "pmol/l")).toBe("14685-2");
    expect(code("Vitamin B12", "pg/ml")).toBe("2132-9");
  });

  it("codes 25-OH vitamin D as D2 plus D3, and D3 only when the label says so", () => {
    expect(code("25-OH Vitamin D", "ng/ml")).toBe("62292-8");
    expect(code("Vitamin D", "nmol/l")).toBe("68438-1");
    expect(code("25-OH-Vitamin-D3", "ng/ml")).toBe("1989-3");
    expect(code("Vitamin D3", "nmol/l")).toBe("14635-7");
  });

  it("codes a microscopic differential by manual count, an analyser's by automated", () => {
    expect(code("Lymphozyten (mikr.Diff)", "%")).toBe("737-7");
    expect(code("Lymphozyten (mikr.Diff.abs.)", "/µl")).toBe("732-8");
    expect(code("Lymphozyten", "%")).toBe("736-9");
    expect(code("Segmentkernige Granulozyten (mikr.)", "%")).toBe("769-0");
    expect(code("Neutrophile Granu. (mikr.Diff.abs.)", "/µl")).toBe("753-4");
    expect(code("Monozyten (mikr.Diff)", "%")).toBe("744-3");
    expect(code("Eosinophile (mikr.Diff)", "%")).toBe("714-6");
    expect(code("Basophile (mikr.Diff.abs.)", "/µl")).toBe("705-4");
  });

  it("codes urine albumin and urine creatinine apart from their serum namesakes", () => {
    expect(code("Albumin im Urin", "mg/l")).toBe("1754-1");
    expect(code("Albumin", "g/l")).toBe("1751-7");
    expect(code("Kreatinin im Urin", "mmol/l")).toBe("14683-7");
    expect(code("Kreatinin im Urin", "mg/dl")).toBe("2161-8");
    expect(code("Kreatinin", "mg/dl")).toBe("2160-0");
  });

  it("codes creatine kinase, and refuses it in a unit that belongs to another row", () => {
    expect(code("Creatinkinase", "U/l")).toBe("2157-6");
    expect(code("CK", "µkat/l")).toBe("2157-6");
    expect(code("Creatinkinase", "pg/ml")).toBe("unit-mismatch");
  });

  it("reads rn that the recogniser joined into m", () => {
    expect(code("Hamsäure", "mg/dl")).toBe(code("Harnsäure", "mg/dl"));
    expect(code("Hamstoff", "mg/dl")).toBe("3091-6");
  });

  it("reads an eGFR unit however its letters came back", () => {
    for (const unit of [
      "m/min/1.73m",
      "mimin/1.73m",
      "ml/min/1,73m²",
      "ml/min/1.73m2",
      // The superscript read as a Cyrillic letter, on a scanned sheet.
      "ml/min/1,73mг",
    ]) {
      expect(normaliseUnit(unit)).toBe("mL/min/{1.73_m2}");
    }
    expect(normaliseUnit("m/min")).toBeNull();
  });

  it("drops a stray glyph in front of a unit, but never one that might be µ", () => {
    expect(normaliseUnit("Ing/ml")).toBe("ng/mL");
    expect(normaliseUnit("img/dl")).toBe("mg/dL");
    expect(normaliseUnit(":ng/ml")).toBe("ng/mL");
    // `ig/dl` could be `µg/dl` read badly, a millionfold from `g/dl`.
    expect(dropStrayLeading("ig/dl")).toBeNull();
    // A real unit is never touched.
    expect(normaliseUnit("iu/l")).toBe("[IU]/L");
  });
});

describe("the gaps the scan measurements of 2026-12-09 found", () => {
  const loinc = (label: string, unit: string) => {
    const hit = lookupAnalyte(label, unit);
    return hit.status === "ok" ? hit.coding.loincNumber : hit.status;
  };

  it("codes the free thyroid hormones by mass and by moles", () => {
    expect(loinc("fT3", "pg/ml")).toBe("3051-0");
    expect(loinc("fT3", "ng/l")).toBe("3051-0");
    expect(loinc("freies T3", "pmol/l")).toBe("14928-6");
    expect(loinc("fT4", "ng/dl")).toBe("3024-7");
    expect(loinc("FT4", "pmol/l")).toBe("14920-3");
    // A total T3 or T4 is another measurement and is not in the table.
    expect(loinc("T3", "ng/ml")).toBe("unknown-analyte");
    expect(loinc("T4", "µg/dl")).toBe("unknown-analyte");
  });

  it("codes chloride, phosphate, cholinesterase and thrombin time", () => {
    expect(loinc("Chlorid", "mmol/l")).toBe("2075-0");
    expect(loinc("Chloride", "mmol/l")).toBe("2075-0");
    expect(loinc("Phosphor", "mmol/l")).toBe("14879-1");
    expect(loinc("Phosphat", "mg/dl")).toBe("2777-1");
    expect(loinc("Cholinesterase", "U/l")).toBe("2098-2");
    expect(loinc("CHE", "kU/l")).toBe("2098-2");
    expect(loinc("Thrombinzeit", "sec")).toBe("3243-3");
    // The enzyme that shares a word with phosphate keeps its own code.
    expect(loinc("Alk. Phosphatase", "U/l")).toBe("6768-6");
  });

  it("keeps urea nitrogen apart from urea", () => {
    expect(loinc("BUN", "mg/dl")).toBe("3094-0");
    expect(loinc("Harnstoff-N", "mmol/l")).toBe("14937-7");
    expect(loinc("Harnstoff", "mg/dl")).toBe("3091-6");
    expect(loinc("Urea", "mmol/L")).toBe("22664-7");
  });

  it("knows the English names of what it already coded", () => {
    expect(loinc("Sodium", "mmol/L")).toBe("2951-2");
    expect(loinc("Potassium", "mmol/L")).toBe("2823-3");
    expect(loinc("Creatinine", "µmol/L")).toBe("14682-9");
    expect(loinc("Cholesterol", "mmol/L")).toBe("14647-2");
    expect(loinc("HDL Cholesterol", "mmol/L")).toBe(
      loinc("HDL-Cholesterin", "mmol/l"),
    );
    expect(loinc("Triglycerides", "mmol/L")).toBe(
      loinc("Triglyceride", "mmol/l"),
    );
    expect(loinc("Platelet Count", "10^9/L")).toBe("777-3");
    expect(loinc("Mean Cell Volume (MCV)", "fL")).toBe("787-2");
    expect(loinc("Mean Cell Hb Conc (MCHC)", "g/dL")).toBe("786-4");
    expect(loinc("Neutrophil (Neut)", "%")).toBe("770-8");
    expect(loinc("Thyroidea Stimulierendes Hormo", "µIU/ml")).toBe("3016-3");
  });

  it("reads a power of ten with a leading x", () => {
    for (const unit of ["x10^9/L", "X109/L", "xE9/L", "x10E9/L"]) {
      expect(normaliseUnit(unit)).toBe("10*9/L");
    }
    for (const unit of ["x10^12/L", "X1012/L", "xE12/L"]) {
      expect(normaliseUnit(unit)).toBe("10*12/L");
    }
    expect(normaliseUnit("kU/l")).toBe("kU/L");
  });

  it("reads g/l on a cell count as giga per litre, and only there", () => {
    // An Austrian sheet prints its blood count in `g/l`, lower case.
    const leukocytes = lookupAnalyte("Leukozyten", "g/l");
    expect(leukocytes.status).toBe("ok");
    if (leukocytes.status === "ok") {
      expect(leukocytes.coding.loincNumber).toBe("6690-2");
      // The unit stored is the one meant, never a gram per litre.
      expect(leukocytes.ucum).toBe("10*9/L");
      expect(leukocytes.coding.ucum).toBe("10*9/L");
    }
    expect(loinc("Thrombozyten", "g/l")).toBe("777-3");
    expect(loinc("Segmentkernige", "g/l")).toBe("751-8");
    expect(loinc("Lymphozyten", "g/l")).toBe("731-0");
    // The unit itself is untouched: a gram per litre everywhere else.
    expect(normaliseUnit("g/l")).toBe("g/L");
    const haemoglobin = lookupAnalyte("Hämoglobin", "g/l");
    expect(haemoglobin.status === "ok" && haemoglobin.ucum).toBe("g/L");
    const mchc = lookupAnalyte("MCHC", "g/l");
    expect(mchc.status === "ok" && mchc.ucum).toBe("g/L");
    // Red cells are counted in tera, and `g/l` is not that.
    expect(loinc("Erythrozyten", "g/l")).toBe("unit-mismatch");
  });

  it("still refuses a name it has no verified code for", () => {
    expect(loinc("Normotest", "%")).toBe("unknown-analyte");
    expect(loinc("Band neutrophils", "10^9/L")).toBe("unknown-analyte");
  });
});
