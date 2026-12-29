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
 * #1167: questions about the patients with one condition. Before
 * condition_medications and condition_by_gender, "the most prescribed
 * medications for patients with rheumatoid arthritis" matched top_medications
 * and answered for every patient, and "patients with rheumatoid arthritis by
 * gender" matched condition_prevalence, which looked for a condition named
 * "rheumatoid arthritis by gender" and found none (docs/demos/
 * nedrex-repo4eu-2027-01-19.md, rehearsal of 28 November 2026).
 *
 * The Cypher ran against the seeded compose graph: 19 and 14 of the 21
 * patients with rheumatoid arthritis take prednisone and ibuprofen, and they
 * are 11 female and 10 male, as scripts/nedrex/build_cohort.py counts them
 * in OMOP.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("neo4j-driver", () => ({
  default: {
    driver: vi.fn(() => ({ session: vi.fn(), close: vi.fn() })),
    auth: { basic: vi.fn() },
    int: vi.fn((n: number) => n),
    isInt: vi.fn(() => false),
  },
}));

const { matchTemplate, QUERY_TEMPLATES } = await import("../src/nlq/engine.js");
const { answerShape } = await import("@health-dataspace/query-rules");

const route = (q: string) => {
  const m = matchTemplate(q);
  return m && { name: m.template.name, params: m.params };
};

describe("questions about the patients with a condition (#1167)", () => {
  it.each([
    "What are the most prescribed medications for patients with rheumatoid arthritis?",
    "Which drugs are given to patients with rheumatoid arthritis",
    "most common medications among people who have rheumatoid arthritis",
    "What do patients with rheumatoid arthritis take?",
  ])("routes %j to condition_medications", (q) => {
    expect(route(q)).toEqual({
      name: "condition_medications",
      params: { condition: "rheumatoid arthritis", limit: 10 },
    });
  });

  it.each([
    "Show me patients with rheumatoid arthritis by gender",
    "patients with rheumatoid arthritis, by sex",
    "Gender breakdown of patients with rheumatoid arthritis?",
  ])("routes %j to condition_by_gender", (q) => {
    expect(route(q)).toEqual({
      name: "condition_by_gender",
      params: { condition: "rheumatoid arthritis" },
    });
  });

  it("takes a limit from 'top N', never from the condition's name", () => {
    expect(
      route("top 3 medications for patients with type 2 diabetes")?.params,
    ).toEqual({ condition: "type 2 diabetes", limit: 3 });
    expect(
      route("medications for patients with type 2 diabetes")?.params,
    ).toEqual({ condition: "type 2 diabetes", limit: 10 });
  });

  it.each([
    ["Patients with rheumatoid arthritis", "condition_prevalence"],
    ["What are the top medications?", "top_medications"],
    ["Patients by gender", "patient_by_gender"],
    ["How many patients are there", "patient_count"],
  ])("leaves %j to %s", (q, name) => {
    expect(route(q)?.name).toBe(name);
  });

  // 2026-12-10: the sample question on the query page answered with no rows,
  // because the condition it looked for was "hypertension?".
  it.each([
    ["How prevalent is hypertension?", "hypertension"],
    ["How prevalent is hypertension", "hypertension"],
    ["What is the prevalence of type 2 diabetes ?", "type 2 diabetes"],
    ["Patients with rheumatoid arthritis.", "rheumatoid arthritis"],
    ["How common is asthma?!", "asthma"],
  ])("looks for the condition in %j without its punctuation", (q, term) => {
    const m = route(q);
    expect(m?.name).toBe("condition_prevalence");
    expect(m?.params).toEqual({ condition: term });
  });

  it.each([
    "How many patients?",
    "How many patients are there?",
    "how many patients are in the database",
    "How many patients do we have in total?",
    "What is the total number of patients?",
    "patient count",
    "Total patients",
  ])("counts everyone for %j", (q) => {
    expect(route(q)?.name).toBe("patient_count");
  });

  it.each([
    ["How many patients have rheumatoid arthritis?", "rheumatoid arthritis"],
    ["How many patients with type 2 diabetes?", "type 2 diabetes"],
    ["How many people suffer from asthma", "asthma"],
    ["Number of patients diagnosed with COVID-19", "COVID-19"],
    ["How many patients with diabetes are there?", "diabetes"],
    ["How many patients have a stroke in the database?", "stroke"],
    ["How many patients have carcinoma in situ?", "carcinoma in situ"],
  ])("counts the patients with the condition for %j", (q, condition) => {
    expect(route(q)).toEqual({
      name: "condition_count",
      params: { condition },
    });
  });

  it.each([
    ["How many patients take lisinopril?", "lisinopril"],
    ["How many patients are treated with digoxin?", "digoxin"],
    ["how many people are on insulin", "insulin"],
  ])("counts the patients with the medication for %j", (q, medication) => {
    expect(route(q)).toEqual({
      name: "medication_count",
      params: { medication },
    });
  });

  // An answer that drops part of the question is wrong and does not look it.
  it.each([
    "How many patients treated with digoxin for hypertension developed cough?",
    "How many patients have diabetes and hypertension?",
    "How many patients with diabetes are over 60?",
    "How many patients have no diabetes?",
    "How many patients have more than 3 conditions?",
    "How many patients have HbA1c above 7?",
    "How many patients live in Berlin?",
    "How many patients are older than 60?",
    "How many patients died?",
  ])("gives no count that ignores part of %j", (q) => {
    expect([
      "patient_count",
      "condition_count",
      "medication_count",
    ]).not.toContain(route(q)?.name);
  });

  it.each([
    ["How many patients with asthma by gender?", "condition_by_gender"],
    ["How many patients are female?", "patient_by_gender"],
  ])("answers %j with %s", (q, name) => {
    expect(route(q)?.name).toBe(name);
  });

  it("looks for a term where a word starts: prediabetes is not diabetes", () => {
    for (const name of [
      "condition_count",
      "condition_medications",
      "condition_by_gender",
    ]) {
      const { cypher } = QUERY_TEMPLATES.find((x) => x.name === name)!;
      expect(cypher).toContain(
        "' ' + toLower(coalesce(c.display, c.name, ''))",
      );
      expect(cypher).toContain("' ' + toLower($condition)");
    }
  });

  it("counts patients, never lists them", () => {
    for (const name of [
      "condition_medications",
      "condition_by_gender",
      "condition_prevalence",
      "condition_count",
      "medication_count",
      "top_conditions",
      "top_medications",
    ]) {
      const t = QUERY_TEMPLATES.find((x) => x.name === name)!;
      expect(t.cypher).toMatch(/count\((?:DISTINCT )?p\) AS patients/);
      expect(t.cypher).not.toMatch(/p\.(?:name|birthDate|city|resourceId)/);
      // The masks see a count of persons, not of their records.
      expect(answerShape(t.cypher).kind).toBe("aggregate");
      expect(t.cypher).not.toMatch(/count\((?:DISTINCT )?(?:c|m|\*)\)/);
      // The condition is a parameter, never spliced into the text.
      if (!name.startsWith("top_"))
        expect(t.cypher).toMatch(/toLower\(\$(?:condition|medication)\)/);
    }
  });

  it("computes prevalence from patients, not from their records", () => {
    // One patient with five records of a finding is one patient. "Stress"
    // was 306 % of the patients on 2026-12-29.
    const { cypher } = QUERY_TEMPLATES.find(
      (x) => x.name === "condition_prevalence",
    )!;
    expect(cypher).not.toMatch(/count\((?:DISTINCT )?c\)/);
    expect(cypher).toMatch(/toFloat\(patients\) \/ total/);
    // The masks still see a count, and the share as computed from it.
    expect(answerShape(cypher)).toMatchObject({
      kind: "aggregate",
      derived: ["prevalencePercent"],
    });
  });

  it("names a prescription without a name in words, not as an empty row", () => {
    for (const name of ["condition_medications", "top_medications"]) {
      const { cypher } = QUERY_TEMPLATES.find((x) => x.name === name)!;
      expect(cypher).toContain("(no name recorded)");
    }
  });

  it("shows the drug step it runs", () => {
    const t = QUERY_TEMPLATES.find(
      (x) => x.name === "adverse_event_in_cohort",
    )!;
    const shown = t.cypherSections!.find((s) =>
      s.label.startsWith("Drug sub-cohort"),
    )!.cypher;
    expect(t.cypher).toContain(shown);
    expect(shown).toContain("HAS_MEDICATION|HAS_MEDICATION_REQUEST");
    expect(shown).toContain("m.code = $drugCode");
  });
});
