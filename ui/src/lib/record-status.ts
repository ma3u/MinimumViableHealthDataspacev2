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
 * The record status rules of ADR-122 for a record the hub writes itself, so
 * it carries `NotRealised` at once and not only after the next OMOP transform
 * (ADR-135). The rules are the transform's
 * (neo4j/fhir-to-omop-transform.cypher, step 0b); record-status.test.ts fails
 * when the two differ.
 */
export const REALISED_STATUS: Readonly<
  Record<string, { field: string; values: readonly string[] }>
> = {
  Condition: { field: "verificationStatus", values: ["confirmed"] },
  Encounter: {
    field: "status",
    values: ["finished", "in-progress", "arrived", "triaged"],
  },
  Observation: { field: "status", values: ["final", "amended", "corrected"] },
  MedicationRequest: {
    field: "status",
    values: ["active", "completed", "stopped"],
  },
  Procedure: { field: "status", values: ["completed"] },
};

/**
 * The clause that marks `node` when its status says the event did not happen
 * or was not confirmed. No status stated counts as realised. Empty for a label
 * ADR-122 has no rule for.
 */
export function markNotRealised(label: string, node: string): string {
  const rule = REALISED_STATUS[label];
  if (!rule) return "";
  const allowed = ["", ...rule.values].map((v) => `'${v}'`).join(", ");
  return `FOREACH (_ IN CASE WHEN coalesce(${node}.${rule.field}, '') IN [${allowed}] THEN [] ELSE [1] END | SET ${node}:NotRealised)`;
}
