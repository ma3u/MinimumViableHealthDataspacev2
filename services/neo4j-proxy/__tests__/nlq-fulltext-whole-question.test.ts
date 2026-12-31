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
 * Full-text search answers the whole question or none of it (#1581). It used
 * to look for any word it knew: "How many women with cough are older than
 * 60?" got the number of all patients with cough, and "Patients without
 * cough" the patients who have one.
 */
import type { Driver } from "neo4j-driver";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setDriver } from "../src/db.js";
import { fulltextSearch, wholeQuestionSearch } from "../src/nlq/engine.js";

const run = vi.fn();

beforeEach(() => {
  run.mockReset();
  run.mockResolvedValue({ records: [] });
  setDriver({
    session: () => ({ run, close: vi.fn() }),
  } as unknown as Driver);
});

/** The index answers with one record of this label. */
const finds = (label: string) =>
  run.mockResolvedValue({
    records: [{ get: (key: string) => (key === "label" ? label : "x") }],
  });

describe("wholeQuestionSearch", () => {
  it.each([
    ["cough", "+(cough* cough~1)"],
    ["Show me the cough cases", "+(cough* cough~1)"],
    ["How many patients have a cough?", "+(cough* cough~1)"],
    // Every word that means something is required, whatever it is.
    [
      "How many women with cough are older than 60?",
      "+(women* women~1) +(cough* cough~1) +(older* older~1) +than* +60",
    ],
    ["cough since 2024", "+(cough* cough~1) +(since* since~1) +2024"],
    ["Average cough", "+(average* average~1) +(cough* cough~1)"],
    // Short words and numbers are the word itself: "men*" is "meningitis".
    ["Men with meningitis", "+men +(meningitis* meningitis~1)"],
    ["Type 1 diabetes", "+type* +1 +(diabetes* diabetes~1)"],
    // Names that contain a word which is filler elsewhere.
    ["Total cholesterol", "+(total* total~1) +(cholesterol* cholesterol~1)"],
    ["Platelet count", "+(platelet* platelet~1) +(count* count~1)"],
    ["Patients with hepatitis A?", "+(hepatitis* hepatitis~1) +a"],
    ["Heart disease", "+(heart* heart~1) +(disease* disease~1)"],
    // Split as the index splits, and nothing of Lucene's syntax is left.
    ["beta-blocker", "+beta* +(blocker* blocker~1)"],
    ["Alzheimer's", "+(alzheimer* alzheimer~1)"],
    ['cough" OR *:* AND (x~9)', "+(cough* cough~1) +x +9"],
    ["Hüftfraktur", "+(hüftfraktur* hüftfraktur~1)"],
  ])("%s", (question, term) => {
    expect(wholeQuestionSearch(question)?.term).toBe(term);
  });

  it.each([
    "Patients without cough",
    "Which patients do not have stress?",
    "Patients who don't have stress",
    "Patients who don’t have stress",
    "Patients with no cough",
    "Everyone except patients with cough",
  ])("does not search for what is ruled out: %s", (question) => {
    expect(wholeQuestionSearch(question)).toBeNull();
  });

  it.each(["", "How many are there?", "Show me all medications", "?!"])(
    "has nothing to search for in: %s",
    (question) => {
      expect(wholeQuestionSearch(question)).toBeNull();
    },
  );

  it("takes the kind of record from the question", () => {
    const kind = (question: string) => wholeQuestionSearch(question)?.kind;
    expect(kind("Patients taking digoxin")).toBe("MedicationRequest");
    expect(kind("Diagnoses of cough")).toBe("Condition");
    expect(kind("Datasets on cough")).toBe("HealthDataset");
    expect(kind("cough")).toBeUndefined();
    // Two kinds are two questions.
    expect(kind("Medications and diagnoses for cough")).toBeUndefined();
    expect(
      wholeQuestionSearch("Medications and diagnoses for cough"),
    ).toBeNull();
  });
});

describe("fulltextSearch", () => {
  it("asks only the index and label of the kind", async () => {
    await fulltextSearch("Patients taking digoxin");
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0]).toContain("clinical_search");
    expect(run.mock.calls[0][0]).toMatch(/node:\(*MedicationRequest\)/);

    run.mockClear();
    await fulltextSearch("Datasets on cough");
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0]).toContain("catalog_search");

    run.mockClear();
    await fulltextSearch("cough");
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("does not answer 'how many' with a list of records", async () => {
    finds("Procedure");
    expect(await fulltextSearch("How many had an appendectomy?")).toBeNull();
    expect(await fulltextSearch("appendectomy")).not.toBeNull();
    finds("Condition");
    expect(await fulltextSearch("How many have a cough?")).not.toBeNull();
  });
});
