/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { RXNORM, type Resource } from "./fhir-resource.js";

// ---------------------------------------------------------------------------
// The mapped code beside the original (#1219, ADR-103)
// ---------------------------------------------------------------------------
//
// Art. 6 of the draft EEHRxF implementing act wants the original code and the
// mapped code side by side. The graph keeps each mapping as a CodeMapping
// node in L5 (neo4j/seed-code-mappings.cypher); the facade adds the target
// as a second coding of the same CodeableConcept, after the original, so a
// consumer that reads only the first coding sees what it always saw:
//
// - Condition.code: SNOMED CT, then the Orphacode of a rare disease.
// - Medication.code: RxNorm, then ATC. Medication.form: the EDQM dose form
//   of the product's RxNorm dose form, when the graph holds both.
//
// One query per answer, whatever its size: every (system, code) of the
// resources goes in as a parameter and the lookup is an index seek on
// CodeMapping(sourceSystem, sourceCode) (init-schema.cypher).

export interface MappedCoding {
  sourceSystem: string;
  sourceCode: string;
  /** `code` for a second coding, `form` for Medication.form. */
  element: "code" | "form";
  system: string;
  code: string;
  display?: string;
  version?: string;
}

interface Coding {
  system?: string;
  code?: string;
  display?: string;
  version?: string;
}
interface Codeable {
  coding?: Coding[];
  text?: string;
}

export const CODE_MAPPING_QUERY = `
UNWIND $codes AS k
CALL (k) {
  MATCH (cm:CodeMapping {sourceSystem: k.system, sourceCode: k.code})
  WHERE coalesce(cm.targetElement, 'code') <> 'Medication.form'
  RETURN 'code' AS element, cm
  UNION
  MATCH (:RxNormConcept {rxcui: k.code})-[:HAS_DOSE_FORM]->(df:RxNormConcept)
  WHERE k.system = $rxnorm
  MATCH (cm:CodeMapping {sourceSystem: $rxnorm, sourceCode: df.rxcui})
  WHERE cm.targetElement = 'Medication.form'
  RETURN 'form' AS element, cm
}
RETURN k.system AS sourceSystem, k.code AS sourceCode, element,
       cm.targetSystem AS system, cm.targetCode AS code,
       cm.targetDisplay AS display, cm.targetVersion AS version
`;

/** The CodeableConcepts of a resource that a mapping can extend. */
function concepts(r: Resource): { concept: Codeable; owner: Resource }[] {
  const out: { concept: Codeable; owner: Resource }[] = [];
  const add = (owner: Resource, key: string) => {
    const c = owner[key] as Codeable | undefined;
    if (c && Array.isArray(c.coding)) out.push({ concept: c, owner });
  };
  if (r.resourceType === "Condition" || r.resourceType === "Procedure") {
    add(r, "code");
  }
  if (r.resourceType === "MedicationStatement") {
    add(r, "medicationCodeableConcept");
  }
  for (const c of (r.contained as Resource[] | undefined) ?? []) {
    if (c.resourceType === "Medication") add(c, "code");
  }
  return out;
}

const key = (system: string | undefined, code: string | undefined) =>
  `${system ?? ""}|${code ?? ""}`;

/** Every (system, code) the resources carry where a mapping may start. */
export function mappableCodes(
  resources: Resource[],
): { system: string; code: string }[] {
  const seen = new Map<string, { system: string; code: string }>();
  for (const r of resources) {
    for (const { concept } of concepts(r)) {
      for (const c of concept.coding ?? []) {
        if (c.system && c.code)
          seen.set(key(c.system, c.code), {
            system: c.system,
            code: c.code,
          });
      }
    }
  }
  return [...seen.values()];
}

/**
 * Add each mapping's target to the resources, in place: a second coding
 * after the original, once, or Medication.form where none is set. A mapping
 * whose source the resource does not carry changes nothing.
 */
export function applyMappedCodings(
  resources: Resource[],
  mappings: MappedCoding[],
): void {
  if (mappings.length === 0) return;
  const bySource = new Map<string, MappedCoding[]>();
  for (const m of mappings) {
    const k = key(m.sourceSystem, m.sourceCode);
    bySource.set(k, [...(bySource.get(k) ?? []), m]);
  }
  const coding = (m: MappedCoding): Coding => ({
    system: m.system,
    ...(m.version ? { version: m.version } : {}),
    code: m.code,
    ...(m.display ? { display: m.display } : {}),
  });
  for (const r of resources) {
    for (const { concept, owner } of concepts(r)) {
      const have = concept.coding ?? [];
      const present = new Set(have.map((c) => key(c.system, c.code)));
      for (const original of [...have]) {
        for (const m of bySource.get(key(original.system, original.code)) ??
          []) {
          if (m.element === "form") {
            if (owner.resourceType === "Medication" && !owner.form) {
              owner.form = { coding: [coding(m)] };
            }
            continue;
          }
          if (present.has(key(m.system, m.code))) continue;
          present.add(key(m.system, m.code));
          have.push(coding(m));
        }
      }
    }
  }
}

/** A query result row as a MappedCoding, or undefined when a field is missing. */
export function mappedCodingOf(
  get: (k: string) => unknown,
): MappedCoding | undefined {
  const s = (k: string) => {
    const v = get(k);
    return typeof v === "string" && v !== "" ? v : undefined;
  };
  const element = s("element");
  const [sourceSystem, sourceCode, system, code] = [
    s("sourceSystem"),
    s("sourceCode"),
    s("system"),
    s("code"),
  ];
  if (!sourceSystem || !sourceCode || !system || !code) return undefined;
  if (element !== "code" && element !== "form") return undefined;
  return {
    sourceSystem,
    sourceCode,
    element,
    system,
    code,
    display: s("display"),
    version: s("version"),
  };
}

/** Anything with a `run` that answers records with `get`: a driver session or transaction. */
export interface Runner {
  run(
    cypher: string,
    params: Record<string, unknown>,
  ): Promise<{ records: { get(k: string): unknown }[] }>;
}

/** Look up and apply the mappings for these resources (one query). */
export async function withMappedCodings(
  runner: Runner,
  resources: Resource[],
): Promise<void> {
  const codes = mappableCodes(resources);
  if (codes.length === 0) return;
  const result = await runner.run(CODE_MAPPING_QUERY, {
    codes,
    rxnorm: RXNORM,
  });
  const mappings = (result?.records ?? [])
    .map((r) => mappedCodingOf((k) => r.get(k)))
    .filter((m): m is MappedCoding => m !== undefined);
  applyMappedCodings(resources, mappings);
}
