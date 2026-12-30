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
 * The Art. 71 opt-out filter on the query text (Regulation (EU) 2025/327,
 * ADR-062): every node pattern on a person-level label excludes the
 * `OptedOut` label, whoever wrote the query. The records of app accounts are
 * kept out the same way, by the `OwnUseOnly` label (ADR-133).
 *
 * Shared by the coordinator (services/neo4j-proxy/src/opt-out.ts, which adds
 * the session wrappers and the release check) and each workspace's gateway
 * (services/spe-loader/src/gateway.ts, ADR-100 decision 2), so the filter a
 * workspace applies is the one the proxy applies. The UI's twin is
 * ui/src/lib/opt-out.ts; the copies share their test vectors
 * (services/neo4j-proxy/__tests__/fixtures/opt-out-vectors.json).
 */

/** The marker label the opt-out route sets and the reversal removes. */
export const OPTED_OUT_LABEL = "OptedOut";

/**
 * The marker label of an app account and of everything its app sent
 * (ADR-133): the record is a real person's, kept for their own use, and they
 * gave no study consent. No permit exception lifts it.
 */
export const OWN_USE_LABEL = "OwnUseOnly";

/**
 * The marker label of a record that describes no realised event: refuted,
 * entered in error, cancelled, planned, not done (ADR-122, ADR-135). The
 * status rules live in neo4j/fhir-to-omop-transform.cypher, which sets it.
 */
export const NOT_REALISED_LABEL = "NotRealised";

/** The records ADR-122 has a status rule for. */
export const STATUS_LABELS: readonly string[] = [
  "Encounter",
  "Condition",
  "Observation",
  "MedicationRequest",
  "Procedure",
];

/** Labels that hold data about one person: FHIR R4 resources and OMOP CDM rows. */
export const PERSON_LABELS: readonly string[] = [
  "Patient",
  "Encounter",
  "Condition",
  "Observation",
  "MedicationRequest",
  "MedicationStatement",
  "Procedure",
  "DiagnosticReport",
  "Immunization",
  "AllergyIntolerance",
  "OMOPPerson",
  "OMOPConditionOccurrence",
  "OMOPMeasurement",
  "OMOPDrugExposure",
  "OMOPVisitOccurrence",
  "OMOPProcedureOccurrence",
  "OMOPObservation",
];

const MARKERS: readonly string[] = [OPTED_OUT_LABEL, OWN_USE_LABEL];

// A pattern on a marker alone, `(n:OptedOut)`, asks for persons too.
const PERSON = new Set([...PERSON_LABELS, ...MARKERS]);
const STATUS = new Set([...STATUS_LABELS, NOT_REALISED_LABEL]);

/** The label names in a label expression such as `Patient`, `A:B` or `(A|B)&C`. */
function labelNames(expr: string): string[] {
  return expr.match(/[A-Za-z_]\w*/g) ?? [];
}

/**
 * Whether an expression ends in the exclusions already, on all of what comes
 * before: `Patient&!OptedOut` does, `A|B&!OptedOut` excludes from B alone.
 */
function alreadyExcludes(expr: string, exclusions: string): boolean {
  if (!expr.endsWith(exclusions)) return false;
  const rest = expr.slice(0, -exclusions.length);
  if (/^\w+$/.test(rest)) return true;
  if (!rest.startsWith("(")) return false;
  let depth = 0;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "(") depth++;
    else if (rest[i] === ")" && --depth === 0) return i === rest.length - 1;
  }
  return false;
}

/**
 * The query with every node pattern on a person-level label narrowed to
 * persons in secondary use: `(p:Patient)` becomes
 * `(p:(Patient)&!OptedOut&!OwnUseOnly)`. String literals and comments are left
 * alone, a pattern that already excludes the markers is left alone, and the
 * legacy `A:B` conjunction is turned into `A&B` so it can be combined.
 *
 * Nodes matched without a label (`()-[:HAS_CONDITION]->(c)`) are not touched:
 * the guard covers the patterns the templates, the full-text tier, GraphRAG
 * and the model write, and the tests pin which ones.
 */
export function secondaryUseView(
  cypher: string,
  exclude: readonly string[] = MARKERS,
): string {
  return withoutMarked(cypher, PERSON, exclude);
}

/** Every node pattern on one of `labels` without the nodes marked `exclude`. */
function withoutMarked(
  cypher: string,
  labels: ReadonlySet<string>,
  exclude: readonly string[],
): string {
  const exclusions = exclude.map((l) => `&!${l}`).join("");
  let out = "";
  let i = 0;
  const n = cypher.length;
  while (i < n) {
    const ch = cypher[i];
    // string literals
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < n && cypher[j] !== ch) j += cypher[j] === "\\" ? 2 : 1;
      out += cypher.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    // comments
    if (ch === "/" && cypher[i + 1] === "/") {
      const j = cypher.indexOf("\n", i);
      const end = j === -1 ? n : j;
      out += cypher.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "/" && cypher[i + 1] === "*") {
      const j = cypher.indexOf("*/", i + 2);
      const end = j === -1 ? n : j + 2;
      out += cypher.slice(i, end);
      i = end;
      continue;
    }
    if (ch !== "(") {
      out += ch;
      i++;
      continue;
    }
    // A node pattern: "(" ws [variable] ws ":" label-expression
    const head = /^\(\s*([A-Za-z_]\w*)?\s*:\s*/.exec(cypher.slice(i));
    if (!head) {
      out += ch;
      i++;
      continue;
    }
    const start = i + head[0].length;
    let j = start;
    let depth = 0;
    while (j < n) {
      const c = cypher[j];
      if (c === "(") depth++;
      else if (c === ")") {
        if (depth === 0) break;
        depth--;
      } else if (depth === 0 && (/\s/.test(c) || c === "{")) {
        // `A :B` is still one expression
        const rest = /^\s*:\s*/.exec(cypher.slice(j));
        if (c !== "{" && rest) {
          j += rest[0].length;
          continue;
        }
        break;
      }
      j++;
    }
    const expr = cypher.slice(start, j).replace(/\s+/g, "");
    const names = labelNames(expr);
    if (
      expr &&
      names.some((l) => labels.has(l)) &&
      !alreadyExcludes(expr, exclusions)
    ) {
      const joined = expr.replace(/:/g, "&");
      out += `(${head[1] ?? ""}:(${joined})${exclusions}`;
    } else {
      out += cypher.slice(i, j);
    }
    i = j;
  }
  return out;
}

/** Where a secondary-use query may include persons who opted out. */
export interface OptOutScope {
  /** An approved Art. 71(4) exception on the permit the query runs under. */
  art71Exception?: boolean;
}

/**
 * The Cypher to run for secondary use. An Art. 71(4) exception brings back the
 * persons who opted out, never an app account (ADR-133).
 */
export function forSecondaryUse(cypher: string, scope?: OptOutScope): string {
  return secondaryUseView(
    cypher,
    scope?.art71Exception ? [OWN_USE_LABEL] : MARKERS,
  );
}

/**
 * The Cypher the question assistant runs (ADR-135): for secondary use, and
 * without the records of events that did not happen or were not confirmed.
 * `(c:Condition)` becomes
 * `(c:((Condition)&!NotRealised)&!OptedOut&!OwnUseOnly)`. The status rule goes
 * innermost, so a workspace's gateway recognises the opt-out filter it adds
 * itself and leaves the query alone.
 */
export function forAssistant(cypher: string, scope?: OptOutScope): string {
  return forSecondaryUse(
    withoutMarked(cypher, STATUS, [NOT_REALISED_LABEL]),
    scope,
  );
}
