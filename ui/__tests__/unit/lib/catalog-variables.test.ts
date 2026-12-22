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
  variableOptions,
  variablesOf,
  type VariableTable,
} from "@/lib/catalog-variables";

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
