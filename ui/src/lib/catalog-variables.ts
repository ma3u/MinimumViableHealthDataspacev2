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

/*
 * What a researcher reads instead of `measurement.value_as_number`. The
 * catalogue names its variables the way the data model does, FHIR and OMOP
 * side by side, so the same thing has two names and neither says what it is.
 * The filter offers kinds of data instead: each kind gathers the columns of
 * both models that hold it, under a label in plain words, grouped by area.
 * A column no kind knows still shows, by its own name, under "Other".
 */

/** The areas the kinds of data are grouped in, in the order they show. */
export const VARIABLE_GROUPS = [
  { id: "person", label: "Person" },
  { id: "diagnosis", label: "Diagnoses" },
  { id: "measurement", label: "Measurements and lab values" },
  { id: "medication", label: "Medication" },
  { id: "procedure", label: "Procedures" },
  { id: "visit", label: "Visits and stays" },
  { id: "link", label: "Linking records" },
  { id: "other", label: "Other" },
] as const;

export type VariableGroupId = (typeof VARIABLE_GROUPS)[number]["id"];

export interface VariableKind {
  id: string;
  group: VariableGroupId;
  /** Plain English; the pages translate it in the "catalog" area. */
  label: string;
  /** The columns that hold it, as `table.column` in lower case. */
  columns: string[];
}

/** The kinds of data the catalogue's FHIR and OMOP columns hold. */
export const VARIABLE_KINDS: VariableKind[] = [
  {
    id: "sex",
    group: "person",
    label: "Sex",
    columns: [
      "patient.gender",
      "person.gender_concept_id",
      "person.gender_source_value",
    ],
  },
  {
    id: "birth",
    group: "person",
    label: "Year or date of birth",
    columns: [
      "patient.birthyear",
      "patient.birthdate",
      "person.year_of_birth",
      "person.month_of_birth",
      "person.day_of_birth",
      "person.birth_datetime",
    ],
  },
  {
    id: "diagnosis",
    group: "diagnosis",
    label: "Diagnosis (coded)",
    columns: [
      "condition.code",
      "condition_occurrence.condition_concept_id",
      "condition_occurrence.condition_source_value",
    ],
  },
  {
    id: "diagnosis-date",
    group: "diagnosis",
    label: "Date of diagnosis",
    columns: [
      "condition.onsetdatetime",
      "condition_occurrence.condition_start_date",
      "condition_occurrence.condition_start_datetime",
      "condition_occurrence.condition_end_date",
      "condition_occurrence.condition_end_datetime",
    ],
  },
  {
    id: "diagnosis-status",
    group: "diagnosis",
    label: "Status and source of the diagnosis",
    columns: [
      "condition_occurrence.condition_status_concept_id",
      "condition_occurrence.condition_status_source_value",
      "condition_occurrence.condition_type_concept_id",
    ],
  },
  {
    id: "measurement-kind",
    group: "measurement",
    label: "Kind of measurement or lab test (coded)",
    columns: [
      "observation.code",
      "measurement.measurement_concept_id",
      "measurement.measurement_source_value",
      "measurement.measurement_type_concept_id",
    ],
  },
  {
    id: "measurement-value",
    group: "measurement",
    label: "Measured value, such as a lab result",
    columns: [
      "observation.value",
      "measurement.value_as_number",
      "measurement.value_as_concept_id",
    ],
  },
  {
    id: "measurement-unit",
    group: "measurement",
    label: "Unit of the measured value",
    columns: ["observation.unit", "measurement.unit_source_value"],
  },
  {
    id: "measurement-date",
    group: "measurement",
    label: "Date of measurement",
    columns: [
      "observation.effectivedatetime",
      "measurement.measurement_date",
      "measurement.measurement_datetime",
    ],
  },
  {
    id: "medication",
    group: "medication",
    label: "Medication (coded)",
    columns: [
      "medicationrequest.medicationcode",
      "drug_exposure.drug_concept_id",
    ],
  },
  {
    id: "medication-date",
    group: "medication",
    label: "Date of prescription or start of medication",
    columns: [
      "medicationrequest.authoredon",
      "drug_exposure.drug_exposure_start_date",
    ],
  },
  {
    id: "procedure",
    group: "procedure",
    label: "Procedure (coded)",
    columns: [
      "procedure.code",
      "procedure_occurrence.procedure_concept_id",
      "procedure_occurrence.procedure_source_value",
    ],
  },
  {
    id: "procedure-date",
    group: "procedure",
    label: "Date of procedure",
    columns: [
      "procedure.performeddatetime",
      "procedure_occurrence.procedure_date",
      "procedure_occurrence.procedure_datetime",
      "procedure_occurrence.procedure_end_date",
    ],
  },
  {
    id: "visit-kind",
    group: "visit",
    label: "Kind of visit or stay",
    columns: [
      "encounter.class",
      "visit_occurrence.visit_concept_id",
      "visit_occurrence.visit_source_value",
    ],
  },
  {
    id: "visit-date",
    group: "visit",
    label: "Start and end of a visit or stay",
    columns: [
      "encounter.period",
      "visit_occurrence.visit_start_date",
      "visit_occurrence.visit_start_datetime",
      "visit_occurrence.visit_end_date",
      "visit_occurrence.visit_end_datetime",
    ],
  },
  {
    id: "record-ids",
    group: "link",
    label: "Person and record IDs, to link the tables",
    columns: [],
  },
];

const KIND_OF_COLUMN = new Map(
  VARIABLE_KINDS.flatMap((k) => k.columns.map((c) => [c, k.id] as const)),
);

/**
 * The kind of data a `table.column` holds, or undefined when no kind knows
 * it. Keys are kinds of their own: a table's own id (`Patient.id`,
 * `measurement.measurement_id`), the person and the visit a row belongs to.
 */
export function kindOf(variable: string): string | undefined {
  const v = variable.toLowerCase();
  const known = KIND_OF_COLUMN.get(v);
  if (known) return known;
  const dot = v.indexOf(".");
  const table = v.slice(0, dot);
  const column = v.slice(dot + 1);
  if (
    column === "id" ||
    column === "person_id" ||
    column === "visit_occurrence_id" ||
    column === `${table}_id`
  ) {
    return "record-ids";
  }
  return undefined;
}

/** One choice of the filter: a kind of data, or a column no kind knows. */
export interface VariableChoice {
  /** The filter's value: the kind's id, or the column as `table.column`. */
  value: string;
  group: VariableGroupId;
  /** Plain English for a kind (translate it); the column's own name otherwise. */
  label: string;
  /** Whether label is plain English to translate. */
  translatable: boolean;
  /** The catalogue's columns behind it, for the expert. */
  columns: string[];
}

/**
 * The choices for a catalogue: the kinds of data its datasets hold, in the
 * order of VARIABLE_KINDS, then every column no kind knows, sorted.
 */
export function variableChoices(
  datasets: { variables?: VariableTable[] }[],
): VariableChoice[] {
  const byKind = new Map<string, string[]>();
  const unknown: string[] = [];
  for (const v of variableOptions(datasets)) {
    const k = kindOf(v);
    if (k) byKind.set(k, [...(byKind.get(k) ?? []), v]);
    else unknown.push(v);
  }
  return [
    ...VARIABLE_KINDS.filter((k) => byKind.has(k.id)).map((k) => ({
      value: k.id,
      group: k.group,
      label: k.label,
      translatable: true,
      columns: byKind.get(k.id) ?? [],
    })),
    ...unknown.map((v) => ({
      value: v,
      group: "other" as const,
      label: v,
      translatable: false,
      columns: [v],
    })),
  ];
}

/**
 * Whether a dataset holds what the filter asks for. A kind's id matches a
 * dataset with any column of that kind; anything else is matched as text
 * against `table.column` (hasVariable), so an older link such as
 * `?variable=measurement.value_as_number` still finds its datasets.
 */
export function matchesVariable(
  tables: VariableTable[] | undefined,
  value: string,
): boolean {
  const q = value.trim();
  if (!q) return true;
  if (VARIABLE_KINDS.some((k) => k.id === q)) {
    return variablesOf(tables).some((v) => kindOf(v) === q);
  }
  return hasVariable(tables, q);
}
