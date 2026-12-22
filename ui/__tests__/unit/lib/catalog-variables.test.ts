/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/** The variable filter of the catalogue and /data/discover (#1480 step 3). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  hasVariable,
  kindOf,
  matchesVariable,
  VARIABLE_GROUPS,
  VARIABLE_KINDS,
  variableChoices,
  variableOptions,
  variablesOf,
  type VariableTable,
} from "@/lib/catalog-variables";
import { MESSAGES } from "@/messages";

const OMOP: VariableTable[] = [
  { name: "person", columns: ["person_id", "year_of_birth"] },
  { name: "measurement", columns: ["value_as_number"] },
];

describe("catalog variables", () => {
  it("names each variable table.column", () => {
    expect(variablesOf(OMOP)).toEqual([
      "person.person_id",
      "person.year_of_birth",
      "measurement.value_as_number",
    ]);
    expect(variablesOf(undefined)).toEqual([]);
  });

  it("finds a table, a column or table.column, ignoring case", () => {
    expect(hasVariable(OMOP, "measurement")).toBe(true);
    expect(hasVariable(OMOP, "VALUE_AS_NUMBER")).toBe(true);
    expect(hasVariable(OMOP, "person.year_of_birth")).toBe(true);
    expect(hasVariable(OMOP, "drug_exposure")).toBe(false);
    expect(hasVariable(undefined, "person")).toBe(false);
  });

  it("lets everything through without a query", () => {
    expect(hasVariable(undefined, "")).toBe(true);
    expect(hasVariable(OMOP, "  ")).toBe(true);
  });

  it("lists the catalogue's variables once each, sorted", () => {
    expect(
      variableOptions([{ variables: OMOP }, { variables: OMOP }, {}]),
    ).toEqual([
      "measurement.value_as_number",
      "person.person_id",
      "person.year_of_birth",
    ]);
  });

  it("finds every OMOP dataset of the static catalogue by an OMOP column", () => {
    const rows = JSON.parse(
      readFileSync(join(process.cwd(), "public/mock/catalog.json"), "utf8"),
    ) as { id: string; conformsTo?: string; variables?: VariableTable[] }[];
    const omop = rows.filter((r) => /omop|ohdsi/i.test(r.conformsTo ?? ""));
    expect(omop.length).toBeGreaterThan(0);
    for (const r of omop) {
      expect(hasVariable(r.variables, "person.person_id"), r.id).toBe(true);
    }
  });
});

describe("kinds of data, in words a researcher reads", () => {
  const FHIR: VariableTable[] = [
    { name: "Observation", columns: ["code", "value", "unit"] },
  ];
  const rows = JSON.parse(
    readFileSync(join(process.cwd(), "public/mock/catalog.json"), "utf8"),
  ) as { variables?: VariableTable[] }[];

  it("gives every column of the static catalogue a kind", () => {
    const columns = variableOptions(rows);
    expect(columns.length).toBeGreaterThan(50);
    expect(columns.filter((c) => !kindOf(c))).toEqual([]);
  });

  it("puts the same thing in FHIR and OMOP under one kind", () => {
    expect(kindOf("Observation.value")).toBe("measurement-value");
    expect(kindOf("measurement.value_as_number")).toBe("measurement-value");
    expect(kindOf("Patient.birthYear")).toBe("birth");
    expect(kindOf("person.year_of_birth")).toBe("birth");
    // Keys link the tables: a table's own id, the person and the visit.
    expect(kindOf("measurement.measurement_id")).toBe("record-ids");
    expect(kindOf("condition_occurrence.person_id")).toBe("record-ids");
    expect(kindOf("Patient.id")).toBe("record-ids");
    // A concept id is a code, not a key.
    expect(kindOf("person.gender_concept_id")).toBe("sex");
    expect(kindOf("note.note_text")).toBeUndefined();
  });

  it("offers the kinds a catalogue holds, then the columns no kind knows", () => {
    const choices = variableChoices([
      { variables: OMOP },
      { variables: FHIR },
      { variables: [{ name: "note", columns: ["note_text"] }] },
    ]);
    expect(choices.map((c) => c.value)).toEqual([
      "birth",
      "measurement-kind",
      "measurement-value",
      "measurement-unit",
      "record-ids",
      "note.note_text",
    ]);
    const value = choices.find((c) => c.value === "measurement-value");
    expect(value?.label).toBe("Measured value, such as a lab result");
    expect(value?.columns).toEqual([
      "Observation.value",
      "measurement.value_as_number",
    ]);
    expect(choices.at(-1)).toMatchObject({
      group: "other",
      label: "note.note_text",
      translatable: false,
    });
  });

  it("matches a kind in either model, and an older link as text", () => {
    expect(matchesVariable(FHIR, "measurement-value")).toBe(true);
    expect(matchesVariable(OMOP, "measurement-value")).toBe(true);
    expect(matchesVariable(FHIR, "birth")).toBe(false);
    expect(matchesVariable(OMOP, "measurement.value_as_number")).toBe(true);
    expect(matchesVariable(FHIR, "measurement.value_as_number")).toBe(false);
    expect(matchesVariable(undefined, "")).toBe(true);
  });

  it("has every label in the catalogue's dictionary", () => {
    const labels = [
      ...VARIABLE_GROUPS.map((g) => g.label),
      ...VARIABLE_KINDS.map((k) => k.label),
    ];
    expect(labels.filter((l) => !(l in MESSAGES.en.catalog))).toEqual([]);
  });
});
