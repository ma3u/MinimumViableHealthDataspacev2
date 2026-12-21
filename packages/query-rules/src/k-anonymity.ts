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
 * k-anonymity for answers that leave the secure processing environments.
 *
 * Two rules, one per shape of answer:
 *
 * - Row-level answers (`suppressSmallGroups`): identical rows form a group,
 *   and a group of fewer than k is dropped. A contributor that returned some
 *   rows but fewer than k is suppressed, and because a missing contributor is
 *   itself identifying, the whole aggregate goes with it (issue #8).
 * - Aggregate answers (`suppressSmallCells`): every count below k becomes
 *   "<k", as the Art. 69 statistics do (ui/src/lib/statistics.ts), and a
 *   percentage in the same row goes too, or it would give the count back.
 *
 * Across a federation of SPEs (`federatedAnswer`, draft implementing act on
 * secure processing environments, Art. 2(12) and 18(2)(g), #1236) only
 * aggregates move: an answer about persons that is not a count is withheld,
 * and each SPE's counts are masked on their own, before they are put side
 * by side, so no SPE's small count reaches the caller. `/federated/query`
 * and a federated `/nlq` use it; `/nlq` on one SPE applies whichever rule
 * fits the answer (`anonymiseAnswer`).
 * `/federated/stats` applies the second to each SPE's feasibility counts and
 * adds them up with `combineCounts` (ADR-094, #1123).
 * Only an answer about persons is filtered: a count of datasets identifies
 * nobody.
 *
 * Each workspace's gateway (services/spe-loader/src/gateway.ts, ADR-100
 * decision 2) masks its own answer with `federatedAnswer` before it leaves
 * the attested group; the coordinator applies it again as a second line.
 */

import { answerShape } from "./answer-shape.js";

type Row = Record<string, any>;

export interface Contribution {
  source: string;
  records: Row[];
}

export interface KOutcome {
  rows: Row[];
  /** Rows dropped (row-level) or cells masked (aggregate). */
  filtered: number;
  minKApplied: number;
  aggregateSuppressed: boolean;
  suppressionReason:
    | "contributor_k_violation"
    | "small_cells"
    | "row_level_in_federation"
    | "disguised_count"
    | null;
  /** Why the answer was withheld, when suppressionReason is disguised_count. */
  refusal?: string;
}

/**
 * Cypher that reads persons or their clinical records. A label can sit in a
 * label expression: the Art. 71 rewrite makes `(p:Patient)` into
 * `(p:(Patient)&!OptedOut)` (opt-out.ts).
 */
const PERSON_DATA =
  /[:(&|]\s*(Patient|OMOPPerson|Condition|Observation|Encounter|MedicationRequest|MedicationStatement|Procedure|Immunization|DiagnosticReport|OMOP[A-Z]\w*)\b/;

/** A relevance score, which counts nobody, even when it comes out whole. */
const SCORE_KEY = /(score|similarity)$/i;

/** A share computed from a count in the same row. */
const SHARE_KEY = /(pct|percent|share|ratio|rate)$/i;

/**
 * The same without a label: a patient's records by their relationship
 * (`(n)-[:HAS_CONDITION]->(c)`), or a property only a person has
 * (`n.birthDate`, `n.yearOfBirth`). Without these, `MATCH (n)-[:HAS_CONDITION]
 * ->(c) RETURN count(n)` read persons and was not masked (#1236).
 */
const PERSON_RECORDS =
  /:\s*(HAS_CONDITION|HAS_OBSERVATION|HAS_ENCOUNTER|HAS_MEDICATION\w*|HAS_PROCEDURE\w*|HAS_IMMUNIZATION|HAS_DIAGNOSTIC_REPORT|HAS_ALLERGY\w*|HAS_CONDITION_OCCURRENCE|HAS_MEASUREMENT|HAS_DRUG_EXPOSURE|HAS_VISIT\w*|HAS_DEATH|MAPPED_TO)\b|\.\s*(birthDate|deathDate|yearOfBirth|genderConceptId|deceased\w*)\b/;

export function readsPersonData(cypher: string): boolean {
  return PERSON_DATA.test(cypher) || PERSON_RECORDS.test(cypher);
}

/**
 * A list of records about persons: source data, which no SPE in a
 * federation sends out (draft SPE act Art. 18(2)(g), #1236). The
 * coordinator does not ask for it at all.
 */
export function isRowLevelAboutPersons(cypher: string): boolean {
  return readsPersonData(cypher) && answerShape(cypher).kind === "rows";
}

/**
 * Why a query about persons is refused before it runs: an answer that would
 * hand a count back in a form the mask cannot see (answer-shape.ts), or null.
 */
export function refusedAnswer(cypher: string): string | null {
  if (!readsPersonData(cypher)) return null;
  const shape = answerShape(cypher);
  return shape.kind === "refused" ? shape.reason ?? "not a count" : null;
}

/** The answer when its shape gives a count away in a form the mask cannot see. */
function withheldDisguised(
  contributions: Contribution[],
  k: number,
  refusal: string,
): KOutcome {
  return {
    rows: contributions.flatMap((c) => c.records.filter(isError)),
    filtered: contributions.reduce(
      (n, c) => n + c.records.filter((r) => !isError(r)).length,
      0,
    ),
    minKApplied: k,
    aggregateSuppressed: true,
    suppressionReason: "disguised_count",
    refusal,
  };
}

/** The answer when a federation was not asked for a list about persons. */
export function withheldRowLevel(k: number): KOutcome {
  return {
    rows: [],
    filtered: 0,
    minKApplied: k,
    aggregateSuppressed: true,
    suppressionReason: "row_level_in_federation",
  };
}

const isError = (row: Row) => row._error !== undefined;

/**
 * A Neo4j driver Integer, by shape, so this package needs no driver: the
 * proxy converts only a record's top-level values, and a count inside a map
 * or a list arrives as an object the mask would not see as a number.
 */
function isDriverInteger(
  v: unknown,
): v is { toNumber(): number; inSafeRange(): boolean; toString(): string } {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof (v as { toNumber?: unknown }).toNumber === "function" &&
    typeof (v as { inSafeRange?: unknown }).inSafeRange === "function" &&
    typeof (v as { low?: unknown }).low === "number" &&
    typeof (v as { high?: unknown }).high === "number"
  );
}

const isPlainMap = (v: unknown): v is Row =>
  typeof v === "object" &&
  v !== null &&
  !Array.isArray(v) &&
  Object.getPrototypeOf(v) === Object.prototype;

/** A value with every driver Integer, at any depth, made a number. */
export function plainValue(v: unknown): unknown {
  if (isDriverInteger(v)) return v.inSafeRange() ? v.toNumber() : v.toString();
  if (Array.isArray(v)) return v.map(plainValue);
  if (isPlainMap(v)) {
    const out: Row = {};
    for (const [key, x] of Object.entries(v)) out[key] = plainValue(x);
    return out;
  }
  return v;
}

/** One text per value, the same for equal values at any depth, key order aside. */
function canonical(v: unknown): string {
  const p = plainValue(v);
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (isPlainMap(x)) {
      const out: Row = {};
      for (const key of Object.keys(x).sort()) out[key] = walk(x[key]);
      return out;
    }
    return x;
  };
  return JSON.stringify(walk(p)) ?? "undefined";
}

const isSmallCount = (v: unknown, k: number) =>
  typeof v === "number" && Number.isInteger(v) && v > 0 && v < k;

/**
 * Masks the counts below k in one value. A map is masked key by key, as a
 * row is (a score is left, a share goes when a count beside it went); a
 * list's elements are masked under the list's own key. Returns the masked
 * value and the number of counts masked.
 */
function maskValue(
  key: string,
  v: unknown,
  k: number,
): { value: unknown; masked: number } {
  if (SCORE_KEY.test(key)) return { value: v, masked: 0 };
  if (isSmallCount(v, k)) return { value: `<${k}`, masked: 1 };
  if (Array.isArray(v)) {
    let masked = 0;
    const value = v.map((x) => {
      const out = maskValue(key, x, k);
      masked += out.masked;
      return out.value;
    });
    return { value, masked };
  }
  if (isPlainMap(v)) {
    const out = maskMap(v, k);
    return { value: out.map, masked: out.masked };
  }
  return { value: v, masked: 0 };
}

function maskMap(
  map: Row,
  k: number,
  derived: ReadonlySet<string> = new Set(),
): { map: Row; masked: number } {
  let masked = 0;
  const out: Row = {};
  for (const [key, v] of Object.entries(map)) {
    if (key === "_source") {
      out[key] = v;
      continue;
    }
    const m = maskValue(key, v, k);
    masked += m.masked;
    out[key] = m.value;
  }
  if (masked > 0) {
    for (const [key, v] of Object.entries(map)) {
      // a share by its name, or a column the Cypher computes from counts
      // (answer-shape.ts), whatever its value: it would give the count back
      if ((typeof v === "number" && SHARE_KEY.test(key)) || derived.has(key))
        out[key] = `<${k}`;
    }
  }
  return { map: out, masked };
}

export function suppressSmallGroups(
  contributions: Contribution[],
  k: number,
): KOutcome {
  let rows = contributions.flatMap((c) => c.records);
  let filtered = 0;

  const keys = new Set<string>();
  rows.forEach((row) =>
    Object.keys(row).forEach((key) => {
      if (key !== "_source" && key !== "_error") keys.add(key);
    }),
  );
  // A map or a list compares by its contents: as `${...}` every map was
  // "[object Object]", so k different persons returned as maps made one
  // group of k and passed.
  const groupKey = (row: Row) =>
    Array.from(keys)
      .sort()
      .map((key) => `${JSON.stringify(key)}=${canonical(row[key])}`)
      .join("|");
  const groups = new Map<string, Row[]>();
  rows.forEach((row) => {
    const key = groupKey(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  });
  rows = [];
  for (const [, group] of groups) {
    if (group.length >= k) rows.push(...group);
    else filtered += group.length;
  }

  const violating = contributions.some((c) => {
    const n = c.records.filter((r) => !isError(r)).length;
    return n > 0 && n < k;
  });
  if (violating) {
    filtered += rows.length;
    rows = [];
  }
  return {
    rows,
    filtered,
    minKApplied: k,
    aggregateSuppressed: violating,
    suppressionReason: violating ? "contributor_k_violation" : null,
  };
}

export function suppressSmallCells(
  rows: Row[],
  k: number,
  derived: ReadonlySet<string> = new Set(),
): KOutcome {
  let filtered = 0;
  // Counts are found at any depth: `RETURN {n: count(p)}` and
  // `RETURN collect(n)` put them in a map or a list, which the mask used to
  // pass whole.
  const masked = rows.map((row) => {
    const out = maskMap(plainValue(row) as Row, k, derived);
    filtered += out.masked;
    return out.map;
  });
  return {
    rows: masked,
    filtered,
    minKApplied: k,
    aggregateSuppressed: false,
    suppressionReason: filtered > 0 ? "small_cells" : null,
  };
}

/**
 * One count across several sources, when each source's own count is shown
 * next to it with `suppressSmallCells` (ADR-094: every source applies its
 * small-count rule).
 *
 * The plain sum would give a suppressed count back: subtract the counts that
 * are shown and what is left is the one that was not. So the sum leaves out
 * the counts below k, unless those add up to k or more, in which case what a
 * reader can work out is itself a count of at least k. A total below k, or
 * one made only of suppressed counts, comes back as "<k".
 *
 * A count its source already masked (a "<k" string, from a workspace's
 * gateway, ADR-100 decision 2) is not known here at all: it is left out of
 * the sum, so the total is what the shown counts add up to.
 */
export function combineCounts(
  counts: Array<number | string>,
  k: number,
): number | string {
  const known = counts.filter((c): c is number => typeof c === "number");
  const masked = known.length < counts.length;
  const total = known.reduce((sum, c) => sum + c, 0);
  if (k <= 0) return total;
  const small = known
    .filter((c) => c > 0 && c < k)
    .reduce((sum, c) => sum + c, 0);
  if (!masked && (small === 0 || small >= k)) return total;
  const shown = small >= k ? total : total - small;
  return shown > 0 ? shown : `<${k}`;
}

/** The rule that fits an NLQ answer, or none if it is not about persons. */
export function anonymiseAnswer(
  cypher: string,
  contributions: Contribution[],
  k: number,
): KOutcome {
  if (!readsPersonData(cypher)) {
    return {
      rows: contributions.flatMap((c) => c.records),
      filtered: 0,
      minKApplied: 0,
      aggregateSuppressed: false,
      suppressionReason: null,
    };
  }
  const shape = answerShape(cypher);
  if (shape.kind === "refused")
    return withheldDisguised(contributions, k, shape.reason ?? "not a count");
  if (shape.kind === "aggregate") {
    return suppressSmallCells(
      contributions.flatMap((c) => c.records),
      k,
      new Set(shape.derived),
    );
  }
  return suppressSmallGroups(contributions, k);
}

/**
 * The rule for an answer put together from several SPEs (#1236): counts
 * only, each SPE's masked on its own. A list of records about persons is
 * source data, and the draft act (Art. 18(2)(g)) lets no source data move
 * between the instances of a federation, so it is withheld whole.
 */
export function federatedAnswer(
  cypher: string,
  contributions: Contribution[],
  k: number,
): KOutcome {
  if (!readsPersonData(cypher)) {
    return {
      rows: contributions.flatMap((c) => c.records),
      filtered: 0,
      minKApplied: 0,
      aggregateSuppressed: false,
      suppressionReason: null,
    };
  }
  const shape = answerShape(cypher);
  if (shape.kind === "refused")
    return withheldDisguised(contributions, k, shape.reason ?? "not a count");
  if (shape.kind === "rows") {
    const withheld = contributions.reduce(
      (n, c) => n + c.records.filter((r) => !isError(r)).length,
      0,
    );
    return {
      rows: contributions.flatMap((c) => c.records.filter(isError)),
      filtered: withheld,
      minKApplied: k,
      aggregateSuppressed: true,
      suppressionReason: "row_level_in_federation",
    };
  }
  let filtered = 0;
  const rows: Row[] = [];
  const derived = new Set(shape.derived);
  for (const c of contributions) {
    const out = suppressSmallCells(c.records, k, derived);
    filtered += out.filtered;
    rows.push(...out.rows);
  }
  return {
    rows,
    filtered,
    minKApplied: k,
    aggregateSuppressed: false,
    suppressionReason: filtered > 0 ? "small_cells" : null,
  };
}
