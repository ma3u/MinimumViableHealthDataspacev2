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
 * Whether a query would show who a patient is (#475, #1236).
 *
 * A research question is answered with counts and clinical values, never
 * with names, birth dates, addresses or the id of a record. A count masks
 * small groups but not the key it groups by: `RETURN p.name, count(*)` shows
 * every name with a "<5" beside it. So the key is checked here, before the
 * query runs, wherever a secondary-use query arrives: the coordinator's /nlq
 * (for a caller who does not see patient identity, and for every question
 * asked across SPEs) and /federated/query, and each workspace's gateway.
 *
 * Who counts as a patient:
 *
 * - a variable with the label Patient or OMOPPerson, in a node pattern, in a
 *   label expression (the Art. 71 rewrite's `(p:(Patient)&!OptedOut)`), or
 *   in a predicate (`WHERE p:Patient`);
 * - a variable whose labels are compared with the text "Patient";
 * - the start of a clinical relationship (`(p)-[:HAS_CONDITION]->`), and
 *   both ends of MAPPED_TO, label or not;
 * - with `unlabelledAsPerson`, which the SPE paths set, any node with no
 *   label that is not the end of a clinical relationship: a workspace holds
 *   patients, and `MATCH (n) RETURN n.name` reads them.
 *
 * What gives one away:
 *
 * - a naming property anywhere, a WHERE included (that is a lookup);
 * - the id of the record anywhere (`id(p)`, `elementId(p)`);
 * - a birth or death date, or the node itself, in the final RETURN;
 * - all its properties (`properties(p)`, `p {.*}`).
 *
 * An age computed from the birth date, the year of birth and the gender are
 * fine. Like the rest of this package this reads text, not a parse tree, and
 * errs towards refusing: a false refusal costs a researcher a rephrased
 * question, a false pass names a patient.
 */
import { finalReturnBodies, scrub } from "./answer-shape.js";

/** Who someone is, or which record: never read, not even in a WHERE. */
const NAMING_PROPS =
  "name|given|family|prefix|address|line|city|postalCode|telecom|email|phone|ssn|patientId|personId|resourceId|id|identifier|mrn";
/** Dates that identify when returned, and are fine to compute an age from. */
const DATING_PROPS = "birthDate|deathDate|deceasedDateTime";

/** The relationships from a patient to their records. */
const CLINICAL =
  "HAS_CONDITION|HAS_OBSERVATION|HAS_ENCOUNTER|HAS_MEDICATION|HAS_MEDICATION_REQUEST|HAS_MEDICATION_STATEMENT|HAS_PROCEDURE|HAS_IMMUNIZATION|HAS_DIAGNOSTIC_REPORT|HAS_ALLERGY|HAS_ALLERGY_INTOLERANCE|HAS_CARE_PLAN|HAS_CLAIM|HAS_CONDITION_OCCURRENCE|HAS_MEASUREMENT|HAS_DRUG_EXPOSURE|HAS_VISIT|HAS_VISIT_OCCURRENCE|HAS_PROCEDURE_OCCURRENCE|HAS_OBSERVATION_PERIOD|HAS_DEATH|HAS_RESPONSE|HAS_CONSENT";

const KEYWORDS =
  /^(EXISTS|COUNT|COLLECT|CASE|NOT|AND|OR|XOR|NULL|TRUE|FALSE|DISTINCT|ALL|ANY|NONE|SINGLE|IN|IS)$/i;

const PERSON_LABEL = /^\(?\s*!?\s*(Patient|OMOPPerson)\b/;

const relTypes = (inside: string) =>
  (inside.split(":")[1] ?? "")
    .split("|")
    .map((t) => t.trim().split(/\s|\*/)[0]);

const isClinical = (inside: string) =>
  relTypes(inside).some((t) => new RegExp(`^(${CLINICAL})$`).test(t));
const isMapping = (inside: string) =>
  relTypes(inside).some((t) => t === "MAPPED_TO");

/** The text with every regular-expression character taken literally. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface IdentityOptions {
  /** Treat a node with no label as a possible patient (the SPE paths). */
  unlabelledAsPerson?: boolean;
}

/** The variables that may be patients, read from the query's text. */
export function personVariables(
  cypher: string,
  opts: IdentityOptions = {},
): Set<string> {
  const raw = cypher;
  const text = scrub(cypher);
  const persons = new Set<string>();
  const others = new Set<string>();

  // v:Label in a node pattern or a predicate, with or without brackets
  for (const m of text.matchAll(
    /(?<![\w.$])([A-Za-z_]\w*)\s*:\s*([^\s,){}\]=]+[^,){}\]]*)/g,
  )) {
    if (PERSON_LABEL.test(m[2])) persons.add(m[1]);
    else if (/^\(?\s*[A-Z]/.test(m[2])) others.add(m[1]);
  }
  // 'Patient' IN labels(v), labels(v) CONTAINS ...
  if (/['"](Patient|OMOPPerson)['"]/.test(raw))
    for (const m of text.matchAll(/\blabels\s*\(\s*([A-Za-z_]\w*)\s*\)/gi))
      persons.add(m[1]);
  // (v)-[:HAS_CONDITION]->(c), (c)<-[:HAS_CONDITION]-(v)
  for (const m of text.matchAll(
    /\(\s*([A-Za-z_]\w*)[^()]*\)\s*-\s*\[([^\]]*)\]\s*->\s*\(\s*([A-Za-z_]\w*)?/g,
  )) {
    if (isClinical(m[2]) || isMapping(m[2])) persons.add(m[1]);
    if (m[3] && isMapping(m[2])) persons.add(m[3]);
    else if (m[3] && isClinical(m[2])) others.add(m[3]);
  }
  for (const m of text.matchAll(
    /\(\s*([A-Za-z_]\w*)?[^()]*\)\s*<-\s*\[([^\]]*)\]\s*-\s*\(\s*([A-Za-z_]\w*)/g,
  )) {
    if (isClinical(m[2]) || isMapping(m[2])) persons.add(m[3]);
    if (m[1] && isMapping(m[2])) persons.add(m[1]);
    else if (m[1] && isClinical(m[2])) others.add(m[1]);
  }
  if (opts.unlabelledAsPerson) {
    // (n), (n {key: ...}), a node pattern with no label. Its bracket follows
    // no name (toFloat(n) is a call), and its variable is not a keyword
    // (EXISTS { ... }, COUNT { ... }).
    for (const m of text.matchAll(
      /(?<![\w$])\(\s*([A-Za-z_]\w*)\s*(?=\)|\{\s*[A-Za-z_]\w*\s*:)/g,
    )) {
      const v = m[1];
      // CALL (r) { ... } imports r into a sub-query; it is not a node
      if (/\bCALL\s*$/i.test(text.slice(0, m.index))) continue;
      if (KEYWORDS.test(v) || persons.has(v) || others.has(v)) continue;
      persons.add(v);
    }
  }
  return persons;
}

/**
 * What in the query would show who a patient is, or null. The reason names
 * the variable and what is read.
 */
export function patientIdentityRead(
  cypher: string,
  opts: IdentityOptions = {},
): string | null {
  const text = scrub(cypher);
  const vars = personVariables(cypher, opts);
  const returns = finalReturnBodies(text);
  for (const v of vars) {
    // a name matched [A-Za-z_]\w*, so it holds no pattern character; it is
    // escaped all the same, since it comes from the caller's text
    const name = escapeRegExp(v);
    const at = `(?<![\\w.$])${name}`;
    const naming = new RegExp(`${at}\\s*\\.\\s*(${NAMING_PROPS})\\b`, "i").exec(
      text,
    );
    if (naming) return `${v}.${naming[1]} says who a patient is`;
    if (
      new RegExp(`\\b(?:id|elementId)\\s*\\(\\s*${name}\\s*\\)`, "i").test(text)
    )
      return `the id of ${v}'s record says which patient it is`;
    if (
      new RegExp(`properties\\s*\\(\\s*${name}\\s*\\)|${at}\\s*\\{`, "i").test(
        text,
      )
    )
      return `all of ${v}'s properties`;
    for (const ret of returns) {
      const dating = new RegExp(
        `${at}\\s*\\.\\s*(${DATING_PROPS})\\b`,
        "i",
      ).exec(ret);
      if (dating) return `${v}.${dating[1]} returned as it is`;
      // the whole node: `RETURN p`, `collect(p)`; counting it returns a number
      const bare = ret.replace(
        new RegExp(`count\\s*\\(\\s*(?:DISTINCT\\s+)?${name}\\s*\\)`, "gi"),
        "",
      );
      if (
        new RegExp(`${at}(?![\\w.])`).test(bare) &&
        !new RegExp(`${at}\\s*:`).test(bare)
      )
        return `the node ${v} itself`;
    }
  }
  return null;
}

export function revealsPatientIdentity(
  cypher: string,
  opts: IdentityOptions = {},
): boolean {
  return patientIdentityRead(cypher, opts) !== null;
}
