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
 * What an answer of the question assistant rests on (#1581): for each kind of
 * record the query reads, how recent the hub's records are and how many carry
 * a code; and what the filters left out.
 *
 * The figures describe all records of that kind on the hub, not the rows
 * behind one answer: a query can be written by a model, and nothing in its
 * text says which records it kept.
 */
import neo4j, { type Session } from "neo4j-driver";
import {
  NOT_REALISED_LABEL,
  OPTED_OUT_LABEL,
  OWN_USE_LABEL,
  assistantSession,
  type OptOutScope,
} from "../opt-out.js";
import { readsPersonData } from "@health-dataspace/query-rules";
import { MIN_COHORT_SIZE } from "../config.js";
import { logger } from "../logger.js";

interface RecordKind {
  /** The FHIR label whose status rule applies; an OMOP row has a source. */
  source: string;
  /** When it happened, as Cypher on `n`. */
  date: string;
  /** Whether the record says when it was imported; an OMOP row does not. */
  imported?: true;
  /** Whether it carries a code, as Cypher on `n`; an encounter has none. */
  coded?: string;
}

const code = (property: string) => `coalesce(n.${property}, '') <> ''`;
const concept = (property: string) => `coalesce(n.${property}, 0) <> 0`;

const RECORD_KINDS: Record<string, RecordKind> = {
  Condition: {
    source: "Condition",
    imported: true,
    date: "n.onsetDate",
    coded: code("code"),
  },
  Observation: {
    source: "Observation",
    imported: true,
    date: "coalesce(n.dateTime, n.effectiveDate)",
    coded: code("code"),
  },
  MedicationRequest: {
    source: "MedicationRequest",
    imported: true,
    date: "n.date",
    coded: `(${code("code")} OR ${code("medicationCode")})`,
  },
  Procedure: {
    source: "Procedure",
    imported: true,
    date: "coalesce(n.performedStart, n.date)",
    coded: code("code"),
  },
  Encounter: { source: "Encounter", imported: true, date: "n.date" },
  OMOPConditionOccurrence: {
    source: "Condition",
    date: "n.conditionStartDate",
    coded: concept("conditionConceptId"),
  },
  OMOPMeasurement: {
    source: "Observation",
    date: "n.measurementDate",
    coded: concept("measurementConceptId"),
  },
  OMOPDrugExposure: {
    source: "MedicationRequest",
    date: "n.drugExposureStart",
    coded: concept("drugConceptId"),
  },
  OMOPProcedureOccurrence: {
    source: "Procedure",
    date: "n.procedureDate",
    coded: concept("procedureConceptId"),
  },
  OMOPVisitOccurrence: {
    source: "Encounter",
    date: "n.visitStartDate",
    coded: concept("visitConceptId"),
  },
};

/** A count as an answer shows it: "<5" for one to four. */
type Count = number | string;

export interface RecordBasis {
  kind: string;
  /**
   * The latest month, "2026-12", from which at least k persons have such a
   * record; null when the records do not say. Not the newest date, which is
   * one person's.
   */
  newest: string | null;
  /**
   * The latest day, "2026-12-30", from which at least k persons have a record
   * read from its source (ADR-140); null when that is not known.
   */
  imported: string | null;
  /** Share with a code, rounded down, so 100 means every record. */
  codedPct: number | null;
  /** Set when fewer than this many persons have such a record: no figures. */
  withheldBelow?: number;
}

export type AnswerBasis =
  /** The query reads no patient records. */
  | { scope: "none" }
  /** Asked of the secure processing environments, whose data is their own. */
  | { scope: "workspaces" }
  | {
      scope: "hub";
      records: RecordBasis[];
      leftOut: {
        /** Null when the permit's Art. 71(4) exception includes them. */
        optedOut: Count | null;
        /** App accounts, kept for their owner's use only (ADR-133). */
        ownUse: Count;
        /** Records of events that did not happen (ADR-135). */
        notRealised: Count;
      };
    };

/** The kinds of record a query reads, by the labels outside its strings. */
export function recordKindsIn(cypher: string): string[] {
  const names = new Set(
    cypher
      .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, "")
      .replace(/\/\/[^\n]*/g, "")
      .match(/[A-Za-z_]\w*/g) ?? [],
  );
  return Object.keys(RECORD_KINDS).filter((label) => names.has(label));
}

const toNumber = (v: unknown): number =>
  neo4j.isInt(v) ? (v as neo4j.Integer).toNumber() : Number(v);

const masked = (n: number): Count =>
  n > 0 && n < MIN_COHORT_SIZE ? `<${MIN_COHORT_SIZE}` : n;

async function measure(
  session: Session,
  kind: string,
  scope?: OptOutScope,
): Promise<RecordBasis> {
  const { date, coded, imported } = RECORD_KINDS[kind];
  const person = kind.startsWith("OMOP")
    ? `MATCH (n:${kind}) WITH n, n.personId AS person`
    : `MATCH (p:Patient)-->(n:${kind}) WITH n, elementId(p) AS person`;
  // A date still to come says nothing about how recent the data is.
  const result = await assistantSession(session, scope).run(
    `${person}, left(toString(${date}), 10) AS day, ${
      imported
        ? "left(toString(coalesce(n.lastImportedAt, n.importedAt)), 10)"
        : "null"
    } AS read
     WITH person, count(n) AS records,
          sum(CASE WHEN ${coded ?? "false"} THEN 1 ELSE 0 END) AS coded,
          max(CASE WHEN day <= toString(date()) THEN left(day, 7) END) AS last,
          max(read) AS lastRead
     ORDER BY last DESC
     WITH count(person) AS persons, sum(records) AS records,
          sum(coded) AS coded, collect(last) AS months, collect(lastRead) AS reads
     CALL (reads) { UNWIND reads AS r WITH r ORDER BY r DESC RETURN collect(r) AS days }
     RETURN persons, records, coded, months[$k - 1] AS newest,
            days[$k - 1] AS imported`,
    { k: neo4j.int(MIN_COHORT_SIZE) },
  );
  const row = result.records[0];
  if (toNumber(row.get("persons")) < MIN_COHORT_SIZE)
    return {
      kind,
      newest: null,
      imported: null,
      codedPct: null,
      withheldBelow: MIN_COHORT_SIZE,
    };
  const share =
    (toNumber(row.get("coded")) / toNumber(row.get("records"))) * 100;
  return {
    kind,
    newest: (row.get("newest") as string | null) ?? null,
    imported: (row.get("imported") as string | null) ?? null,
    codedPct: coded ? Math.floor(share * 10) / 10 : null,
  };
}

// Reading every record of a kind takes up to a second on the full graph, and
// the result changes only with an import.
const KEEP_MS = 10 * 60_000;
const kept = new Map<string, { at: number; basis: RecordBasis }>();

/** For tests that change the graph. */
export function forgetBasis(): void {
  kept.clear();
}

async function recordBasis(
  session: Session,
  kind: string,
  scope?: OptOutScope,
): Promise<RecordBasis> {
  const key = `${kind}|${scope?.art71Exception === true}`;
  const known = kept.get(key);
  if (known && Date.now() - known.at < KEEP_MS) return known.basis;
  const basis = await measure(session, kind, scope);
  kept.set(key, { at: Date.now(), basis });
  return basis;
}

/**
 * The basis of one answer, or undefined when it cannot be read: an answer is
 * never withheld because its basis is missing.
 */
export async function answerBasis(
  session: Session,
  cypher: string,
  options: { federated: boolean; scope?: OptOutScope },
): Promise<AnswerBasis | undefined> {
  if (!readsPersonData(cypher)) return { scope: "none" };
  if (options.federated) return { scope: "workspaces" };
  const kinds = recordKindsIn(cypher);
  try {
    const records: RecordBasis[] = [];
    for (const kind of kinds)
      records.push(await recordBasis(session, kind, options.scope));
    // Never kept: a person who opts out is counted with the next answer.
    const sources = [...new Set(kinds.map((k) => RECORD_KINDS[k].source))];
    const left = await session.run(
      `RETURN COUNT { (:Patient&${OPTED_OUT_LABEL}) } AS optedOut,
              COUNT { (:Patient&${OWN_USE_LABEL}) } AS ownUse,
              COUNT { MATCH (n:${NOT_REALISED_LABEL}&!${OPTED_OUT_LABEL}&!${OWN_USE_LABEL})
                      WHERE any(l IN labels(n) WHERE l IN $sources) } AS notRealised`,
      { sources },
    );
    const row = left.records[0];
    return {
      scope: "hub",
      records,
      leftOut: {
        optedOut: options.scope?.art71Exception
          ? null
          : masked(toNumber(row.get("optedOut"))),
        ownUse: masked(toNumber(row.get("ownUse"))),
        notRealised: masked(toNumber(row.get("notRealised"))),
      },
    };
  } catch (err) {
    logger.warn({ err }, "the basis of an answer could not be read");
    return undefined;
  }
}
