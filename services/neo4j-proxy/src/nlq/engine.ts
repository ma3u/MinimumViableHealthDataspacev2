/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import neo4j from "neo4j-driver";
import { type RerankCandidate, type RerankDecision } from "../graphrag.js";
import {
  ANTHROPIC_API_KEY,
  ANTHROPIC_MODEL,
  AZURE_OPENAI_API_KEY,
  AZURE_OPENAI_GPT4O_URL,
  MIN_COHORT_SIZE,
  OLLAMA_MODEL,
  OLLAMA_URL,
  OPENAI_API_KEY,
  OPENAI_MODEL,
} from "../config.js";
import { driver } from "../db.js";
import { logger } from "../logger.js";
import { forAssistant } from "../opt-out.js";

// ---- Phase 5c: Natural Language Query (Text2Cypher) -------------------------

/**
 * Template-based query patterns for common health data questions.
 * Each pattern has a regex matcher, a Cypher template, and a parameter extractor.
 */
/**
 * Knowledge-graph layer identifier. See CLAUDE.md § 5-Layer Neo4j Knowledge Graph
 * for the canonical description. Used by the NLQ handler to show a researcher
 * which layers a given question traverses.
 */
export type GraphLayer = "L1" | "L2" | "L3" | "L4" | "L5";

/**
 * A labelled section of the generated Cypher — the UI renders each section
 * with its own header so the researcher can see what each clause is doing
 * (e.g. "cohort: indication filter", "side-effect projection").
 */
export interface CypherSection {
  label: string;
  cypher: string;
  layer?: GraphLayer;
}

/**
 * The words a pattern captured as a search term, without the punctuation
 * that ends the question. "How prevalent is hypertension?" captured
 * "hypertension?", and no condition's name contains a question mark: the
 * sample question on the query page answered with no rows (2026-12-10).
 */
export function capturedTerm(captured: string | undefined): string {
  const text = (captured || "").trim().replace(/[\s?!.]+$/u, "");
  return oneTerm(text) ?? text;
}

interface QueryTemplate {
  name: string;
  patterns: RegExp[];
  cypher: string;
  extractParams: (
    match: RegExpMatchArray,
    question: string,
  ) => Record<string, any>;
  description: string;
  /**
   * Which of the 5 Neo4j graph layers this template traverses. Surfaced
   * in the UI so the researcher sees the business question mapped to the
   * dataspace's 5-layer model. Order is arbitrary; layers are de-duped.
   */
  graphLayers?: GraphLayer[];
  /**
   * Optional structured breakdown of the Cypher. When set, the UI renders
   * each section with a heading + colour-coded border. When absent, the
   * raw `cypher` string is shown unannotated.
   */
  cypherSections?: CypherSection[];
  /** Asks every SPE, whether or not the caller chose Federated. */
  everySpe?: boolean;
  /**
   * The words this template answers for, besides the ones that say nothing.
   * With any other word in the question the template does not match (#1581).
   * Left out only where the pattern itself reads the whole question.
   */
  answersFor?: RegExp;
  /** The parts of the question the query looks for: each has to be one term. */
  terms?: (match: RegExpMatchArray, question: string) => (string | undefined)[];
  /**
   * The query looks for every other word itself, as $words, in the glossary
   * and in the dataset. For the templates that search the catalogue.
   */
  looksForWords?: true;
}

/**
 * A name in lower case, with a space before every word, to look for a term
 * where a word starts. Looking for the letters anywhere counted prediabetes
 * as diabetes: 73 patients instead of 34 (2026-12-29).
 */
const words = (text: string) =>
  ["(", "[", "-", "/", ","].reduce(
    (cypher, mark) => `replace(${cypher}, '${mark}', ' ')`,
    `' ' + toLower(${text})`,
  );

/**
 * A Patient with a Condition whose name has a word starting with $condition,
 * held directly or through an Encounter (the two paths GET
 * /fhir/Patient/:id/$everything follows). Fixed text: the condition is a
 * parameter.
 */
const CONDITION_NAMED = `${words("coalesce(c.display, c.name, '')")}
                     CONTAINS ${words("$condition")}`;
const HAS_CONDITION_LIKE = `(EXISTS {
               MATCH (p)-[:HAS_CONDITION]->(c:Condition)
               WHERE ${CONDITION_NAMED}
             } OR EXISTS {
               MATCH (p)-[:HAS_ENCOUNTER]->(:Encounter)-[:HAS_CONDITION]->(c:Condition)
               WHERE ${CONDITION_NAMED}
             })`;

/** The same for a prescription and $medication. */
const MEDICATION_NAMED = `${words("coalesce(m.display, '')")}
                     CONTAINS ${words("$medication")}`;
const HAS_MEDICATION_LIKE = `(EXISTS {
               MATCH (p)-[:HAS_MEDICATION|HAS_MEDICATION_REQUEST]->(m:MedicationRequest)
               WHERE ${MEDICATION_NAMED}
             } OR EXISTS {
               MATCH (p)-[:HAS_ENCOUNTER]->(:Encounter)-[:HAS_MEDICATION_REQUEST]->(m:MedicationRequest)
               WHERE ${MEDICATION_NAMED}
             })`;

/**
 * "How many patients" followed by nothing that narrows the question. The
 * words alone matched any sentence, so "How many patients have rheumatoid
 * arthritis?" was answered with the number of all patients.
 */
const ALL_PATIENTS = new RegExp(
  "^\\W*(?:(?:so|please|and|now|tell|show|give|me|us|what|is|are|the|count|total)\\W+)*" +
    "(?:(?:how many|number of|total) (?:(?:unique|distinct|different|synthetic) )?patients|patient count)" +
    "(?:\\W+(?:are|is|there|exist|in|total|overall|altogether|currently|now|available|stored|held|loaded|do|does|we|you|i|have|has|the|this|our|your|database|graph|knowledge|neo4j|dataspace|dataset|data|system|hub))*\\W*$",
  "i",
);

/**
 * One term to count patients by. A question with a second criterion ("...and
 * hypertension", "...over 60", "...treated with") does not match: an answer
 * that drops part of the question is wrong and does not look it.
 */
const ONE_TERM =
  "(?:an? |the )?((?:(?!\\b(?:and|or|but|not?|never|any|without|who|that|which|by|per|treated|taking|takes?|on|for|have|has|had|developed|aged?|over|under|above|below|more|less|least|most|older|younger|since|after|before|between|during|are|is|in(?! situ)|conditions?|diagnos[ei]s|medications?|drugs?|medicines?|prescriptions?|encounters?|visits?|observations?|results?|records?|data|among|amongst|within|than|(?:wo)?m[ae]n|males?|females?|children|adults|elderly|seniors|living|live)\\b|[<>=,]).)+?)" +
  "(?: (?:are there|do we have|in total|overall|in (?:the|this|our) (?:database|graph|knowledge graph|dataspace|dataset|data|system|hub|population|cohort)|(?:among|in) (?:all )?(?:the |our )?patients))?\\s*[?!.]*$";
const ONE_TERM_ONLY = new RegExp(`^\\s*${ONE_TERM}`, "i");

/** The term, if the text is one and nothing narrows it further. */
function oneTerm(text: string): string | null {
  return text.match(ONE_TERM_ONLY)?.[1].trim() ?? null;
}

/** "top 5" or "5 most common": a limit, unlike the number in a condition. */
const LIMIT =
  /\btop (\d+)\b|\b(\d+) (?=(?:most|top|common|frequent|conditions|diseases|medications|drugs|prescriptions)\b)/i;
function limitIn(question: string) {
  const found = question.match(LIMIT);
  return neo4j.int(found ? parseInt(found[1] ?? found[2]) : 10);
}
const HOW_MANY =
  "(?:how many|number of|count(?: of)?(?: all)?(?: the)?) (?:patients|people|persons) ";

/**
 * A patient's conditions, and prescriptions, held directly or through an
 * Encounter, as rows `c` and `m` of each `p`. For counting patients: counting
 * the records counts a patient once per renewal ("Digoxin 0.125 MG Oral
 * Tablet": 187 prescriptions of 3 patients, 2026-12-29).
 */
const CONDITIONS_OF_P = `CALL (p) {
               MATCH (p)-[:HAS_CONDITION]->(c:Condition)
               RETURN c
               UNION
               MATCH (p)-[:HAS_ENCOUNTER]->(:Encounter)-[:HAS_CONDITION]->(c:Condition)
               RETURN c
             }`;
const PRESCRIPTIONS_OF_P = `CALL (p) {
               MATCH (p)-[:HAS_MEDICATION_REQUEST|HAS_MEDICATION]->(m:MedicationRequest)
               RETURN m
               UNION
               MATCH (p)-[:HAS_ENCOUNTER]->(:Encounter)-[:HAS_MEDICATION_REQUEST]->(m:MedicationRequest)
               RETURN m
             }`;

/**
 * The medication's name, and words for the prescriptions that have none. The
 * loader writes an empty display for those and the record's id as the name:
 * the most prescribed medication was "" (3,325 prescriptions, 2026-12-29).
 */
const MEDICATION_NAME = `CASE WHEN m.display = '' THEN '(no name recorded)'
                         ELSE coalesce(m.display, m.name, '(no name recorded)') END`;

/**
 * The patients treated with the drug, or all of them when none was resolved.
 * One text for the pharmacovigilance query, the breakdown the page shows and
 * the data quality of its cohort: the latter two once looked for
 * `HAS_MEDICATION_REQUEST` and `medicationCode` alone, which 16 and 11 of
 * 9,325 prescriptions have. The loader writes `HAS_MEDICATION` and `code`.
 */
const DRUG_COHORT = `CALL {
  WITH allPatients
  UNWIND allPatients AS p
  OPTIONAL MATCH (p)-[:HAS_MEDICATION|HAS_MEDICATION_REQUEST]->(m:MedicationRequest)
  WHERE ($drugCode IS NOT NULL
         AND (m.medicationCode = $drugCode OR m.code = $drugCode))
     OR ($drugText IS NOT NULL
         AND toLower(coalesce(m.display, m.medicationCode, m.code, ''))
             CONTAINS $drugText)
  WITH p, count(m) AS drugHits
  WHERE ($drugCode IS NULL AND $drugText IS NULL)
     OR drugHits > 0
  RETURN collect(DISTINCT p) AS drugCohort
}`;

/** What a question about the catalogue says besides its subject. */
const CATALOGUE_WORDS =
  /^(?:datasets?|studies|study|cohorts?|available|across|hospitals?|clinics?|institutes?|organi[sz]ations?|participants?|offer(?:s|ing|ed)?|publish(?:es|ed|ing)?|requir(?:e|es|ed|ing)|needing|needs?|credentials?|credential-gated|gated|diseases?|disorders?|conditions?|count)$/;

/**
 * For the templates that search the catalogue: the words of the question no
 * matched glossary term covers, and the test that a dataset names each of
 * them. "Datasets about cystic fibrosis" listed every dataset, because the
 * glossary has no such term. A final s is left off both ways.
 */
const OTHER_WORDS = (carried: string) =>
  `WITH ${carried},
           [w IN $words WHERE NOT any(term IN known WHERE term CONTAINS w)] AS others`;
const NAMES_OTHER_WORDS = `all(w IN others WHERE
              toLower(coalesce(d.title, '') + ' ' + coalesce(d.description, '') +
                      ' ' + coalesce(p.name, '')) CONTAINS w)`;

/** Whether a text names a term, where a word starts. A short one ("uti") has
 * to be the whole word: "utilisation" is not a urinary tract infection. */
const NAMES_TERM = (text: string, term: string) =>
  `${text} CONTAINS ' ' + ${term} + CASE WHEN size(${term}) <= 4 THEN ' ' ELSE '' END`;

/**
 * What the question is about, from the glossary: the codes, and every name
 * the glossary has for them. "Diabetes" includes type 2, whose term contains
 * it; "type 2 diabetes" is not all of diabetes. A dataset carries the code of
 * its own disease, so looking for the code of the question alone found no
 * diabetes dataset among 27 (2026-12-31).
 */
const CONCEPTS_ASKED_FOR = `OPTIONAL MATCH (asked:NlqGlossary {kind: 'concept'})
        WHERE ${NAMES_TERM("$text", "asked.term")}
      WITH collect(asked.term) AS known
      OPTIONAL MATCH (kind:NlqGlossary {kind: 'concept'})
        WHERE any(term IN known WHERE ' ' + kind.term CONTAINS ' ' + term
          AND NOT any(longer IN known WHERE longer <> term AND longer CONTAINS term))
      WITH known, collect(DISTINCT kind.code) AS snomedCodes
      OPTIONAL MATCH (name:NlqGlossary {kind: 'concept'})
        WHERE name.code IN snomedCodes
      WITH known, snomedCodes, collect(name.term) AS names`;

/** A dataset about one of them, by its theme, its title or its description. */
const ABOUT_CONCEPT = `(size(snomedCodes) = 0
             OR any(c IN themeCodes WHERE c IN snomedCodes)
             OR any(term IN names WHERE ${NAMES_TERM(
               `${words(
                 "coalesce(d.title, '') + ' ' + coalesce(d.description, '') + ' '",
               )}`,
               "term",
             )}))`;

export const QUERY_TEMPLATES: QueryTemplate[] = [
  // Which SPEs the caller reaches. Answered by every SPE itself, through the
  // federated path (everySpe), so the answer counts what each one holds.
  {
    name: "spe_access",
    patterns: [
      /\b(?:how many|which|what) (?:SPEs?|secure processing environments?)\b/i,
      /\b(?:SPEs?|secure processing environments?)\b.*\baccess\b/i,
      /\baccess\b.*\b(?:SPEs?|secure processing environments?)\b/i,
    ],
    answersFor:
      /^(?:spes?|secure|processing|environments?|access|reach|connected)$/,
    cypher: "MATCH (p:Patient) RETURN count(p) AS patients",
    extractParams: () => ({}),
    description:
      "The secure processing environments you reach, with the patients each holds",
    everySpe: true,
  },
  {
    name: "patient_count",
    patterns: [ALL_PATIENTS],
    cypher: "MATCH (p:Patient) RETURN count(p) AS patientCount",
    extractParams: () => ({}),
    description: "Count total patients in the knowledge graph",
  },
  {
    name: "condition_count",
    patterns: [
      new RegExp(
        HOW_MANY +
          "(?:with|(?:(?:who|that) )?(?:have been diagnosed with|(?:are |were )?diagnosed with|suffer(?:ing)? from|have|had)) (?:a diagnosis of )?" +
          ONE_TERM,
        "i",
      ),
    ],
    answersFor: /^(?:count|diagnos(?:is|ed)|suffer(?:ing)?)$/,
    terms: (match) => [match[1]],
    cypher: `MATCH (p:Patient)
             WITH count(p) AS total
             OPTIONAL MATCH (p:Patient)
             WHERE ${HAS_CONDITION_LIKE}
             RETURN $condition AS condition, count(p) AS patients, total`,
    extractParams: (match) => ({ condition: capturedTerm(match[1]) }),
    description: "How many patients have a condition, by its name",
    graphLayers: ["L3"],
  },
  {
    name: "medication_count",
    patterns: [
      new RegExp(
        HOW_MANY +
          "(?:(?:who|that) )?(?:take|(?:are )?taking|receive|use|(?:are )?on|(?:are |were )?(?:prescribed|given|treated with)) " +
          ONE_TERM,
        "i",
      ),
    ],
    answersFor:
      /^(?:count|takes?|taking|receive|use|prescribed|given|treated)$/,
    terms: (match) => [match[1]],
    cypher: `MATCH (p:Patient)
             WITH count(p) AS total
             OPTIONAL MATCH (p:Patient)
             WHERE ${HAS_MEDICATION_LIKE}
             RETURN $medication AS medication, count(p) AS patients, total`,
    extractParams: (match) => ({ medication: capturedTerm(match[1]) }),
    description: "How many patients were prescribed a medication, by its name",
    graphLayers: ["L3"],
  },
  // A question about the patients with one condition (#1167). Before the
  // templates for all patients: "the most prescribed medications for patients
  // with rheumatoid arthritis" matched top_medications and answered for
  // everyone, and "patients with rheumatoid arthritis by gender" matched
  // condition_prevalence, which looked for a condition named "rheumatoid
  // arthritis by gender" and found none.
  {
    name: "condition_medications",
    patterns: [
      /(?:medications|drugs|prescriptions|medicines)\b.*?\b(?:for|of|in|among|taken by|given to) (?:the )?(?:patients|people|persons) (?:with|who have|diagnosed with) (.+?)\s*\??$/i,
      /(?:patients|people|persons) (?:with|who have) (.+?),? (?:take|are prescribed|receive)\b/i,
    ],
    answersFor:
      /^(?:top|most|common(?:ly)?|frequent(?:ly)?|often|medications?|medicines?|drugs?|prescriptions?|prescribed|taken|takes?|taking|used|given|receiv(?:e|ed|ing)|diagnosed|among)$/,
    terms: (match) => [match[1]],
    cypher: `MATCH (p:Patient)
             WHERE ${HAS_CONDITION_LIKE}
             WITH collect(p) AS cohort
             UNWIND cohort AS p
             ${PRESCRIPTIONS_OF_P}
             RETURN ${MEDICATION_NAME} AS medication,
                    count(DISTINCT p) AS patients, size(cohort) AS cohort
             ORDER BY patients DESC, medication
             LIMIT $limit`,
    extractParams: (match, question) => ({
      condition: capturedTerm(match[1]),
      limit: limitIn(question),
    }),
    description:
      "Most prescribed medications among the patients with a condition, by patients",
    graphLayers: ["L3"],
  },
  {
    name: "condition_by_gender",
    patterns: [
      /(?:patients|people|persons) (?:with|who have|diagnosed with) (.+?),? (?:by|per|grouped by|split by|broken down by) (?:gender|sex)\s*\??$/i,
      /(?:gender|sex) (?:breakdown|distribution|split) (?:of|for|among|in) (?:the )?(?:patients|people|persons) (?:with|who have) (.+?)\s*\??$/i,
    ],
    answersFor:
      /^(?:per|grouped|split|broken|down|breakdown|distribution|gender|sex|diagnosed|among)$/,
    terms: (match) => [match[1]],
    cypher: `MATCH (p:Patient)
             WHERE ${HAS_CONDITION_LIKE}
             RETURN coalesce(p.gender, 'unknown') AS gender, count(p) AS patients
             ORDER BY patients DESC, gender`,
    extractParams: (match) => ({ condition: capturedTerm(match[1]) }),
    description: "The patients with a condition, by gender",
    graphLayers: ["L3"],
  },
  {
    name: "patient_by_gender",
    patterns: [
      /patients by gender/i,
      /gender (?:breakdown|distribution|split)/i,
      /(?:male|female) patients/i,
      /how many patients are (?:fe)?male\s*\??$/i,
    ],
    answersFor:
      /^(?:per|grouped|split|breakdown|distribution|gender|sex|females?|males?)$/,
    cypher: `MATCH (p:Patient)
             RETURN p.gender AS gender, count(p) AS count
             ORDER BY count DESC`,
    extractParams: () => ({}),
    description: "Patient count grouped by gender",
  },
  {
    name: "top_conditions",
    patterns: [
      /(?:top|most common|frequent) (?:\d+ )?conditions/i,
      /what (?:are the |)(?:most common |top |)conditions/i,
      /common diseases/i,
    ],
    answersFor:
      /^(?:top|most|common(?:ly)?|frequent(?:ly)?|often|conditions?|diseases?|diagnos(?:is|es|ed))$/,
    cypher: `MATCH (p:Patient)
             ${CONDITIONS_OF_P}
             RETURN coalesce(c.display, c.name) AS condition,
                    count(DISTINCT p) AS patients
             ORDER BY patients DESC, condition
             LIMIT $limit`,
    extractParams: (_match, question) => ({ limit: limitIn(question) }),
    description: "Most common conditions, by the patients who have them",
  },
  {
    name: "top_medications",
    patterns: [
      /(?:top|most (?:common|prescribed)) (?:\d+ )?(?:medications|drugs|prescriptions)/i,
      /what (?:are |)(?:the )?(?:most )?(?:common |prescribed |)(?:medications|drugs)/i,
    ],
    answersFor:
      /^(?:top|most|common(?:ly)?|frequent(?:ly)?|often|medications?|medicines?|drugs?|prescriptions?|prescribed|taken|takes?|taking|used|given|receiv(?:e|ed|ing))$/,
    cypher: `MATCH (p:Patient)
             ${PRESCRIPTIONS_OF_P}
             RETURN ${MEDICATION_NAME} AS medication,
                    count(DISTINCT p) AS patients
             ORDER BY patients DESC, medication
             LIMIT $limit`,
    extractParams: (_match, question) => ({ limit: limitIn(question) }),
    description: "Most prescribed medications, by the patients who take them",
  },
  {
    name: "patient_journey",
    patterns: [
      /(?:patient|person) (?:journey|timeline|history) (?:for |of )?(.+)/i,
      /show (?:me )?(?:the )?(?:journey|timeline|history) (?:for |of )?(.+)/i,
      /what happened to (.+)/i,
    ],
    answersFor: /^(?:journey|timeline|history|happened)$/,
    // A name, or "patient 17": the query looks for all of it.
    terms: (match) => [match[1]],
    cypher: `MATCH (p:Patient)
             WHERE toLower(p.name) CONTAINS toLower($name) OR p.id = $name
             OPTIONAL MATCH (p)-[:HAS_ENCOUNTER]->(e:Encounter)
             OPTIONAL MATCH (p)-[:HAS_CONDITION]->(c:Condition)
             RETURN p.name AS patient, p.gender AS gender, p.birthDate AS birthDate,
                    collect(DISTINCT {type: 'Encounter', name: e.name, date: e.date}) AS encounters,
                    collect(DISTINCT {type: 'Condition', name: c.name, onset: c.onsetDate}) AS conditions
             LIMIT 1`,
    extractParams: (match) => ({ name: capturedTerm(match[1]) }),
    description: "Patient journey with encounters and conditions",
  },
  {
    name: "condition_prevalence",
    patterns: [
      /(?:prevalence|rate) of (.+)/i,
      /how (?:common|prevalent) is (.+)/i,
      /patients with (.+)/i,
    ],
    answersFor: /^(?:prevalence|prevalent|rate|common)$/,
    terms: (match) => [match[1]],
    // Prevalence is a share of persons. Counting Condition records put a
    // recurring finding above 100 % ("Stress (finding)": 496 records of 124
    // among 162 patients, 306 %) and let a group of 4 patients with 5 records
    // past the minimum cohort size.
    cypher: `MATCH (p:Patient)
             WITH collect(p) AS everyone, count(p) AS total
             UNWIND everyone AS p
             ${CONDITIONS_OF_P}
             WITH total, p, coalesce(c.display, c.name, '') AS condition
             WHERE toLower(condition) CONTAINS toLower($condition)
             WITH total, condition, count(DISTINCT p) AS patients
             RETURN condition, patients, total,
                    round(toFloat(patients) / total * 100, 2) AS prevalencePercent
             ORDER BY patients DESC, condition
             LIMIT 5`,
    extractParams: (match) => ({ condition: capturedTerm(match[1]) }),
    description: "Prevalence of a condition: the share of patients who have it",
  },
  {
    name: "encounters_by_type",
    patterns: [
      /encounters by (?:type|class)/i,
      /(?:type|class)(?:es)? of encounters/i,
      /encounter (?:types|classes)/i,
    ],
    answersFor: /^(?:per|grouped|encounters?|types?|class(?:es)?)$/,
    cypher: `MATCH (e:Encounter)
             RETURN e.class AS encounterClass, count(*) AS count
             ORDER BY count DESC`,
    extractParams: () => ({}),
    description: "Encounters grouped by type/class",
  },
  {
    name: "omop_cohort_stats",
    patterns: [
      /omop (?:cohort |)(?:stats|statistics|overview)/i,
      /research (?:cohort |)(?:overview|stats)/i,
      /secondary use (?:data |)(?:stats|overview)/i,
    ],
    answersFor:
      /^(?:omop|cdm|cohorts?|stats|statistics|research|secondary|use|aggregated?)$/,
    cypher: `MATCH (op:OMOPPerson) WITH count(op) AS persons
             MATCH (ov:OMOPVisitOccurrence) WITH persons, count(ov) AS visits
             MATCH (oc:OMOPConditionOccurrence) WITH persons, visits, count(oc) AS conditions
             MATCH (om:OMOPMeasurement) WITH persons, visits, conditions, count(om) AS measurements
             MATCH (od:OMOPDrugExposure) WITH persons, visits, conditions, measurements, count(od) AS drugs
             RETURN persons, visits, conditions, measurements, drugs`,
    extractParams: () => ({}),
    description: "OMOP CDM aggregate statistics",
  },
  // ── Phase 26d federated-discovery templates ────────────────────────────────
  //
  // These use the :NlqGlossary nodes seeded by neo4j/nlq-glossary.cypher to
  // expand natural-language terms into SNOMED concept IDs + ISO-2 country
  // codes, then filter across the `source: "federated"` HealthDataset rows
  // the catalog-enricher writes. The question text is the only param — the
  // Cypher does the glossary join so new terms are live as soon as ops MERGE
  // them in, without any proxy redeploy.
  {
    name: "federated_dataset_search",
    patterns: [
      // "find/show/list [all] [any words] datasets/studies"
      /(?:find|show|list) (?:all |).*?(?:datasets|studies)/i,
      /datasets (?:across|from|about|in|with)/i,
      /(?:data|studies) (?:available|about|on)/i,
    ],
    answersFor: CATALOGUE_WORDS,
    looksForWords: true,
    cypher: `
      ${CONCEPTS_ASKED_FOR}
      OPTIONAL MATCH (gg:NlqGlossary {kind: 'country'})
        WHERE toLower($question) CONTAINS gg.term
      WITH snomedCodes, names, known, collect(DISTINCT gg.code) AS countries,
           collect(gg.term) AS knownCountries
      OPTIONAL MATCH (gk:NlqGlossary {kind: 'credential'})
        WHERE toLower($question) CONTAINS gk.term
      WITH snomedCodes, names, countries, known, knownCountries,
           collect(DISTINCT gk.code) AS credentials,
           collect(gk.term) AS knownCredentials
      WITH snomedCodes, names, countries, credentials,
           known + knownCountries + knownCredentials AS known
      ${OTHER_WORDS("snomedCodes, names, countries, credentials")}
      MATCH (d:HealthDataset)
      WHERE coalesce(d.source, 'local') IN ['federated', 'local']
      OPTIONAL MATCH (d)-[:HAS_THEME]->(t)
      OPTIONAL MATCH (d)-[:PUBLISHED_BY]->(p:Participant)
      OPTIONAL MATCH (d)-[:GOVERNED_BY]->(pol:OdrlPolicy)
      WITH d, p, pol, snomedCodes, names, countries, credentials, others,
           collect(DISTINCT t.code) AS themeCodes
      WHERE ${ABOUT_CONCEPT}
        AND (size(countries) = 0 OR coalesce(p.country, d.country) IN countries)
        AND (size(credentials) = 0 OR any(c IN credentials
             WHERE toLower(coalesce(pol.json, '')) CONTAINS toLower(c)))
        AND ${NAMES_OTHER_WORDS}
      RETURN d.datasetId     AS datasetId,
             d.title          AS title,
             coalesce(p.name, d.publisherDid, 'unknown') AS publisher,
             coalesce(p.country, d.country)              AS country,
             d.source         AS source,
             themeCodes       AS themeCodes,
             d.lastSeenAt     AS lastSeenAt
      // Not DESC NULLS LAST: that is Cypher 25, and Neo4j 5.26 rejects it with
      // "Invalid input 'NULLS'", so this template failed on every call.
      ORDER BY lastSeenAt IS NULL, lastSeenAt DESC, title
      LIMIT 50
    `,
    extractParams: (_match, question) => ({ question }),
    description:
      "Find datasets across the dataspace — expands NL terms via glossary (diabetes, German hospitals, DataQualityLabelCredential, ...)",
  },
  {
    name: "participant_count_by_theme",
    patterns: [
      /how many (?:hospitals|organi[sz]ations|participants|clinics|institutes) (?:offer|publish|have\b.*\b(?:data|datasets?|studies)\b)/i,
      /who (?:offers|publishes|has) (?:datasets |data |)(?:about|on|for)/i,
      /(?:count|number) of (?:hospitals|organi[sz]ations|participants) (?:with|offering)/i,
    ],
    answersFor: CATALOGUE_WORDS,
    looksForWords: true,
    cypher: `
      ${CONCEPTS_ASKED_FOR}
      ${OTHER_WORDS("snomedCodes, names")}
      MATCH (p:Participant)<-[:PUBLISHED_BY]-(d:HealthDataset)
      OPTIONAL MATCH (d)-[:HAS_THEME]->(t)
      WITH p, d, snomedCodes, names, others, collect(DISTINCT t.code) AS themeCodes
      WHERE ${ABOUT_CONCEPT}
        AND ${NAMES_OTHER_WORDS}
      RETURN p.name            AS participant,
             p.country          AS country,
             p.walletType       AS walletType,
             count(*)           AS matchingDatasets
      ORDER BY matchingDatasets DESC, p.name
    `,
    extractParams: (_match, question) => ({ question }),
    description:
      "Count participants offering datasets matching a theme (e.g. 'how many hospitals offer oncology datasets')",
  },
  {
    name: "dataset_with_credential",
    patterns: [
      // "find/list/show datasets with/requiring/needing [a] credential|cred|DQL|quality label|DataQualityLabel"
      /(?:find|list|show) (?:datasets|data) (?:with|requiring|needing) (?:a |the |)(?:credential|cred|DQL|DataQualityLabel|quality label)/i,
      /datasets? (?:require|with|needing) (?:the |a |)(?:DataQualityLabel|DQL|quality label)/i,
      /(?:credential-gated|credential required) datasets/i,
    ],
    answersFor: CATALOGUE_WORDS,
    looksForWords: true,
    cypher: `
      OPTIONAL MATCH (gk:NlqGlossary {kind: 'credential'})
        WHERE toLower($question) CONTAINS gk.term
      WITH collect(DISTINCT gk.code) AS credentials, collect(gk.term) AS known
      ${OTHER_WORDS("credentials")}
      MATCH (d:HealthDataset)-[:GOVERNED_BY]->(pol:OdrlPolicy)
      OPTIONAL MATCH (d)-[:PUBLISHED_BY]->(p:Participant)
      WITH d, pol, p, credentials, others
      WHERE (size(credentials) = 0
             OR any(c IN credentials
                WHERE toLower(coalesce(pol.json, '')) CONTAINS toLower(c)))
        AND ${NAMES_OTHER_WORDS}
      RETURN d.datasetId AS datasetId,
             d.title      AS title,
             coalesce(p.name, d.publisherDid, 'unknown') AS publisher,
             pol.policyId AS policyId
      ORDER BY d.title
      LIMIT 50
    `,
    extractParams: (_match, question) => ({ question }),
    description:
      "Datasets whose ODRL policy requires a credential (e.g. DataQualityLabelCredential)",
  },
  {
    name: "age_distribution",
    patterns: [
      /age (?:distribution|breakdown|range)/i,
      /(?:patients|people) by age/i,
      /how old are (?:the |)patients/i,
    ],
    answersFor:
      /^(?:per|grouped|age|ages|groups?|ranges?|distribution|breakdown|old)$/,
    cypher: `MATCH (p:Patient)
             WHERE p.birthDate IS NOT NULL AND p.deceased IS NULL
             WITH p, duration.between(date(p.birthDate), date()).years AS age
             WITH CASE
               WHEN age < 18 THEN '0-17'
               WHEN age < 30 THEN '18-29'
               WHEN age < 45 THEN '30-44'
               WHEN age < 60 THEN '45-59'
               WHEN age < 75 THEN '60-74'
               ELSE '75+'
             END AS ageGroup, count(*) AS count
             RETURN ageGroup, count ORDER BY ageGroup`,
    extractParams: () => ({}),
    description: "Patient age distribution in ranges",
  },
  // ── Pharmacovigilance (issue #19) ───────────────────────────────────────────
  //
  // Matches questions of the form:
  //   "Is <side-effect> frequently observed in patients treated with <drug>
  //    diagnosed with <indication>?"
  //
  // The Cypher params (drugCode, drugText, indicationCode, indicationText,
  // sideEffectCode, sideEffectText) are resolved by the handler via
  // resolveAdverseEventContext() using the :NlqGlossary kind:'drug' and
  // kind:'concept' rows — do NOT rely on extractParams here. extractParams
  // returns a stub so the generic handler can still call it; the real
  // resolution happens post-match.
  {
    name: "adverse_event_in_cohort",
    patterns: [
      // "is <X> (frequently|commonly|often) (observed|seen|reported) in patients treated with <Y> diagnosed with <Z>"
      /\bis\s+.+?\s+(?:frequently|commonly|often)?\s*(?:observed|seen|reported|prevalent|common|frequent)\s+in\s+patients\s+(?:treated|being\s+treated)\s+with\s+.+?\s+(?:diagnosed|with\s+diagnosis\s+of|who\s+have)\s+.+/i,
      // "how (often|common|frequent) is <X> in patients treated with <Y> diagnosed with <Z>"
      /\bhow\s+(?:often|common|frequent(?:ly)?)\s+(?:is|are)\s+.+?\s+in\s+patients\s+(?:treated|being\s+treated)\s+with\s+.+?\s+(?:diagnosed|with\s+diagnosis\s+of|who\s+have)\s+.+/i,
      // reordered: "is <X> (common|observed|...) in patients (with diagnosis of|who have) <Z> treated with <Y>"
      /\bis\s+.+?\s+(?:frequently|commonly|often)?\s*(?:observed|seen|reported|prevalent|common|frequent)\s+in\s+patients\s+(?:diagnosed|with\s+diagnosis\s+of|who\s+have)\s+.+?\s+(?:treated|being\s+treated)\s+with\s+.+/i,
      // "side effects of <Y> in <Z>" — lightweight alias
      /\b(?:side\s+effects?|adverse\s+events?)\s+of\s+.+?\s+(?:in|for|among)\s+.+/i,
    ],
    answersFor:
      /^(?:frequent(?:ly)?|common(?:ly)?|often|observed|seen|reported|prevalent|treated|diagnos(?:ed|is)|side|effects?|adverse|events?)$/,
    terms: (_match, question) => {
      const spans = extractAdverseEventSpans(question);
      return [spans.sideEffectText, spans.drugText, spans.indicationText];
    },
    // Two-stage Cypher:
    //  1) resolve cohort: patients with indication ∩ patients treated with drug
    //  2) measure side-effect frequency in that cohort
    // Each role is OPTIONAL. When a role is unresolved (both its code and
    // text params are null), that sub-cohort falls back to "all patients",
    // so partial questions still return meaningful rows. The UI's
    // interpretation panel tells the researcher which terms resolved and
    // which fell back to the full population.
    cypher: `
      MATCH (p:Patient)
      WITH collect(DISTINCT p) AS allPatients, count(DISTINCT p) AS populationSize

      // Sub-cohort: patients with the indication, or all patients if
      // no indication was resolved.
      CALL {
        WITH allPatients
        UNWIND allPatients AS p
        OPTIONAL MATCH (p)-[:HAS_CONDITION]->(c:Condition)
        WHERE ($indicationCode IS NOT NULL AND c.code = $indicationCode)
           OR ($indicationText IS NOT NULL
               AND toLower(coalesce(c.display, c.name, '')) CONTAINS $indicationText)
        WITH p, count(c) AS indicationHits
        WHERE ($indicationCode IS NULL AND $indicationText IS NULL)
           OR indicationHits > 0
        RETURN collect(DISTINCT p) AS indicationCohort
      }

      // Sub-cohort: patients treated with the drug, or all patients if
      // no drug was resolved.
      ${DRUG_COHORT}

      WITH populationSize, indicationCohort, drugCohort,
           [p IN indicationCohort WHERE p IN drugCohort] AS cohort
      WITH populationSize,
           size(indicationCohort) AS indicationCohortSize,
           size(drugCohort)       AS drugCohortSize,
           size(cohort)           AS cohortSize,
           cohort

      // Side-effect measurement inside the cohort. OPTIONAL MATCH + WHERE
      // keeps cohort members with no matching side-effect as (cp, se=null)
      // rows, so we count only the cps for which se actually matched
      // via a CASE-gated count below.
      UNWIND (CASE WHEN size(cohort) = 0 THEN [null] ELSE cohort END) AS cp
      OPTIONAL MATCH (cp)-[:HAS_CONDITION|HAS_OBSERVATION]->(se)
      WHERE cp IS NOT NULL
        AND (($sideEffectCode IS NOT NULL AND se.code = $sideEffectCode)
             OR ($sideEffectText IS NOT NULL
                 AND toLower(coalesce(se.display, se.name, '')) CONTAINS $sideEffectText))
      WITH populationSize, indicationCohortSize, drugCohortSize, cohortSize,
           count(DISTINCT CASE WHEN se IS NOT NULL THEN cp END) AS affected
      RETURN populationSize,
             indicationCohortSize,
             drugCohortSize,
             cohortSize        AS cohortWithIndicationAndDrug,
             affected          AS patientsWithSideEffect,
             CASE WHEN cohortSize > 0
                  THEN round(toFloat(affected) / cohortSize * 100, 2)
                  ELSE 0.0 END AS frequencyPct
    `,
    // Real params are injected by the handler after glossary resolution; this
    // stub only seeds $question for tests that bypass the handler.
    extractParams: (_match, question) => ({
      question,
      drugCode: null,
      drugText: null,
      indicationCode: null,
      indicationText: null,
      sideEffectCode: null,
      sideEffectText: null,
    }),
    description:
      "Pharmacovigilance cohort: side-effect frequency in patients treated with a drug for an indication (issue #19)",
    // L3 FHIR clinical (Patient/Condition/MedicationRequest) + L5 ontology
    // via the glossary-resolved codes; the UI renders this as a layer
    // breadcrumb so the researcher sees which layers answer the question.
    graphLayers: ["L3", "L5"],
    // Structured breakdown so the UI can colour-code each clause.
    cypherSections: [
      {
        label: "Population",
        layer: "L3",
        cypher: `MATCH (p:Patient)
WITH collect(DISTINCT p) AS allPatients, count(DISTINCT p) AS populationSize`,
      },
      {
        label: "Indication sub-cohort (or all patients if unresolved)",
        layer: "L3",
        cypher: `CALL {
  WITH allPatients
  UNWIND allPatients AS p
  OPTIONAL MATCH (p)-[:HAS_CONDITION]->(c:Condition)
  WHERE ($indicationCode IS NOT NULL AND c.code = $indicationCode)
     OR ($indicationText IS NOT NULL
         AND toLower(coalesce(c.display, c.name, '')) CONTAINS $indicationText)
  WITH p, count(c) AS indicationHits
  WHERE ($indicationCode IS NULL AND $indicationText IS NULL)
     OR indicationHits > 0
  RETURN collect(DISTINCT p) AS indicationCohort
}`,
      },
      {
        label: "Drug sub-cohort (or all patients if unresolved)",
        layer: "L3",
        cypher: DRUG_COHORT,
      },
      {
        label: "Cohort intersection",
        layer: "L3",
        cypher: `WITH populationSize, indicationCohort, drugCohort,
     [p IN indicationCohort WHERE p IN drugCohort] AS cohort`,
      },
      {
        label: "Side-effect measurement",
        layer: "L3",
        cypher: `UNWIND (CASE WHEN size(cohort) = 0 THEN [null] ELSE cohort END) AS cp
OPTIONAL MATCH (cp)-[:HAS_CONDITION|HAS_OBSERVATION]->(se)
WHERE cp IS NOT NULL
  AND (($sideEffectCode IS NOT NULL AND se.code = $sideEffectCode)
       OR ($sideEffectText IS NOT NULL
           AND toLower(coalesce(se.display, se.name, '')) CONTAINS $sideEffectText))
WITH cohortSize, count(DISTINCT CASE WHEN se IS NOT NULL THEN cp END) AS affected`,
      },
      {
        label: "Aggregate + frequency",
        cypher: `RETURN populationSize,
       indicationCohortSize,
       drugCohortSize,
       cohortSize        AS cohortWithIndicationAndDrug,
       affected          AS patientsWithSideEffect,
       CASE WHEN cohortSize > 0
            THEN round(toFloat(affected) / cohortSize * 100, 2)
            ELSE 0.0 END AS frequencyPct`,
      },
    ],
  },
];

/**
 * Graph layer metadata — human labels and accent colours for the 5 layers.
 * The UI uses these to render a breadcrumb above the results.
 */
export const GRAPH_LAYER_META: Record<
  GraphLayer,
  { label: string; short: string }
> = {
  L1: { label: "Dataspace Marketplace", short: "DSP" },
  L2: { label: "HealthDCAT-AP Catalog", short: "DCAT-AP" },
  L3: { label: "FHIR R4 Clinical", short: "FHIR" },
  L4: { label: "OMOP CDM Analytics", short: "OMOP" },
  L5: { label: "Biomedical Ontology", short: "Ontology" },
};

/**
 * Graph schema description for LLM context. Every relationship type in it must
 * be one the seeds under neo4j/ write, in the direction they write it: a type
 * nothing writes makes the model generate a query that silently returns no
 * rows (nlq-schema-context.test.ts checks this).
 */
export const GRAPH_SCHEMA_CONTEXT = `
Neo4j Health Knowledge Graph Schema (5 layers):

Layer 1 - DSP Marketplace:
  (:Participant {participantId, name, did, participantType})
  (:DataProduct {productId, title, productType})
  (:Contract {contractId, status, agreementDate, validUntil})
  (:HDABApproval {approvalId, status, ehdsArticle, purpose, legalBasis})
  (:OdrlPolicy {policyId, ehdsPermissions, ehdsProhibitions, temporalLimit})

Layer 2 - HealthDCAT-AP Catalog:
  (:HealthDataset {datasetId, title, description, hdcatapNumberOfRecords, dctTemporalStart, dctTemporalEnd})
  (:Distribution {distributionId, accessURL, mediaType})
  (:Catalog {catalogId, title})

Layer 3 - FHIR R4 Clinical:
  (:Patient {resourceId, name, birthDate, gender, deceased, city, state})
    Only a few records have a country.
    gender is 'female' or 'male', in lower case.
    birthDate can be text: write date(p.birthDate). The age is
    duration.between(date(p.birthDate), date()).years, where date() is today.
  (:Encounter {resourceId, name, date, class, type, status})
  (:Condition {resourceId, code, display, name, onsetDate, status, verificationStatus})
    status is the clinical status ('active', 'resolved'); a few records have it as clinicalStatus.
  (:Observation {resourceId, code, display, value, unit, dateTime, status})
    A few records have the date as effectiveDate: use coalesce(o.dateTime, o.effectiveDate).
  (:MedicationRequest {resourceId, code, display, date, status})
    A few records have the code as medicationCode: use coalesce(m.code, m.medicationCode).
  (:Procedure {resourceId, code, display, performedStart, status})
    A record of an event that did not happen or was not confirmed (refuted, entered in error,
    cancelled, planned, not done) is left out of every pattern that names its label. So always
    write the label, (c:Condition) and never (c), and add no filter of your own for it.
    A record without a status counts. 'stopped' is a past prescription and counts.
    A display is a full clinical name such as 'Asthma (disorder)' or 'lisinopril 10 MG Oral Tablet'.
    Never compare it with =, and never guess a code. Search in lower case:
    toLower(coalesce(c.display, c.name)) CONTAINS 'asthma'.
    Patients without a condition: MATCH (p:Patient) WHERE NOT EXISTS {
    MATCH (p)-[:HAS_CONDITION]->(c:Condition) WHERE toLower(coalesce(c.display, c.name)) CONTAINS 'asthma' }.
    Patients with two conditions: one EXISTS { } for each, joined with AND.
    Older than 18: date(p.birthDate) < date() - duration({years: 18}).

Layer 4 - OMOP CDM Research:
  (:OMOPPerson {personId, yearOfBirth, genderConceptId})
  (:OMOPConditionOccurrence {conditionOccurrenceId, conditionConceptId, conditionSourceValue, conditionStartDate})
    conditionConceptId is the OMOP standard concept id (201826 = type 2 diabetes);
    conditionSourceValue the SNOMED CT code as a string ('44054006').
  (:OMOPMeasurement {measurementId, measurementConceptId, valueAsNumber, unit, measurementDate})
  (:OMOPDrugExposure {drugExposureId, drugConceptId, drugSourceValue, drugExposureStart})
    drugConceptId is the OMOP standard concept id; drugSourceValue the RxCUI as a string.
  (:OMOPProcedureOccurrence {procedureOccurrenceId, procedureConceptId, procedureDate})

Layer 5 - Ontology (the text of a code is display, name or both: use coalesce(x.display, x.name)):
  (:SnomedConcept {conceptId, display, omopConceptId, snomedGps})
  (:LoincCode {loincNumber, display})
  (:ICD10Code {code, display, edition})   edition is 'WHO' or 'CM'.
  (:RxNormConcept {rxcui, display, omopConceptId})
  (:AtcCode {code, display}), (:EdqmDoseForm {code, display}), (:OrphaCode {code, display})
  (:CodeMapping {sourceSystem, sourceCode, targetSystem, targetCode, equivalence})

Who produced a record (Layer 3):
  (:Practitioner {resourceId, name}), (:PractitionerRole {resourceId, iscoCode, iscoDisplay})
  (:CareOrganization {resourceId, name, city, country}), (:Device {resourceId, deviceName, emdnCode})

Key relationships:
  (:Patient)-[:HAS_ENCOUNTER]->(:Encounter)
  (:Patient)-[:HAS_CONDITION]->(:Condition)
  (:Patient)-[:HAS_OBSERVATION]->(:Observation)
  (:Patient)-[:HAS_MEDICATION|HAS_MEDICATION_REQUEST]->(:MedicationRequest)   always match both types
  (:Patient)-[:HAS_PROCEDURE]->(:Procedure)
  (:Condition)-[:CODED_BY]->(:SnomedConcept)
  (:Observation)-[:CODED_BY]->(:LoincCode)
  (:MedicationRequest)-[:CODED_BY]->(:RxNormConcept)
  (:CodeMapping)-[:FROM_CODE]->(:RxNormConcept|SnomedConcept), (:CodeMapping)-[:TO_CODE]->(:AtcCode|EdqmDoseForm|OrphaCode)
  (:RxNormConcept)-[:HAS_DOSE_FORM]->(:RxNormConcept)
  (:Observation|DiagnosticReport|Immunization)-[:PERFORMED_BY]->(:CareOrganization|PractitionerRole)
  (:Observation)-[:MEASURED_BY]->(:Device), (:MedicationRequest)-[:PRESCRIBED_BY]->(:PractitionerRole)
  (:PractitionerRole)-[:PRACTITIONER]->(:Practitioner), (:PractitionerRole)-[:AT_ORGANIZATION]->(:CareOrganization)
  (:Patient)-[:MAPPED_TO]->(:OMOPPerson), (:Encounter)-[:MAPPED_TO]->(:OMOPVisitOccurrence)
  (:Condition)-[:MAPPED_TO]->(:OMOPConditionOccurrence), (:Observation)-[:MAPPED_TO]->(:OMOPMeasurement)
  (:MedicationRequest)-[:MAPPED_TO]->(:OMOPDrugExposure), (:Procedure)-[:MAPPED_TO]->(:OMOPProcedureOccurrence)
  (:OMOPConditionOccurrence)-[:CODED_BY]->(:SnomedConcept)
  (:Participant)-[:OFFERS]->(:DataProduct)-[:GOVERNED_BY]->(:OdrlPolicy)
  (:DataProduct)-[:DESCRIBED_BY]->(:HealthDataset)
  (:Contract)-[:GOVERNS]->(:DataProduct)
  (:Contract)-[:PROVIDER]->(:Participant), (:Contract)-[:CONSUMER]->(:Participant)
  (:HDABApproval)-[:APPROVED]->(:Contract)

Fulltext indexes (use CALL db.index.fulltext.queryNodes):
  clinical_search — Condition.display, Observation.display, MedicationRequest.display, Procedure.display
  catalog_search — HealthDataset.title, HealthDataset.description, DataProduct.name
  ontology_search — SnomedConcept.display, LoincCode.display, ICD10Code.display, RxNormConcept.display
`;

// What the clinical full-text index holds. The search names the labels, so
// forAssistant() narrows a hit like any other pattern.
const CLINICAL = "Condition|Observation|MedicationRequest|Procedure";

// Trailing ?.!,;: off a word. A loop, because /[?.!,;:]+$/ backtracks
// quadratically on a long run of punctuation not at the end (CodeQL
// js/polynomial-redos) and the word comes from the caller's question.
const TRAILING_PUNCTUATION = new Set(["?", ".", "!", ",", ";", ":"]);
function stripTrailingPunctuation(w: string): string {
  let end = w.length;
  while (end > 0 && TRAILING_PUNCTUATION.has(w[end - 1])) end--;
  return w.slice(0, end);
}

/**
 * Words that change no count, wherever they stand in a question a template
 * answers. "by" is one because what follows it has to be answered for itself.
 */
const SAYS_NOTHING =
  /^(?:i|i'd|i'm|like|want|need|know|hello|hi|thanks?|total|overall|altogether|unique|distinct|different|synthetic|by|across|recorded|documented|registered|database|graph|knowledge|system|hub|dataspace|chart|table|overview|summary)$/;

/** The words of a question or a term, as the full-text index splits them. */
function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replaceAll("’", "'")
    .split(/[^\p{L}\p{N}\p{M}.']+/u)
    .map((w) => stripTrailingPunctuation(w).replace(/^[.']+|'s?$/g, ""))
    .filter(Boolean);
}

/**
 * The words of the question the template has no answer for, or null if a term
 * it looks for is more than one ("cough in women"). A template used to match
 * on a few words and drop the rest: "What are the top conditions in women?"
 * was answered for everyone (#1581).
 */
function unansweredWords(
  template: QueryTemplate,
  match: RegExpMatchArray,
  question: string,
): string[] | null {
  if (!template.answersFor) return [];
  let rest = question.toLowerCase();
  for (const term of template.terms?.(match, question) ?? []) {
    if (!term) continue;
    if (template.name !== "patient_journey" && oneTerm(term) === null)
      return null;
    const at = rest.lastIndexOf(term.toLowerCase());
    if (at >= 0) rest = `${rest.slice(0, at)} ${rest.slice(at + term.length)}`;
  }
  return wordsOf(rest.replace(LIMIT, " ")).filter(
    (w) =>
      !FILLER_WORDS.has(w) &&
      !SAYS_NOTHING.test(w) &&
      !template.answersFor!.test(w),
  );
}

/**
 * Match a natural language question against template patterns.
 * Returns the first template that answers the whole question, with its
 * parameters. If none does, the question goes on to full-text search,
 * GraphRAG and the LLM.
 */
export function matchTemplate(
  question: string,
): { template: QueryTemplate; params: Record<string, any> } | null {
  for (const template of QUERY_TEMPLATES) {
    for (const pattern of template.patterns) {
      const match = question.match(pattern);
      if (!match) continue;
      const others = unansweredWords(template, match, question);
      if (!others) continue;
      const params = template.extractParams(match, question);
      if (template.looksForWords) {
        // A negation turns the search round, and a search can only find.
        if (NEGATION.test(question)) continue;
        params.text = ` ${wordsOf(question).join(" ")} `;
        params.words = others.map((w) =>
          w.replace(/(?<=\p{L}{2}[^\P{L}siu])s$/u, ""),
        );
      } else if (others.length > 0) continue;
      return { template, params };
    }
  }
  return null;
}

/**
 * Body limits for the Azure OpenAI chat deployment, gpt-5-mini. A reasoning
 * model answers 400 to `max_tokens` and to any `temperature` but the default,
 * so both calls sent those and got nothing back: the query assistant never
 * reached the LLM on Azure. `max_completion_tokens` also counts the model's
 * reasoning, so it needs room beyond the query itself.
 */
export const AZURE_CHAT_LIMITS = { max_completion_tokens: 4000 } as const;

/** Whether any language model is connected, busy or not. */
export const modelConnected = () =>
  Boolean(
    (AZURE_OPENAI_GPT4O_URL && AZURE_OPENAI_API_KEY) ||
      OPENAI_API_KEY ||
      OLLAMA_URL ||
      ANTHROPIC_API_KEY,
  );

/** Every connected model that could answer is at its limit. */
export class ModelBusyError extends Error {
  constructor(readonly retryAfterSeconds?: number) {
    super("The language model is busy");
  }
}

/** Rate limit, unavailable, and Anthropic's "overloaded". */
const BUSY = new Set([429, 503, 529]);
/** How long a reader waits for a busy model before they are told. */
const LONGEST_WAIT_S = 15;
const DEFAULT_WAIT_S = 2;

/** Retry-After in seconds; undefined if absent or a date. */
function retryAfter(resp: Response): number | undefined {
  const header = resp.headers.get("retry-after");
  const seconds = header === null ? NaN : Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

/**
 * Ask a model for a query, and once more if it is busy and says it will be
 * free soon. The parsed answer, or null if it refused.
 * @throws ModelBusyError if it is still busy
 */
async function askModel(
  name: string,
  url: string,
  init: RequestInit,
): Promise<any> {
  let resp = await fetch(url, init);
  if (BUSY.has(resp.status)) {
    const wait = retryAfter(resp) ?? DEFAULT_WAIT_S;
    if (wait <= LONGEST_WAIT_S) {
      logger.info({ status: resp.status, wait }, `${name} is busy, one retry`);
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      resp = await fetch(url, init);
    }
  }
  if (resp.ok) return resp.json();
  // Status only: the body can echo the prompt, which carries the question.
  logger.warn({ status: resp.status }, `${name} Text2Cypher refused`);
  if (BUSY.has(resp.status)) throw new ModelBusyError(retryAfter(resp));
  return null;
}

/**
 * A query without the semicolon a model may end it with. The driver takes it
 * either way, but the small-group check read "AS patients;" as a column
 * without a name and refused the answer.
 */
export function withoutTerminator(cypher: string): string {
  let query = cypher.trimEnd();
  while (query.endsWith(";")) query = query.slice(0, -1).trimEnd();
  return query;
}

/**
 * Call an LLM to generate Cypher from natural language. Only used when no
 * template matches and an LLM endpoint is configured. The next one is asked
 * if one fails or is busy.
 * @throws ModelBusyError if none answered and one was busy
 */
export async function llmText2Cypher(question: string): Promise<string | null> {
  const systemPrompt = `You are a Cypher query generator for a Neo4j health knowledge graph.
Given a natural language question, generate a READ-ONLY Cypher query.
NEVER generate CREATE, MERGE, DELETE, SET, REMOVE, or DROP statements.
Return ONLY the Cypher query, no explanation or markdown.

${GRAPH_SCHEMA_CONTEXT}`;
  let busy: ModelBusyError | undefined;

  // Azure OpenAI, preferred when configured. The deployment behind
  // AZURE_OPENAI_GPT4O_URL is gpt-5-mini (docs/gotchas.md, 2026-04).
  if (AZURE_OPENAI_GPT4O_URL && AZURE_OPENAI_API_KEY) {
    try {
      const data = await askModel("Azure OpenAI", AZURE_OPENAI_GPT4O_URL, {
        method: "POST",
        headers: {
          "api-key": AZURE_OPENAI_API_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: question },
          ],
          ...AZURE_CHAT_LIMITS,
        }),
      });
      const cypher = data?.choices?.[0]?.message?.content?.trim();
      if (cypher)
        return cypher
          .replace(/```cypher\n?/g, "")
          .replace(/```/g, "")
          .trim();
      if (data)
        logger.warn(
          { finishReason: data.choices?.[0]?.finish_reason },
          "Azure OpenAI Text2Cypher returned no query",
        );
    } catch (err) {
      if (err instanceof ModelBusyError) busy = err;
      else logger.error({ err }, "Azure OpenAI Text2Cypher failed");
    }
  }

  if (OPENAI_API_KEY) {
    try {
      const data = await askModel(
        "OpenAI",
        "https://api.openai.com/v1/chat/completions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${OPENAI_API_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: OPENAI_MODEL,
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: question },
            ],
            temperature: 0,
            max_tokens: 500,
          }),
        },
      );
      const cypher = data?.choices?.[0]?.message?.content?.trim();
      if (cypher)
        return cypher
          .replace(/```cypher\n?/g, "")
          .replace(/```/g, "")
          .trim();
    } catch (err) {
      if (err instanceof ModelBusyError) busy = err;
      else logger.error({ err }, "OpenAI Text2Cypher failed");
    }
  }

  if (OLLAMA_URL) {
    try {
      const data = await askModel("Ollama", `${OLLAMA_URL}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: OLLAMA_MODEL,
          prompt: `${systemPrompt}\n\nQuestion: ${question}\nCypher:`,
          stream: false,
        }),
      });
      const cypher = data?.response?.trim();
      if (cypher)
        return cypher
          .replace(/```cypher\n?/g, "")
          .replace(/```/g, "")
          .trim();
    } catch (err) {
      if (err instanceof ModelBusyError) busy = err;
      else logger.error({ err }, "Ollama Text2Cypher failed");
    }
  }

  if (ANTHROPIC_API_KEY) {
    try {
      const data = await askModel(
        "Anthropic",
        "https://api.anthropic.com/v1/messages",
        {
          method: "POST",
          headers: {
            "x-api-key": ANTHROPIC_API_KEY,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: ANTHROPIC_MODEL,
            max_tokens: 500,
            system: systemPrompt,
            messages: [{ role: "user", content: question }],
          }),
        },
      );
      const cypher = data?.content?.[0]?.text?.trim();
      if (cypher)
        return cypher
          .replace(/```cypher\n?/g, "")
          .replace(/```/g, "")
          .trim();
    } catch (err) {
      if (err instanceof ModelBusyError) busy = err;
      else logger.error({ err }, "Anthropic Text2Cypher failed");
    }
  }

  if (busy) throw busy;
  return null;
}

/* ── ODRL scope type (forwarded from UI auth layer) ──────────── */
export interface OdrlScope {
  participantId: string;
  participantName: string;
  permissions: string[];
  prohibitions: string[];
  accessibleDatasets: string[];
  temporalLimit: string | null;
  policyIds: string[];
  hasActiveContract: boolean;
  hdabApproved: boolean;
  /** An approved permit whose application invoked Art. 71(4) (ADR-062). */
  art71Exception?: boolean;
  /** The valid permits the scope came from (the UI's ScopePermit); the audit records them (#779). */
  permits?: { permitId: string; purpose: string | null }[];
}

/**
 * Check ODRL temporal limits — reject if policy has expired.
 */
export function checkOdrlTemporal(scope: OdrlScope): string | null {
  if (scope.temporalLimit) {
    const limit = new Date(scope.temporalLimit);
    if (limit < new Date()) {
      return `ODRL temporal limit expired: ${scope.temporalLimit}`;
    }
  }
  return null;
}

/**
 * Check ODRL re-identification prohibition.
 * Returns true if the query appears to attempt re-identification.
 */
export function checkReIdentification(
  cypher: string,
  scope: OdrlScope,
): boolean {
  if (!scope.prohibitions.includes("re_identification")) return false;
  // Heuristic: queries selecting patient name + birthDate + city together
  const upper = cypher.toUpperCase();
  const hasName = upper.includes(".NAME") || upper.includes(".PATIENTID");
  const hasBirth =
    upper.includes(".BIRTHDATE") || upper.includes(".YEAROFBIRTH");
  const hasGeo =
    upper.includes(".CITY") ||
    upper.includes(".COUNTRY") ||
    upper.includes(".ADDRESS");
  return hasName && hasBirth && hasGeo;
}

/**
 * Whether a query would show who a patient is (#475): the rule is in
 * packages/query-rules/src/patient-identity.ts, so /federated/query and each
 * workspace's gateway apply the same one (#1236).
 */
export { revealsPatientIdentity } from "@health-dataspace/query-rules";

/**
 * Words that name the dataspace and governance layer: contracts, permits,
 * approvals, policies, participants and what they offer. No fulltext index
 * holds that layer (clinical_search, catalog_search and ontology_search hold
 * clinical displays, dataset titles and codes), so a fuzzy match answers with
 * something else entirely: "contracts~1" is "Contact dermatitis", and
 * "Which contracts govern which offerings, and who consumes each one?" came
 * back as a list of skin conditions before the LLM was asked. A question
 * that names this layer skips fulltext and goes on to GraphRAG and the LLM,
 * which read the schema.
 */
const GOVERNANCE_TERM =
  /\b(?:contracts?|agreements?|approvals?|permits?|consumers?|consum(?:e|es|ed|ing)|negotiations?|negotiat(?:e|es|ed|ing)|transfers?|polic(?:y|ies)|odrl|hdabs?|access bod(?:y|ies)|participants?|offerings?|data ?products?|access applications?|connectors?|dataspaces?)\b/i;

export function asksAboutGovernance(question: string): boolean {
  return GOVERNANCE_TERM.test(question);
}

/**
 * Words that say nothing about which records are meant, so the search may
 * leave them out. Every other word has to be found in the record (#1581).
 * A word belongs here only if the answer stays the same without it: "older",
 * "women", "average", "most", "per" and "2024" do not. Nor does a word that
 * names what is measured: "total cholesterol", "platelet count".
 */
const FILLER_WORDS = new Set(
  (
    "a an the this that these those is are was were be been being am " +
    "have has had having do does did can could may might shall should will would " +
    "what which who whom how many much there " +
    "and or of in on at to by with from for about into as it its " +
    "me my we you your our they them their " +
    "show give get tell see find list search look please " +
    "all any some number " +
    "patient patients person persons people individual individuals " +
    "data record records result results case cases"
  ).split(" "),
);

/**
 * A negation turns the question round, and a search can only find: "Patients
 * without cough" was answered with the patients who have one.
 */
const NEGATION =
  /\b(?:no|not|never|none|neither|nor|without|except|excluding|lack(?:s|ing)?|cannot)\b|n['’]t\b/i;

/** Words that say what kind of record is asked for, by label. */
const KIND_WORDS: [label: string, words: RegExp][] = [
  ["Condition", /^(?:conditions?|diagnos(?:is|es|ed)|suffer(?:s|ing)?)$/],
  [
    "MedicationRequest",
    /^(?:medications?|medicines?|drugs|prescriptions?|prescribed|takes?|taking|taken)$/,
  ],
  ["Observation", /^(?:observations?|measurements?)$/],
  ["Procedure", /^(?:procedures?|underwent|undergone)$/],
  ["HealthDataset", /^datasets?$/],
];

/**
 * What the full-text search has to find to answer the whole question: one
 * Lucene term that requires every word, and the kind of record asked for.
 * Null if a search cannot answer it.
 */
export function wholeQuestionSearch(
  question: string,
): { term: string; kind?: string; counts: boolean } | null {
  if (NEGATION.test(question)) return null;
  // Split as the index does, so "beta-blocker" is two words. Only letters,
  // digits, dots and apostrophes are left, none of them Lucene syntax.
  const words = wordsOf(question.replace(/^\s*count\b/i, "")).filter(
    (w, i, all) =>
      // "Hepatitis A": an article does not end a question.
      !FILLER_WORDS.has(w) || (w === "a" && i === all.length - 1),
  );

  const kinds = new Set<string>();
  const required: string[] = [];
  for (const word of words) {
    const kind = KIND_WORDS.find(([, pattern]) => pattern.test(word));
    if (kind) kinds.add(kind[0]);
    else required.push(word);
  }
  if (required.length === 0 || kinds.size > 1) return null;

  return {
    // A typo is forgiven in a word of five letters or more, and only one:
    // Lucene's default of two edits makes a short word match almost anything
    // ("access~" is "abscess"). A word of up to three letters or with a digit
    // must be the word itself: "men*" is "meningitis" and "1*" is "10 MG".
    term: required
      .map((w) => {
        if (w.length <= 3 || /\p{N}/u.test(w)) return `+${w}`;
        return w.length >= 5 ? `+(${w}* ${w}~1)` : `+${w}*`;
      })
      .join(" "),
    kind: [...kinds][0],
    counts: /\bhow many\b|\bnumber of\b|^\s*count\b/i.test(question),
  };
}

/**
 * Full-text search, tier 2 of the NLQ chain, between template and GraphRAG.
 * Searches the native indexes clinical_search, catalog_search and
 * ontology_search.
 *
 * It answers the whole question or none of it (#1581). It used to look for
 * any word and drop the rest, so "How many women with cough are older than
 * 60?" got the number of all patients with cough. Now a record has to match
 * every word that is not filler; if none does, the question goes on to
 * GraphRAG and the LLM, which read all of it.
 */
export async function fulltextSearch(
  question: string,
): Promise<{ cypher: string; params: Record<string, any> } | null> {
  if (!driver) return null;
  if (asksAboutGovernance(question)) return null;
  const search = wholeQuestionSearch(question);
  if (!search) return null;
  const { term, kind } = search;

  const session = driver.session({ database: "neo4j" });
  try {
    // Try each fulltext index in priority order
    const clinical = kind && kind !== "HealthDataset" ? kind : CLINICAL;
    const indexes = [
      {
        name: "clinical_search",
        query: `CALL db.index.fulltext.queryNodes('clinical_search', $term)
                YIELD node, score WHERE score > 0.5
                MATCH (node:${clinical})
                WITH labels(node)[0] AS label, node, score
                RETURN label, coalesce(node.display, node.name, node.code) AS name,
                       node.code AS code, score
                ORDER BY score DESC LIMIT 10`,
      },
      {
        name: "catalog_search",
        query: `CALL db.index.fulltext.queryNodes('catalog_search', $term)
                YIELD node, score WHERE score > 0.5
                WITH labels(node)[0] AS label, node, score
                RETURN label, coalesce(node.title, node.name) AS name,
                       node.description AS description, score
                ORDER BY score DESC LIMIT 10`,
      },
      {
        name: "ontology_search",
        query: `CALL db.index.fulltext.queryNodes('ontology_search', $term)
                YIELD node, score WHERE score > 0.5
                WITH labels(node)[0] AS label, node, score
                RETURN label, coalesce(node.display, node.name) AS name, score
                ORDER BY score DESC LIMIT 10`,
      },
    ].filter(({ name }) =>
      kind === "HealthDataset"
        ? name === "catalog_search"
        : !kind || name === "clinical_search",
    );

    for (const idx of indexes) {
      try {
        // nosemgrep: cypher-built-from-request-input -- fixed full-text query; the term is a parameter
        const result = await session.run(forAssistant(idx.query), {
          term,
        });
        if (result.records.length > 0) {
          const topLabel = result.records[0].get("label");
          // Only diagnoses are counted by patient below. A list of records
          // does not answer "how many".
          if (search.counts && topLabel !== "Condition") return null;

          // Build a context-expanding query based on what was found
          if (topLabel === "Condition") {
            // Fall back to a SnomedConcept lookup by conceptId / code when
            // the CODED_BY edge is missing in the synthetic seed data
            // (issue #19 — `snomedTerm` column was empty in the screenshot).
            // Same trick for ICD-10 via the :ICD10Code label.
            return {
              cypher: `CALL db.index.fulltext.queryNodes('clinical_search', $term)
                       YIELD node AS c, score WHERE score > 0.5
                       MATCH (p:Patient)-[:HAS_CONDITION]->(c:Condition)
                       OPTIONAL MATCH (c)-[:CODED_BY]->(s:SnomedConcept)
                       OPTIONAL MATCH (sByCode:SnomedConcept)
                         WHERE s IS NULL AND sByCode.conceptId = c.code
                       OPTIONAL MATCH (c)-[:CODED_BY]->(i:ICD10Code)
                       OPTIONAL MATCH (iByCode:ICD10Code)
                         WHERE i IS NULL AND iByCode.code = c.code
                       RETURN coalesce(c.display, c.name) AS condition,
                              c.code                       AS code,
                              count(DISTINCT p)            AS patients,
                              coalesce(s.display, sByCode.display)  AS snomedTerm,
                              coalesce(i.code, iByCode.code)        AS icd10,
                              score
                       ORDER BY score DESC LIMIT 10`,
              params: { term },
            };
          } else if (
            topLabel === "Observation" ||
            topLabel === "MedicationRequest" ||
            topLabel === "Procedure"
          ) {
            return {
              cypher: `CALL db.index.fulltext.queryNodes('clinical_search', $term)
                       YIELD node, score WHERE score > 0.5
                       MATCH (node:${clinical})
                       WITH node, score, labels(node)[0] AS label
                       RETURN label AS resourceType, coalesce(node.display, node.name) AS name,
                              node.code AS code, score
                       ORDER BY score DESC LIMIT 10`,
              params: { term },
            };
          } else if (
            topLabel === "HealthDataset" ||
            topLabel === "DataProduct"
          ) {
            return {
              cypher: `CALL db.index.fulltext.queryNodes('catalog_search', $term)
                       YIELD node, score WHERE score > 0.5
                       WITH node, score, labels(node)[0] AS label
                       RETURN label AS resourceType, coalesce(node.title, node.name) AS name,
                              node.description AS description, score
                       ORDER BY score DESC LIMIT 10`,
              params: { term },
            };
          } else {
            // Ontology or generic match
            return {
              cypher: `CALL db.index.fulltext.queryNodes('ontology_search', $term)
                       YIELD node, score WHERE score > 0.5
                       WITH node, score, labels(node)[0] AS label
                       RETURN label AS resourceType, coalesce(node.display, node.name) AS name, score
                       ORDER BY score DESC LIMIT 10`,
              params: { term },
            };
          }
        }
      } catch {
        // Index might not exist yet — continue to next
        continue;
      }
    }

    return null;
  } catch (err) {
    logger.error({ err }, "Fulltext search error");
    return null;
  } finally {
    await session.close();
  }
}

/**
 * GraphRAG search — vector similarity search + graph context expansion.
 * Requires vector indexes on HealthDataset, Condition, SnomedConcept.
 * Returns a Cypher query + params if a relevant match is found.
 */
async function graphRagSearch(
  question: string,
): Promise<{ cypher: string; params: Record<string, any> } | null> {
  // GraphRAG requires embeddings. Check if vector indexes exist.
  if (!driver) return null;

  const session = driver.session({ database: "neo4j" });
  try {
    // Check if any vector index exists
    const indexResult = await session.run(
      `SHOW INDEXES WHERE type = 'VECTOR' RETURN name LIMIT 1`,
    );
    if (indexResult.records.length === 0) return null;

    // Generate embedding for the question (requires Ollama or OpenAI)
    const embedding = await generateEmbedding(question);
    if (!embedding) return null;

    // Search across all 3 vector indexes: condition, healthdataset, snomed
    const vectorIndexes = [
      {
        name: "condition_embedding",
        expandCypher: (ids: string[]) =>
          `MATCH (c:Condition) WHERE elementId(c) IN $nodeIds
           MATCH (p:Patient)-[:HAS_CONDITION]->(c)
           OPTIONAL MATCH (c)-[:CODED_BY]->(s:SnomedConcept)
           OPTIONAL MATCH (p)-[:HAS_OBSERVATION]->(o:Observation)
           RETURN coalesce(c.display, c.name) AS match, 'Condition' AS type,
                  count(DISTINCT p) AS patients, s.display AS snomedTerm,
                  collect(DISTINCT o.display)[0..5] AS relatedObservations
           ORDER BY patients DESC LIMIT 10`,
      },
      {
        name: "healthdataset_embedding",
        expandCypher: (ids: string[]) =>
          `MATCH (d:HealthDataset) WHERE elementId(d) IN $nodeIds
           OPTIONAL MATCH (d)<-[:CONTAINS]-(cat:Catalog)
           OPTIONAL MATCH (d)-[:HAS_DISTRIBUTION]->(dist:Distribution)
           RETURN d.title AS match, 'HealthDataset' AS type,
                  d.description AS description, cat.name AS catalog,
                  collect(DISTINCT dist.format) AS formats
           LIMIT 10`,
      },
      {
        name: "snomed_embedding",
        expandCypher: (ids: string[]) =>
          `MATCH (s:SnomedConcept) WHERE elementId(s) IN $nodeIds
           OPTIONAL MATCH (c:Condition)-[:CODED_BY]->(s)
           OPTIONAL MATCH (p:Patient)-[:HAS_CONDITION]->(c)
           RETURN s.display AS match, 'SnomedConcept' AS type,
                  s.conceptId AS code, count(DISTINCT p) AS patients
           ORDER BY patients DESC LIMIT 10`,
      },
    ];

    for (const idx of vectorIndexes) {
      try {
        const result = await session.run(
          `CALL db.index.vector.queryNodes($indexName, 5, $embedding)
           YIELD node, score WHERE score > 0.5
           RETURN elementId(node) AS nodeId, score
           ORDER BY score DESC LIMIT 5`,
          { indexName: idx.name, embedding },
        );

        if (result.records.length > 0) {
          const nodeIds = result.records.map((r) => r.get("nodeId"));
          return {
            cypher: idx.expandCypher(nodeIds),
            params: { nodeIds },
          };
        }
      } catch {
        // Vector index might not exist — continue to next
        continue;
      }
    }

    return null;
  } catch (err) {
    logger.error({ err }, "GraphRAG search error");
    return null;
  } finally {
    await session.close();
  }
}

/**
 * Generate an embedding vector for a text string.
 * Uses Azure OpenAI, Ollama (nomic-embed-text), or OpenAI (text-embedding-3-small).
 */
export async function generateEmbedding(
  text: string,
): Promise<number[] | null> {
  const AZURE_EMBEDDINGS_URL = process.env.AZURE_OPENAI_EMBEDDINGS_URL;
  if (AZURE_EMBEDDINGS_URL && AZURE_OPENAI_API_KEY) {
    try {
      const resp = await fetch(AZURE_EMBEDDINGS_URL, {
        method: "POST",
        headers: {
          "api-key": AZURE_OPENAI_API_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ input: text }),
      });
      const data = (await resp.json()) as any;
      return data.data?.[0]?.embedding ?? null;
    } catch (err) {
      logger.error({ err }, "Azure OpenAI embedding error");
    }
  }

  if (OLLAMA_URL) {
    try {
      const resp = await fetch(`${OLLAMA_URL}/api/embeddings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "nomic-embed-text", prompt: text }),
      });
      const data = (await resp.json()) as any;
      return data.embedding ?? null;
    } catch (err) {
      logger.error({ err }, "Ollama embedding error");
    }
  }

  if (OPENAI_API_KEY) {
    try {
      const resp = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${OPENAI_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "text-embedding-3-small",
          input: text,
          dimensions: 384,
        }),
      });
      const data = (await resp.json()) as any;
      return data.data?.[0]?.embedding ?? null;
    } catch (err) {
      logger.error({ err }, "OpenAI embedding error");
    }
  }

  return null;
}

/**
 * Phase 25e (Issue #13) — GraphRAG rerank via gpt-5-mini (or any chat model
 * deployed behind AZURE_OPENAI_GPT4O_URL). Returns { topNodeIds, cypher } or
 * null if the endpoint is not configured. The model is instructed to return
 * READ-ONLY Cypher that references `$topIds` as the parameter name for the
 * selected element ids, so the caller can bind them safely.
 */
export async function graphRagRerank(
  question: string,
  candidates: RerankCandidate[],
): Promise<RerankDecision | null> {
  if (!AZURE_OPENAI_GPT4O_URL || !AZURE_OPENAI_API_KEY) return null;

  const candidateBlock = candidates
    .slice(0, 20)
    .map(
      (c, i) =>
        `${i + 1}. [${c.label}] id=${c.nodeId} score=${c.score.toFixed(3)} :: ${
          c.text
        }`,
    )
    .join("\n");

  const systemPrompt = `You rerank Neo4j graph nodes for a health-data dataspace.
Pick the 3-5 most relevant candidates for the user's question and write a READ-ONLY
Cypher query that (a) returns those candidates with their key properties and
(b) expands 1 hop of context. The parameter name MUST be $topIds (list of elementId
strings). Forbidden keywords: CREATE, MERGE, DELETE, SET, REMOVE, DROP, CALL { ...
any write }. Return ONLY valid JSON of the form:
{"topNodeIds": ["<elementId>", ...], "cypher": "MATCH (n) WHERE elementId(n) IN $topIds ..."}`;

  try {
    const resp = await fetch(AZURE_OPENAI_GPT4O_URL, {
      method: "POST",
      headers: {
        "api-key": AZURE_OPENAI_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: `Question: ${question}\n\nCandidates:\n${candidateBlock}`,
          },
        ],
        ...AZURE_CHAT_LIMITS,
        response_format: { type: "json_object" },
      }),
    });
    if (!resp.ok) {
      // Status only: the body can echo the prompt, which carries the question.
      logger.warn({ status: resp.status }, "rerank request failed");
      return null;
    }
    const body = (await resp.json()) as {
      choices?: [{ message: { content: string } }];
    };
    const raw = body.choices?.[0]?.message?.content;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RerankDecision;
    if (!Array.isArray(parsed.topNodeIds) || typeof parsed.cypher !== "string")
      return null;
    return parsed;
  } catch (err) {
    logger.warn({ err }, "rerank error");
    return null;
  }
}

/* ── Pharmacovigilance role resolver (issue #19) ─────────────────────────────
 *
 * Parses a pharmacovigilance-shaped question into three semantic roles
 * (drug / indication / side-effect) and resolves each to a NlqGlossary row
 * when one matches. Returns both the raw text spans AND the resolved codes
 * so the NLQ response can render a "how we interpreted your question" panel.
 *
 * Heuristic: regex captures the free-text span for each role, then the
 * longest matching glossary term of the expected kind wins. This keeps
 * things deterministic without an LLM.
 */
interface PharmaRole {
  term: string;
  code: string;
  system: string;
  display: string;
  generic?: string;
  icd10?: string;
}

export interface AdverseEventContext {
  drug?: PharmaRole;
  indication?: PharmaRole;
  sideEffect?: PharmaRole;
  raw: {
    drugText?: string;
    indicationText?: string;
    sideEffectText?: string;
  };
}

function extractAdverseEventSpans(
  question: string,
): AdverseEventContext["raw"] {
  const q = question.toLowerCase();
  // side-effect: between "is|are|how ..." and "observed|reported|seen|..."
  // or, in "how common is cough in patients ...", "in patients"
  const seMatch = q.match(
    /\b(?:is|are)\s+([a-z][a-z0-9\s-]{1,40}?)\s+(?:frequently\s+|commonly\s+|often\s+)?(?:observed|seen|reported|prevalent|common|frequent|in\s+patients)\b/,
  );
  // drug: after "treated with" up to comma/diagnosed/who/end
  const drugMatch = q.match(
    /treated\s+with\s+([a-z0-9][a-z0-9\s-]{0,40}?)(?:\s*,|\s+diagnosed|\s+who\s+have|\s+with\s+diagnosis|\s*\?|\s*$)/,
  );
  // indication: after "diagnosed with|with diagnosis of|who have" up to end/comma
  const indMatch = q.match(
    /(?:diagnosed\s+with|with\s+diagnosis\s+of|who\s+have)\s+([a-z0-9][a-z0-9\s-]{0,40}?)(?:\s*\?|\s*$|\s*,|\s+treated)/,
  );
  return {
    sideEffectText: seMatch?.[1]?.trim(),
    drugText: drugMatch?.[1]?.trim(),
    indicationText: indMatch?.[1]?.trim(),
  };
}

export async function resolveAdverseEventContext(
  question: string,
  session: ReturnType<NonNullable<typeof driver>["session"]>,
): Promise<AdverseEventContext> {
  const raw = extractAdverseEventSpans(question);

  // Fetch all drug + concept glossary rows in one round-trip (small set ≤100)
  const glossaryResult = await session.run(
    `MATCH (g:NlqGlossary)
     WHERE g.kind IN ['drug', 'concept']
     RETURN g.kind AS kind, g.term AS term, g.code AS code,
            coalesce(g.system, 'snomed') AS system,
            coalesce(g.display, g.term) AS display,
            g.generic AS generic, g.icd10 AS icd10
     ORDER BY size(g.term) DESC`,
  );
  const glossary = glossaryResult.records.map((r) => ({
    kind: r.get("kind") as string,
    term: r.get("term") as string,
    code: r.get("code") as string,
    system: r.get("system") as string,
    display: r.get("display") as string,
    generic: (r.get("generic") as string | null) ?? undefined,
    icd10: (r.get("icd10") as string | null) ?? undefined,
  }));

  const pickLongest = (
    text: string | undefined,
    wantedKind: "drug" | "concept",
  ): PharmaRole | undefined => {
    if (!text) return undefined;
    const lower = text.toLowerCase();
    // glossary is already sorted by term length desc → first hit wins
    const hit = glossary.find(
      (g) => g.kind === wantedKind && lower.includes(g.term),
    );
    return hit
      ? {
          term: hit.term,
          code: hit.code,
          system: hit.system,
          display: hit.display,
          generic: hit.generic,
          icd10: hit.icd10,
        }
      : undefined;
  };

  return {
    drug: pickLongest(raw.drugText, "drug"),
    indication: pickLongest(raw.indicationText, "concept"),
    sideEffect: pickLongest(raw.sideEffectText, "concept"),
    raw,
  };
}

interface CohortFilterParams {
  drugCode?: string | null;
  drugText?: string | null;
  indicationCode?: string | null;
  indicationText?: string | null;
}

interface DataQualityResult {
  // Global (whole graph) coverage
  snomedCoveragePct: number;
  rxnormCoveragePct: number;
  totalConditions: number;
  totalMedicationRequests: number;
  // Cohort-scoped coverage (null when no cohort filter was supplied)
  cohortSize?: number;
  cohortConditions?: number;
  cohortMedicationRequests?: number;
  cohortSnomedCoveragePct?: number;
  cohortRxnormCoveragePct?: number;
  /**
   * Set in place of every cohort figure when the cohort, or the records
   * counted for it, number fewer than this (k-anonymity).
   */
  cohortWithheldBelow?: number;
}

export async function computeCohortDataQuality(
  session: ReturnType<NonNullable<typeof driver>["session"]>,
  cohort?: CohortFilterParams,
): Promise<DataQualityResult | null> {
  try {
    // Global coverage first — always computed.
    const globalResult = await session.run(`
      MATCH (c:Condition)
      OPTIONAL MATCH (c)-[:CODED_BY]->(s:SnomedConcept)
      WITH count(DISTINCT c) AS totalConditions,
           count(DISTINCT CASE WHEN s IS NOT NULL THEN c END) AS codedConditions
      MATCH (m:MedicationRequest)
      OPTIONAL MATCH (m)-[:CODED_BY]->(rx:RxNormConcept)
      WITH totalConditions, codedConditions,
           count(DISTINCT m) AS totalMeds,
           count(DISTINCT CASE WHEN rx IS NOT NULL THEN m END) AS codedMeds
      RETURN totalConditions, codedConditions, totalMeds, codedMeds,
             CASE WHEN totalConditions > 0
                  THEN round(toFloat(codedConditions) / totalConditions * 100, 1)
                  ELSE 0.0 END AS snomedCoveragePct,
             CASE WHEN totalMeds > 0
                  THEN round(toFloat(codedMeds) / totalMeds * 100, 1)
                  ELSE 0.0 END AS rxnormCoveragePct
    `);
    const gRec = globalResult.records[0];
    if (!gRec) return null;
    const toNum = (v: unknown) =>
      neo4j.isInt(v) ? (v as neo4j.Integer).toNumber() : (v as number);
    const out: DataQualityResult = {
      snomedCoveragePct: Number(gRec.get("snomedCoveragePct")) || 0,
      rxnormCoveragePct: Number(gRec.get("rxnormCoveragePct")) || 0,
      totalConditions: toNum(gRec.get("totalConditions")),
      totalMedicationRequests: toNum(gRec.get("totalMeds")),
    };

    // Cohort-scoped coverage — only when at least one role resolved.
    const hasCohort =
      !!cohort &&
      (!!cohort.drugCode ||
        !!cohort.drugText ||
        !!cohort.indicationCode ||
        !!cohort.indicationText);
    if (!hasCohort) return out;

    const cohortResult = await session.run(
      `
      // Rebuild the cohort: patients with indication ∩ patients treated with drug.
      MATCH (p:Patient)
      WITH collect(DISTINCT p) AS allPatients
      CALL {
        WITH allPatients
        UNWIND allPatients AS p
        OPTIONAL MATCH (p)-[:HAS_CONDITION]->(c:Condition)
        WHERE ($indicationCode IS NOT NULL AND c.code = $indicationCode)
           OR ($indicationText IS NOT NULL
               AND toLower(coalesce(c.display, c.name, '')) CONTAINS $indicationText)
        WITH p, count(c) AS hits
        WHERE ($indicationCode IS NULL AND $indicationText IS NULL) OR hits > 0
        RETURN collect(DISTINCT p) AS indicationCohort
      }
      ${DRUG_COHORT}
      WITH [p IN indicationCohort WHERE p IN drugCohort] AS cohort
      UNWIND (CASE WHEN size(cohort) = 0 THEN [null] ELSE cohort END) AS cp

      // Cohort coverage: share of cohort patients' Conditions/MedRequests
      // that have a CODED_BY edge to the ontology layer.
      OPTIONAL MATCH (cp)-[:HAS_CONDITION]->(cc:Condition)
      OPTIONAL MATCH (cc)-[:CODED_BY]->(cs:SnomedConcept)
      WITH cohort, cp,
           count(DISTINCT cc) AS cpConditions,
           count(DISTINCT CASE WHEN cs IS NOT NULL THEN cc END) AS cpCodedConds
      // Per patient first, then summed: summing cpConditions over the
      // medication rows counted each Condition once per MedicationRequest.
      OPTIONAL MATCH (cp)-[:HAS_MEDICATION|HAS_MEDICATION_REQUEST]->(cm:MedicationRequest)
      OPTIONAL MATCH (cm)-[:CODED_BY]->(cr:RxNormConcept)
      WITH cohort, cp, cpConditions, cpCodedConds,
           count(DISTINCT cm) AS cpMeds,
           count(DISTINCT CASE WHEN cr IS NOT NULL THEN cm END) AS cpCodedMeds
      WITH size(cohort) AS cohortSize,
           sum(cpConditions) AS cohortConditions,
           sum(cpCodedConds) AS cohortSnomedConds,
           sum(cpMeds) AS cohortMeds,
           sum(cpCodedMeds) AS cohortCodedMeds
      RETURN cohortSize, cohortConditions, cohortSnomedConds, cohortMeds, cohortCodedMeds,
             CASE WHEN cohortConditions > 0
                  THEN round(toFloat(cohortSnomedConds) / cohortConditions * 100, 1)
                  ELSE 0.0 END AS cohortSnomedCoveragePct,
             CASE WHEN cohortMeds > 0
                  THEN round(toFloat(cohortCodedMeds) / cohortMeds * 100, 1)
                  ELSE 0.0 END AS cohortRxnormCoveragePct
      `,
      {
        drugCode: cohort.drugCode ?? null,
        drugText: cohort.drugText ?? null,
        indicationCode: cohort.indicationCode ?? null,
        indicationText: cohort.indicationText ?? null,
      },
    );
    const cRec = cohortResult.records[0];
    if (cRec) {
      const cohortSize = toNum(cRec.get("cohortSize"));
      const cohortConditions = toNum(cRec.get("cohortConditions"));
      const cohortMeds = toNum(cRec.get("cohortMeds"));
      // The answer beside this panel masks counts below k; the panel gave the
      // same cohort's size exactly. All of its figures go, not the size
      // alone: the records and coverage of three patients describe them.
      if (
        [cohortSize, cohortConditions, cohortMeds].some(
          (n) => n > 0 && n < MIN_COHORT_SIZE,
        )
      ) {
        out.cohortWithheldBelow = MIN_COHORT_SIZE;
        return out;
      }
      out.cohortSize = cohortSize;
      out.cohortConditions = cohortConditions;
      out.cohortMedicationRequests = cohortMeds;
      out.cohortSnomedCoveragePct =
        Number(cRec.get("cohortSnomedCoveragePct")) || 0;
      out.cohortRxnormCoveragePct =
        Number(cRec.get("cohortRxnormCoveragePct")) || 0;
    }

    return out;
  } catch (err) {
    logger.warn({ err }, "data-quality query failed");
    return null;
  }
}
