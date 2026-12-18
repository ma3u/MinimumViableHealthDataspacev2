/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// Parity check, does the generated Swift table agree with the TypeScript one?
//
// `npm run generate:swift -- --check` proves the generated FILE is current.
// This proves the generated CODE behaves the same: same codings, same folding,
// same refusals. A table that is byte-identical to its source and still resolves
// Lp(a) differently would pass the first check and fail a patient.
//
//   cd clients/ios && swift run AnalyteParity
import Foundation
import Shared

struct Case {
  let label: String
  let unit: String
  let loinc: String?
  let why: String
}

let cases: [Case] = [
  // The unit selects the code, never the label.
  Case(label: "Lp(a)", unit: "mg/dl", loinc: "10835-7", why: "Lp(a) by mass"),
  Case(label: "Lp(a)", unit: "nmol/l", loinc: "43583-4", why: "by moles, a different measurement"),
  Case(label: "HbA1c", unit: "%", loinc: "4548-4", why: "HbA1c as a percentage"),
  Case(label: "HbA1c", unit: "mmol/mol", loinc: "59261-8", why: "HbA1c on the IFCC scale"),

  // Label folding: synonyms, case, spacing, German diacritics.
  Case(label: "LDL-Cholesterin", unit: "mg/dl", loinc: "2089-1", why: "canonical spelling"),
  Case(label: "ldl cholesterin", unit: "mg/dl", loinc: "2089-1", why: "case and punctuation fold"),
  Case(label: "LDL", unit: "mg/dl", loinc: "2089-1", why: "abbreviation is a known synonym"),
  Case(label: "Harnsäure", unit: "mg/dl", loinc: "3084-1", why: "umlaut folds to ae"),
  Case(label: "Kreatinin (Jaffé)", unit: "mg/dl", loinc: "2160-0", why: "a non-ASCII letter is dropped on both sides"),

  // Unit folding.
  Case(label: "Ferritin", unit: "µg/l", loinc: "2276-4", why: "micro sign normalises to u"),
  Case(label: "Ferritin", unit: "ng/ml", loinc: "2276-4", why: "equivalent printed unit"),

  // Distinct analytes that share a prefix.
  Case(label: "hs-CRP", unit: "mg/l", loinc: "30522-7", why: "high-sensitivity CRP"),
  Case(label: "CRP", unit: "mg/l", loinc: "1988-5", why: "ordinary CRP is a different code"),

  // The blood count, and the spellings OCR actually produces (#186).
  Case(label: "Hamoglobin", unit: "g/dl", loinc: "718-7", why: "umlaut dropped by OCR still matches"),
  Case(label: "Hämoglobin", unit: "g/l", loinc: "718-7", why: "lowercase g/l is a mass"),
  Case(label: "Leukozyten", unit: "G/l", loinc: "6690-2", why: "uppercase G/l is a giga count"),
  Case(label: "Leukozyten", unit: "g/l", loinc: "6690-2", why: "a cell count has no mass: g/l is the count"),
  Case(label: "Thrombozyten", unit: "g/l", loinc: "777-3", why: "the same for platelets"),
  Case(label: "Lymphozyten", unit: "g/l", loinc: "731-0", why: "and for a line of the differential"),
  Case(label: "MCHC", unit: "g/l", loinc: "786-4", why: "MCHC is a mass: g/l stays a gram per litre"),
  Case(label: "Gesamteiweiß", unit: "g/l", loinc: "2885-2", why: "a protein in g/l is untouched by the alias"),
  Case(label: "WBC", unit: "X109/L", loinc: "6690-2", why: "a flattened superscript, x10^9/L"),
  Case(label: "RBC", unit: "x10^12/L", loinc: "789-8", why: "a power of ten with a leading x"),

  // Names and analytes added on 2026-12-09, from the scan measurements.
  Case(label: "fT3", unit: "pg/ml", loinc: "3051-0", why: "free T3 by mass"),
  Case(label: "fT3", unit: "pmol/l", loinc: "14928-6", why: "free T3 by moles, a different code"),
  Case(label: "fT4", unit: "ng/dl", loinc: "3024-7", why: "free T4 by mass"),
  Case(label: "fT4", unit: "pmol/l", loinc: "14920-3", why: "free T4 by moles"),
  Case(label: "Chlorid", unit: "mmol/l", loinc: "2075-0", why: "chloride"),
  Case(label: "Phosphor", unit: "mmol/l", loinc: "14879-1", why: "phosphate, as Austrian sheets name it"),
  Case(label: "Phosphat", unit: "mg/dl", loinc: "2777-1", why: "phosphate by mass"),
  Case(label: "Cholinesterase", unit: "kU/l", loinc: "2098-2", why: "kilounits per litre"),
  Case(label: "BUN", unit: "mg/dl", loinc: "3094-0", why: "urea nitrogen is not urea"),
  Case(label: "Harnstoff", unit: "mmol/l", loinc: "22664-7", why: "urea itself keeps its code"),
  Case(label: "Thrombinzeit", unit: "sec", loinc: "3243-3", why: "thrombin time"),
  Case(label: "Thyroidea Stimulierendes Hormo", unit: "µIU/ml", loinc: "3016-3", why: "TSH, cut at thirty characters"),
  Case(label: "Creatinine", unit: "µmol/L", loinc: "14682-9", why: "an English name, by moles"),
  Case(label: "Cholesterol", unit: "mmol/L", loinc: "14647-2", why: "an English name, by moles"),
  Case(label: "Mean Cell Volume (MCV)", unit: "fL", loinc: "787-2", why: "the name with its abbreviation"),
  Case(label: "eGFR (CKD-EPI)", unit: "ml/min/1,73mг", loinc: "62238-1", why: "the superscript two read as another glyph"),
  Case(label: "Normotest", unit: "%", loinc: nil, why: "no code verified for it, refused"),
  Case(label: "Erythrozyten", unit: "T/l", loinc: "789-8", why: "tera per litre"),
  Case(label: "Erythrozyten", unit: "/pl", loinc: "789-8", why: "per picolitre, the same count"),
  Case(label: "MCV", unit: "fl", loinc: "787-2", why: "femtolitre"),
  Case(label: "Neutrophile absolut", unit: "/nl", loinc: "751-8", why: "absolute count"),
  Case(label: "Neutrophile", unit: "%", loinc: "770-8", why: "share of leukocytes, a different code"),
  Case(label: "unreife Granulozyten absolut", unit: "/nl", loinc: "53115-2", why: "immature granulocytes"),
  Case(label: "RDW-SD", unit: "fl", loinc: nil, why: "both LOINC codes deprecated, refused"),

  // Two real Berlin sheets, 2026-09-19.
  Case(label: "Quick (TPZ)", unit: "%", loinc: "5894-1", why: "prothrombin time as a percentage"),
  Case(label: "Fibrinogen", unit: "g/l", loinc: "3255-7", why: "fibrinogen by mass"),
  Case(label: "Harnstoff", unit: "mg/dl", loinc: "3091-6", why: "urea by mass"),
  Case(label: "Transferrin-Sättigung", unit: "%", loinc: "2502-3", why: "iron saturation"),
  Case(label: "Kortisol", unit: "nmol/l", loinc: "14675-3", why: "cortisol by moles"),
  Case(label: "Lp(a)", unit: "g/l", loinc: "10835-7", why: "Lp(a) by mass in g/L, as printed"),

  // Glyphs a recogniser confuses, and the ones it must refuse to repair.
  Case(label: "GPT", unit: "U/I", loinc: "1742-6", why: "capital i read for a lower-case L"),
  Case(label: "GOT", unit: "UII", loinc: "1920-8", why: "the slash read as a letter too"),
  Case(label: "TSH", unit: "ulU/ml", loinc: "3016-3", why: "micro international units, mangled"),
  Case(label: "Hämatokrit", unit: "III", loinc: nil, why: "all-confusable token is refused, not read as l/l"),
  Case(label: "MCH", unit: "pg", loinc: "785-6", why: "a real unit is never rewritten"),

  // Homoglyphs: the same glyph from another alphabet.
  Case(label: "МСH", unit: "pg", loinc: "785-6", why: "Cyrillic M and C fold to Latin"),

  // An organism: NCBI Taxonomy names it, LOINC does not, and the table says so.
  Case(label: "Akkermansia muciniphila", unit: "%", loinc: nil, why: "an organism has no LOINC code; its NCBI Taxonomy id travels instead"),

  // Refusals, a wrong code is worse than no code.
  Case(label: "Omega-3-Index", unit: "%", loinc: nil, why: "not in the dictionary"),
  Case(label: "HbA1c", unit: "mg/dl", loinc: nil, why: "unit does not belong to this analyte"),
  Case(label: "Ferritin", unit: "Titer", loinc: nil, why: "unit has no UCUM mapping"),
]

let failures = cases.reduce(into: 0) { total, c in
  let got = Analytes.lookup(label: c.label, unit: c.unit)?.loinc
  if got == c.loinc {
    print("ok    \(c.label) [\(c.unit)] → \(got ?? "nil")")
  } else {
    print("FAIL  \(c.label) [\(c.unit)] → \(got ?? "nil"), expected \(c.loinc ?? "nil"): \(c.why)")
    total += 1
  }
}

print("")
if failures == 0 {
  print("parity ok: \(Analytes.codings.count) codings, \(Analytes.unitMap.count) units")
} else {
  print("\(failures) parity failure(s)")
  exit(1)
}
