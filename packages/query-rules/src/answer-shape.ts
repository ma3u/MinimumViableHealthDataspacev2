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
 * What a query about persons hands back, read from its Cypher: counts, or
 * records (#1236).
 *
 * The mask (k-anonymity.ts) can only hide a count it can see: a whole
 * number below k. A count turned into something else passes it:
 * `toString(count(p))` is text, `count(p) + 0.5` is not whole, `count(p) * 2`
 * is not small, `count(p) > 2` is a yes or no that a second query narrows
 * down. And `collect(p.name)`, `min(p.birthDate)` or `sum(p.age)` next to a
 * count are the persons' own values. So the final RETURN of a query about
 * persons may hand back, column by column, only:
 *
 * - a grouping key: an expression that uses no aggregate and no value
 *   computed from one;
 * - a count: `count(...)`, `COUNT { ... }`, a `sum` of counts or of 0 and 1,
 *   or a variable that holds one of these, as it is;
 * - a value computed from counts (a share, `prevalencePercent`), named with
 *   AS, when every count it uses is returned as well. It is masked whenever
 *   one of those counts is, so it tells no more than the counts beside it.
 *
 * Anything else next to a count is refused, and the reason says which
 * column. A final RETURN with no count and nothing computed from one is
 * records (`collect` per patient, `avg` alone), and gets the rule for records. An aggregate
 * in an earlier WITH is fine; what matters is what it becomes by the end.
 * A WITH that groups and then filters on a count of the group
 * (`WITH gender, count(p) AS n WHERE n = 3`) is refused too: the rows that
 * remain say how big the group is. Filtering on a count per person
 * (`WITH p, count(c) AS n WHERE n > 2`) is not.
 *
 * An answer is an aggregate when its final RETURN returns a count, and only
 * then. A query that counts on the way and returns no count
 * (`... WHERE n = 3 RETURN gender`) is records, and gets the rule for
 * records.
 *
 * This reads Cypher the way the rest of this package does, by its text, not
 * with a parser: it errs towards refusing. A false refusal costs a researcher
 * a rephrased question; a false pass gives a small count away.
 */

export type AnswerKind = "rows" | "aggregate" | "refused";

export interface AnswerShape {
  kind: AnswerKind;
  /** Why it was refused, naming the column, when kind is "refused". */
  reason?: string;
  /** Columns computed from counts, masked whenever a count in the row is. */
  derived: string[];
}

/** What a variable holds once a projection has named it. */
type Taint =
  | { kind: "count" }
  | { kind: "derived"; uses: Set<string> }
  /** collect(...), or a list made from collected lists: its size is a count */
  | { kind: "list" }
  | { kind: "other" };

const CLAUSE =
  /^(WITH|RETURN|WHERE|ORDER|SKIP|LIMIT|MATCH|OPTIONAL|UNWIND|CALL|UNION|YIELD|FOREACH|CREATE|MERGE|SET|DELETE|DETACH|REMOVE|USE|FINISH|LOAD)$/i;

const AGGREGATE_CALL =
  /(?<![\w.$])(count|sum|avg|min|max|collect|stdev|stdevp|percentileCont|percentileDisc)\s*\(/gi;

const COUNT_SUBQUERY = /(?<![\w.$])count\s*\{/i;

/** Strings and comments out of the way, so `'count('` is not a count. */
export function scrub(cypher: string): string {
  let out = "";
  let i = 0;
  while (i < cypher.length) {
    const ch = cypher[i];
    if (cypher.startsWith("//", i)) {
      const end = cypher.indexOf("\n", i);
      out += " ";
      i = end < 0 ? cypher.length : end;
    } else if (cypher.startsWith("/*", i)) {
      const end = cypher.indexOf("*/", i + 2);
      out += " ";
      i = end < 0 ? cypher.length : end + 2;
    } else if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < cypher.length && cypher[j] !== ch)
        j += cypher[j] === "\\" ? 2 : 1;
      out += "''";
      i = j + 1;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

interface Token {
  word: string;
  start: number;
  end: number;
  depth: number;
}

/** Every bare word with the bracket depth it sits at. */
function words(text: string): Token[] {
  const out: Token[] = [];
  let depth = 0;
  let i = 0;
  let prev = "";
  while (i < text.length) {
    const ch = text[i];
    if ("([{".includes(ch)) depth += 1;
    else if (")]}".includes(ch)) depth -= 1;
    else if (ch === "`") {
      const end = text.indexOf("`", i + 1);
      i = end < 0 ? text.length : end + 1;
      prev = "`";
      continue;
    } else if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < text.length && /\w/.test(text[j])) j += 1;
      // n.count is a property, $limit a parameter, not a clause
      if (prev !== "." && prev !== "$")
        out.push({ word: text.slice(i, j), start: i, end: j, depth });
      i = j;
      prev = "w";
      continue;
    }
    if (!/\s/.test(ch)) prev = ch;
    i += 1;
  }
  return out;
}

/** Split at commas that sit at depth 0 of the text. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ("([{".includes(ch)) depth += 1;
    else if (")]}".includes(ch)) depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(text.slice(last, i));
      last = i + 1;
    }
  }
  parts.push(text.slice(last));
  return parts.map((p) => p.trim()).filter((p) => p !== "");
}

interface Projection {
  clause: "WITH" | "RETURN";
  depth: number;
  body: string;
  where: string | null;
}

/** The WITH and RETURN clauses of one query part, in order. */
function projections(part: string): Projection[] {
  const toks = words(part);
  const out: Projection[] = [];
  for (let t = 0; t < toks.length; t++) {
    const tok = toks[t];
    const up = tok.word.toUpperCase();
    if (up !== "WITH" && up !== "RETURN") continue;
    // STARTS WITH, ENDS WITH are an operator
    const before = toks[t - 1]?.word.toUpperCase();
    if (up === "WITH" && (before === "STARTS" || before === "ENDS")) continue;
    // The clause runs to the next clause keyword at its own depth, or to the
    // bracket that closes the sub-query it is in.
    let bodyEnd = part.length;
    let whereStart = -1;
    let whereEnd = -1;
    let close = part.length;
    let depth = 0;
    for (let i = tok.end; i < part.length; i++) {
      const ch = part[i];
      if ("([{".includes(ch)) depth += 1;
      else if (")]}".includes(ch)) {
        depth -= 1;
        if (depth < 0) {
          close = i;
          break;
        }
      }
    }
    for (let u = t + 1; u < toks.length; u++) {
      const n = toks[u];
      if (n.start >= close) break;
      if (n.depth !== tok.depth) continue;
      const w = n.word.toUpperCase();
      if (!CLAUSE.test(w)) continue;
      const b = toks[u - 1]?.word.toUpperCase();
      if (w === "WITH" && (b === "STARTS" || b === "ENDS")) continue;
      if (w === "WHERE" && whereStart < 0 && bodyEnd === part.length) {
        bodyEnd = n.start;
        whereStart = n.end;
        continue;
      }
      if (whereStart >= 0 && whereEnd < 0) whereEnd = n.start;
      if (bodyEnd === part.length) bodyEnd = n.start;
      break;
    }
    if (bodyEnd > close) bodyEnd = close;
    if (whereStart >= 0 && whereEnd < 0) whereEnd = close;
    let body = part.slice(tok.end, bodyEnd).trim();
    body = body.replace(/^DISTINCT\b/i, "").trim();
    out.push({
      clause: up as "WITH" | "RETURN",
      depth: tok.depth,
      body,
      where: whereStart >= 0 ? part.slice(whereStart, whereEnd) : null,
    });
  }
  return out;
}

/** `expr AS name`, or the expression as its own column name. */
function itemOf(item: string): { expr: string; alias: string | null } {
  const m = /^([\s\S]*?)\s+AS\s+(`[^`]+`|[A-Za-z_]\w*)\s*$/i.exec(item);
  if (!m) return { expr: item.trim(), alias: null };
  return { expr: m[1].trim(), alias: m[2].replace(/^`|`$/g, "") };
}

const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();

/** The expression without the brackets around all of it. */
function unwrap(expr: string): string {
  let e = expr.trim();
  while (e.startsWith("(") && closing(e, 0) === e.length - 1)
    e = e.slice(1, -1).trim();
  return e;
}

function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if ("([{".includes(text[i])) depth += 1;
    else if (")]}".includes(text[i])) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** The aggregate calls in an expression, each with its argument text. */
function aggregates(
  expr: string,
): Array<{ fn: string; text: string; arg: string }> {
  const out: Array<{ fn: string; text: string; arg: string }> = [];
  for (const m of expr.matchAll(AGGREGATE_CALL)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const end = closing(expr, open);
    if (end < 0) continue;
    out.push({
      fn: m[1].toLowerCase(),
      text: expr.slice(m.index, end + 1),
      arg: expr.slice(open + 1, end),
    });
  }
  return out;
}

/** The variables an expression reads, not properties or functions. */
function variables(expr: string): Set<string> {
  const out = new Set<string>();
  for (const m of expr.matchAll(/(?<![\w.$`])([A-Za-z_]\w*)\b(?!\s*\()/g)) {
    out.add(m[1]);
  }
  for (const m of expr.matchAll(/`([^`]+)`/g)) out.add(m[1]);
  return out;
}

/** A CASE whose every outcome is the number 0 or 1: a count, summed. */
function isZeroOne(arg: string): boolean {
  const a = unwrap(arg);
  if (/^[01]$/.test(a)) return true;
  if (!/^CASE\b[\s\S]*\bEND$/i.test(a)) return false;
  const outcomes = [...a.matchAll(/\b(?:THEN|ELSE)\s+([^\s]+)/gi)].map(
    (m) => m[1],
  );
  return outcomes.length > 0 && outcomes.every((o) => /^[01]$/.test(o));
}

interface Scope {
  taint: Map<string, Taint>;
}

/** What one projected expression is. */
function classify(
  expr: string,
  scope: Scope,
):
  | { kind: "group" }
  | { kind: "count"; key: string }
  | { kind: "derived"; uses: Set<string> }
  | { kind: "list" }
  | { kind: "other"; what: string } {
  const e = unwrap(expr);
  const aggs = aggregates(e);
  const vars = [...variables(e)];
  const tainted = vars.filter((v) => scope.taint.has(v));
  const subquery = COUNT_SUBQUERY.test(e);
  if (aggs.length === 0 && tainted.length === 0 && !subquery)
    return { kind: "group" };

  // size(...) of a collected list counts its members
  const size = /^size\s*\(/i.exec(e);
  if (size && closing(e, size[0].length - 1) === e.length - 1) {
    const inner = classify(e.slice(size[0].length, -1), scope);
    if (inner.kind === "list") return { kind: "count", key: norm(e) };
  }
  // the whole expression is one aggregate call
  if (aggs.length === 1 && norm(aggs[0].text) === norm(e)) {
    const a = aggs[0];
    if (a.fn === "count") return { kind: "count", key: norm(e) };
    if (a.fn === "collect") return { kind: "list" };
    if (a.fn === "sum") {
      const arg = unwrap(a.arg);
      const t = scope.taint.get(arg);
      if (t?.kind === "count" || isZeroOne(arg))
        return { kind: "count", key: norm(e) };
      return { kind: "other", what: `${a.text} adds up values, not persons` };
    }
    return { kind: "other", what: `${a.text} is not a count` };
  }
  // COUNT { ... } as it is
  if (
    aggs.length === 0 &&
    tainted.length === 0 &&
    /^count\s*\{[\s\S]*\}$/i.test(e)
  )
    return { kind: "count", key: norm(e) };
  // a variable as it is
  if (aggs.length === 0 && !subquery && /^`?[A-Za-z_]\w*`?$/.test(e)) {
    const name = e.replace(/`/g, "");
    const t = scope.taint.get(name)!;
    if (t.kind === "count") return { kind: "count", key: name };
    if (t.kind === "derived") return { kind: "derived", uses: t.uses };
    if (t.kind === "list") return { kind: "list" };
    return { kind: "other", what: `${name} is not a count` };
  }
  // computed: from counts only. A size() of a collected list inside the
  // expression is one of those counts.
  const uses = new Set<string>();
  let rest = e;
  for (const m of [...e.matchAll(/(?<![\w.$])size\s*\(/gi)].reverse()) {
    const at = m.index ?? 0;
    const end = closing(e, at + m[0].length - 1);
    if (end < 0) continue;
    if (classify(e.slice(at + m[0].length, end), scope).kind !== "list")
      continue;
    uses.add(norm(e.slice(at, end + 1)));
    rest = rest.slice(0, at) + "0" + rest.slice(end + 1);
  }
  if (rest !== e) return classifyRest(rest, scope, uses);
  // a list made from collected lists only: [p IN a WHERE p IN b]
  if (
    !subquery &&
    aggs.every((a) => a.fn === "collect") &&
    tainted.every((v) => scope.taint.get(v)!.kind === "list")
  )
    return { kind: "list" };
  for (const a of aggs) {
    if (a.fn === "count") uses.add(norm(a.text));
    else if (
      a.fn === "sum" &&
      (scope.taint.get(unwrap(a.arg))?.kind === "count" || isZeroOne(a.arg))
    )
      uses.add(norm(a.text));
    else return { kind: "other", what: `${a.text} is not a count` };
  }
  if (subquery)
    return { kind: "other", what: "a COUNT { } inside an expression" };
  for (const v of tainted) {
    const t = scope.taint.get(v)!;
    if (t.kind === "count") uses.add(v);
    else if (t.kind === "derived") t.uses.forEach((u) => uses.add(u));
    else return { kind: "other", what: `${v} is not a count` };
  }
  return { kind: "derived", uses };
}

/** The computed path of classify() for what is left once size()s are out. */
function classifyRest(
  rest: string,
  scope: Scope,
  uses: Set<string>,
): { kind: "derived"; uses: Set<string> } | { kind: "other"; what: string } {
  for (const a of aggregates(rest)) {
    if (a.fn === "count") uses.add(norm(a.text));
    else if (
      a.fn === "sum" &&
      (scope.taint.get(unwrap(a.arg))?.kind === "count" || isZeroOne(a.arg))
    )
      uses.add(norm(a.text));
    else return { kind: "other", what: `${a.text} is not a count` };
  }
  if (COUNT_SUBQUERY.test(rest))
    return { kind: "other", what: "a COUNT { } inside an expression" };
  for (const v of variables(rest)) {
    const t = scope.taint.get(v);
    if (!t) continue;
    if (t.kind === "count") uses.add(v);
    else if (t.kind === "derived") t.uses.forEach((u) => uses.add(u));
    else return { kind: "other", what: `${v} is not a count` };
  }
  return { kind: "derived", uses };
}

/** The variables bound to persons: `(p:Patient)`, `(op:OMOPPerson)`. */
function personVariables(cypher: string): Set<string> {
  const out = new Set<string>();
  for (const m of cypher.matchAll(
    /\(\s*([A-Za-z_]\w*)\s*:\s*\(?\s*(?:Patient|OMOPPerson)\b/g,
  ))
    out.add(m[1]);
  return out;
}

/** Splits at UNION at depth 0. */
function unionParts(text: string): string[] {
  const toks = words(text).filter(
    (t) => t.depth === 0 && t.word.toUpperCase() === "UNION",
  );
  const parts: string[] = [];
  let last = 0;
  for (const t of toks) {
    parts.push(text.slice(last, t.start));
    const rest = text.slice(t.end);
    const all = /^\s*ALL\b/i.exec(rest);
    last = t.end + (all ? all[0].length : 0);
  }
  parts.push(text.slice(last));
  return parts;
}

function shapeOfPart(part: string, persons: Set<string>): AnswerShape {
  const projs = projections(part);
  const finalIdx = projs
    .map((p) => p.clause === "RETURN" && p.depth === 0)
    .lastIndexOf(true);
  if (finalIdx < 0) return { kind: "rows", derived: [] };
  const scope: Scope = { taint: new Map() };

  for (let i = 0; i < finalIdx; i++) {
    const p = projs[i];
    if (p.body === "*") continue;
    const groups: string[] = [];
    let aggregating = false;
    const named: Array<[string, Taint | null]> = [];
    for (const raw of splitTop(p.body)) {
      const { expr, alias } = itemOf(raw);
      const c = classify(expr, scope);
      const name = alias ?? unwrap(expr);
      if (c.kind === "group") {
        groups.push(unwrap(expr));
        named.push([name, null]);
      } else {
        if (aggregates(expr).length > 0 || COUNT_SUBQUERY.test(expr))
          aggregating = true;
        named.push([
          name,
          c.kind === "count"
            ? { kind: "count" }
            : c.kind === "derived"
              ? { kind: "derived", uses: c.uses }
              : c.kind === "list"
                ? { kind: "list" }
                : { kind: "other" },
        ]);
      }
    }
    // a name set again by this projection loses what it held
    for (const [name, t] of named) {
      if (t) scope.taint.set(name, t);
      else scope.taint.delete(name);
    }
    if (p.where) {
      const read = [...variables(p.where)].filter((v) => scope.taint.has(v));
      const perPerson = groups.some((g) => persons.has(g));
      if (
        (read.length > 0 || aggregates(p.where).length > 0) &&
        aggregating &&
        !perPerson
      )
        return {
          kind: "refused",
          reason: `a WITH compares the count of a group (${
            read.join(", ") || "an aggregate"
          }): the groups that remain say how big they are`,
          derived: [],
        };
    }
  }

  const ret = projs[finalIdx];
  if (ret.body === "*")
    return scope.taint.size > 0
      ? {
          kind: "refused",
          reason: "RETURN * of counted values: name each column",
          derived: [],
        }
      : { kind: "rows", derived: [] };

  const counts = new Map<string, string>(); // key -> column
  const pending: Array<{ column: string; uses: Set<string>; named: boolean }> =
    [];
  let anyCount = false;
  // lists and other values: records, unless they sit next to a count
  let notCount: string | null = null;
  for (const raw of splitTop(ret.body)) {
    const { expr, alias } = itemOf(raw);
    const column = alias ?? expr.trim();
    const c = classify(expr, scope);
    if (c.kind === "group") continue;
    if (c.kind === "list") {
      notCount ??= `column ${column} is a list of what was collected`;
      continue;
    }
    if (c.kind === "other") {
      notCount ??= `column ${column}: ${c.what}`;
      continue;
    }
    if (c.kind === "count") {
      anyCount = true;
      counts.set(c.key, column);
      const bare = unwrap(expr).replace(/`/g, "");
      counts.set(bare, column);
      continue;
    }
    pending.push({ column, uses: c.uses, named: alias !== null });
  }
  // no count, nothing computed from one: records, under the rule for records
  if (!anyCount && pending.length === 0) return { kind: "rows", derived: [] };
  if (notCount)
    return {
      kind: "refused",
      reason: `${notCount}, next to a count; only counts leave a secure processing environment`,
      derived: [],
    };
  for (const d of pending) {
    if (!d.named)
      return {
        kind: "refused",
        reason: `column ${d.column}: a value computed from counts needs a name (AS)`,
        derived: [],
      };
    const missing = [...d.uses].filter((u) => !counts.has(u));
    if (missing.length > 0)
      return {
        kind: "refused",
        reason: `column ${d.column} is computed from ${missing.join(
          ", ",
        )}, which the answer does not return; return each count it uses as a column of its own`,
        derived: [],
      };
  }
  return { kind: "aggregate", derived: pending.map((d) => d.column) };
}

/**
 * The body of the final RETURN of each part of a query (a UNION has several),
 * of text already scrubbed: what reaches the caller. A RETURN inside a
 * CALL { } sub-query feeds the outer query and is not one of them.
 */
export function finalReturnBodies(text: string): string[] {
  return unionParts(text).map((part) => {
    const projs = projections(part);
    const last = projs
      .map((p) => p.clause === "RETURN" && p.depth === 0)
      .lastIndexOf(true);
    return last < 0 ? "" : projs[last].body;
  });
}

export function answerShape(cypher: string): AnswerShape {
  const text = scrub(cypher);
  const persons = personVariables(text);
  const parts = unionParts(text).map((p) => shapeOfPart(p, persons));
  const refused = parts.find((p) => p.kind === "refused");
  if (refused) return refused;
  if (parts.every((p) => p.kind === "aggregate"))
    return {
      kind: "aggregate",
      derived: [...new Set(parts.flatMap((p) => p.derived))],
    };
  if (parts.every((p) => p.kind === "rows"))
    return { kind: "rows", derived: [] };
  return {
    kind: "refused",
    reason: "a UNION of counts and records: ask for one or the other",
    derived: [],
  };
}
