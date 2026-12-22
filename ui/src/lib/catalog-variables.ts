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
 * The variables a dataset offers, healthdcatap:hasVariables in HealthDCAT-AP
 * Release 9: CSVW tables and their columns. `/api/catalog` gives them per
 * dataset as `{ name, columns }`. Release 9 lets a researcher filter the
 * catalogue by variable (#1480 step 3); these helpers do that for the
 * catalogue page and for /data/discover alike.
 */

export interface VariableTable {
  name: string;
  columns: string[];
}

/** One variable as the filter names it: the column within its table. */
function variableName(table: string, column: string): string {
  return `${table}.${column}`;
}

/** Every variable of a dataset, as `table.column`. */
export function variablesOf(tables: VariableTable[] | undefined): string[] {
  return (tables ?? []).flatMap((t) =>
    t.columns.map((c) => variableName(t.name, c)),
  );
}

/** The distinct variables of a catalogue, sorted, for the filter's list. */
export function variableOptions(
  datasets: { variables?: VariableTable[] }[],
): string[] {
  return [...new Set(datasets.flatMap((d) => variablesOf(d.variables)))].sort();
}

/**
 * Whether a dataset offers a variable. The query matches a table, a column
 * or `table.column`, ignoring case, so "measurement", "value_as_number" and
 * "measurement.value_as_number" all find the OMOP measurement values. An
 * empty query matches everything.
 */
export function hasVariable(
  tables: VariableTable[] | undefined,
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return variablesOf(tables).some((v) => v.toLowerCase().includes(q));
}
