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
 * A template answers the whole question or does not match (#1581). It used to
 * match on a few words and drop the rest: "What are the top conditions in
 * women?" was answered for everyone. A question no template answers goes on to
 * full-text search and the LLM.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("neo4j-driver", () => ({
  default: {
    driver: vi.fn(() => ({ session: vi.fn(), close: vi.fn() })),
    auth: { basic: vi.fn() },
    int: vi.fn((n: number) => n),
    isInt: vi.fn(() => false),
  },
}));

const { matchTemplate } = await import("../src/nlq/engine.js");
const route = (q: string) => matchTemplate(q)?.template.name ?? null;
const params = (q: string) => matchTemplate(q)?.params;

describe("a template that would drop a word does not match", () => {
  it.each([
    // the three found with PR 1663
    "What are the top conditions in women?",
    "What are the most prescribed medications for women with diabetes?",
    "Average age of patients with cough",
    // top lists
    "top 5 conditions in 2024",
    "What are the most common conditions since 2020?",
    "top conditions and medications",
    "What conditions does patient 17 have?",
    "What are the least common conditions?",
    "What medications are prescribed for hypertension?",
    "What are the top medications per year?",
    // one condition, and something else
    "How many female patients with cough?",
    "Patients with cough older than 60",
    "Patients with diabetes who take metformin",
    "Patients with diabetes, hypertension",
    "How common is cough in women?",
    "How common is cough among men?",
    "Heart rate of patients with cough",
    "How many patients have cough among women?",
    "Of the women, how many patients have cough?",
    "Most prescribed medications for patients with diabetes and hypertension",
    "Most prescribed medications in 2024 for patients with diabetes",
    "Patients with cough in 2024 by gender",
    // groups
    "Female patients with cough",
    "Male patients over 60",
    "Patients by gender and age",
    "Age distribution of women",
    "Age range of patients with diabetes",
    "Encounters by type for women",
    "Show me encounters by type for patients with cough",
    "OMOP statistics for diabetes",
    "Which SPEs hold patients with cough?",
    // side effects: a part that was not read fell back to all patients
    "Side effects of ciprofloxacin in UTI",
    "Is cough observed in patients treated with digoxin diagnosed with stress in 2024?",
    // the catalogue
    "Find datasets without a credential",
    "How many participants have signed a contract?",
  ])("%s", (q) => {
    expect(route(q)).toBeNull();
  });
});

describe("a template still answers when it reads every word", () => {
  it.each([
    ["How many SPEs can I access?", "spe_access"],
    ["How many SPE you have access?", "spe_access"],
    ["Which secure processing environments do I have access to?", "spe_access"],
    ["Show me patients by gender", "patient_by_gender"],
    [
      "Could you please show me a chart of patients by gender?",
      "patient_by_gender",
    ],
    ["How many female patients are there?", "patient_by_gender"],
    ["What are the top 10 conditions?", "top_conditions"],
    ["What are the most common conditions in the database?", "top_conditions"],
    [
      "What are the most common conditions across all patients?",
      "top_conditions",
    ],
    ["What are the most prescribed medications?", "top_medications"],
    ["What medications are most often prescribed?", "top_medications"],
    ["What is the age distribution?", "age_distribution"],
    ["Patients by age group", "age_distribution"],
    ["Show me encounters by type", "encounters_by_type"],
    ["OMOP cohort statistics", "omop_cohort_stats"],
    ["Show me the patient journey of patient 17", "patient_journey"],
    ["How common is asthma among patients?", "condition_prevalence"],
    ["I would like to know how many patients have asthma", "condition_count"],
    [
      "Is tendon rupture frequently observed in patients treated with ciprofloxacin diagnosed with UTI?",
      "adverse_event_in_cohort",
    ],
    [
      "How often is fatigue observed in patients treated with ursodiol diagnosed with PBC?",
      "adverse_event_in_cohort",
    ],
    [
      "How common is cough in patients treated with lisinopril diagnosed with hypertension?",
      "adverse_event_in_cohort",
    ],
  ])("%s → %s", (q, name) => {
    expect(route(q)).toBe(name);
  });

  it("leaves what surrounds a condition out of its name", () => {
    expect(params("Patients with cough in the database")).toEqual({
      condition: "cough",
    });
    expect(
      params("How prevalent is type 2 diabetes in our population?"),
    ).toEqual({ condition: "type 2 diabetes" });
  });

  it("reads a limit, and no other number as one", () => {
    expect(params("What are the top 5 conditions?")).toEqual({ limit: 5 });
    expect(params("What are the 3 most common conditions?")).toEqual({
      limit: 3,
    });
    expect(params("most common conditions")).toEqual({ limit: 10 });
  });
});

describe("the catalogue templates look for the words themselves", () => {
  it.each([
    ["datasets about cystic fibrosis", ["cystic", "fibrosis"]],
    ["find diabetes datasets across German hospitals", ["diabete", "german"]],
    ["Show me all datasets", []],
  ])("%s", (q, words) => {
    expect(route(q)).toBe("federated_dataset_search");
    expect(params(q)?.words).toEqual(words);
  });
});
