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
 * Questions with known answers (#1581).
 *
 * Each question goes to POST /nlq of the real app over a real Neo4j, and the
 * whole answer is compared: the opt-out rewrite, the Cypher and the masks for
 * small groups together. The numbers in fixtures/question-set.json are counted
 * by hand from fixtures/question-set.cypher, never copied from an answer.
 *
 * The database must be an empty one of its own: the test loads the patients,
 * and refuses a database that holds anything else. For example:
 *
 *   docker run -d --rm --name question-set -p 127.0.0.1:17688:7687 \
 *     -e NEO4J_AUTH=neo4j/healthdataspace neo4j:5.26.35-community
 *   QUESTION_SET_IT_BOLT=bolt://localhost:17688 npm run test:questions
 */
import neo4j from "neo4j-driver";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { QUERY_TEMPLATES, matchTemplate } from "../src/nlq/engine.js";
import { fixture, loadQuestionSet } from "./question-set-db.js";

interface Question {
  question: string;
  template: string;
  rows: Record<string, unknown>[];
  cohortQuality?: Record<string, number>;
  why: string;
}

const QUESTIONS = JSON.parse(fixture("question-set.json")) as Question[];

/** Templates without a question here, and why. */
const NOT_ASKED: Record<string, string> = {
  spe_access: "needs the workspaces, see the federated tests",
  patient_journey: "about one person, not a count",
  omop_cohort_stats: "counts the OMOP copy, which the fixture does not have",
  federated_dataset_search: "finds datasets, not patients",
  participant_count_by_theme: "counts organisations, not patients",
  dataset_with_credential: "finds datasets, not patients",
};

// Without a database, on every run.
describe("the question set", () => {
  it("asks every template that counts patients", () => {
    const asked = new Set(QUESTIONS.map((q) => q.template));
    const missing = QUERY_TEMPLATES.map((t) => t.name).filter(
      (name) => !asked.has(name) && !(name in NOT_ASKED),
    );
    expect(missing).toEqual([]);
  });

  it.each(QUESTIONS)(
    "$question goes to $template",
    ({ question, template }) => {
      expect(matchTemplate(question)?.template.name).toBe(template);
    },
  );
});

const BOLT = process.env.QUESTION_SET_IT_BOLT;

// Each query is planned for the first time here, so five seconds can be short.
describe.skipIf(!BOLT)("the answers, on Neo4j", { timeout: 30_000 }, () => {
  const driver = neo4j.driver(
    BOLT ?? "bolt://localhost:17688",
    neo4j.auth.basic(
      process.env.NEO4J_USER ?? "neo4j",
      process.env.NEO4J_PASSWORD ?? "healthdataspace",
    ),
  );
  let ask: (question: string) => Promise<supertest.Response>;

  beforeAll(async () => {
    await loadQuestionSet(driver);
    const { app } = await import("../src/index.js");
    const { setDriver } = await import("../src/db.js");
    setDriver(driver);
    ask = (question) => supertest(app).post("/nlq").send({ question });
  }, 60_000);

  afterAll(() => driver.close());

  it("marks the records of events that did not happen", async () => {
    const session = driver.session();
    try {
      const marked = await session.run(
        `MATCH (r:NotRealised) RETURN r.omopExcluded AS reason, count(r) AS n ORDER BY reason`,
      );
      expect(
        marked.records.map((r) => [r.get("reason"), r.get("n").toNumber()]),
      ).toEqual([
        ["status: cancelled", 1],
        ["status: draft", 4],
        ["status: planned", 1],
        ["verificationStatus: entered-in-error", 1],
        ["verificationStatus: provisional", 6],
        ["verificationStatus: refuted", 1],
      ]);
    } finally {
      await session.close();
    }
  });

  it("finds the same patients through full-text search", async () => {
    const cough = await ask("cough");
    expect(cough.body.method).toBe("fulltext");
    expect(cough.body.results).toMatchObject([
      { condition: "Cough (finding)", patients: 6 },
    ]);
    // All six gout records are provisional, so there is nothing to find.
    const gout = await ask("gout");
    expect(gout.body.results ?? []).toEqual([]);
  });

  // Each of these was answered with all patients with a cough, a stress or a
  // type 2 diabetes. Without a model nothing here can answer them.
  it.each([
    "How many women with cough are older than 60?",
    "How many men with cough are there?",
    "Patients without cough",
    "Which patients do not have stress?",
    "How many patients have cough and stress?",
    "How many encounters with cough?",
    "Type 1 diabetes",
    "Chronic cough",
  ])("gives no full-text answer to half of: %s", async (question) => {
    const { body } = await ask(question);
    expect(body.method).not.toBe("fulltext");
  });

  it.each([
    ["Show me the cough cases", "Cough (finding)", 6],
    ["coughh", "Cough (finding)", 6],
    ["type 2 diabetes", "Diabetes mellitus type 2 (disorder)", 5],
  ])("still answers: %s", async (question, condition, patients) => {
    const { body } = await ask(question);
    expect(body.method).toBe("fulltext");
    expect(body.results).toMatchObject([{ condition, patients }]);
  });

  // A template answered each of these for all patients, or for all patients
  // with the condition.
  it.each([
    "What are the top conditions in women?",
    "What are the most prescribed medications for women with diabetes?",
    "Average age of patients with cough",
    "Age distribution of women",
    "Side effects of digoxin in stress",
  ])("gives no template's answer to half of: %s", async (question) => {
    const { body } = await ask(question);
    expect(body.method).not.toBe("template");
    expect(body.method).not.toBe("fulltext");
  });

  // Without the words the glossary does not know, every dataset came back.
  it.each([
    ["datasets about cystic fibrosis", ["ds-cf"]],
    [
      "find diabetes datasets across German hospitals",
      ["ds-diabetes", "ds-t2-title"],
    ],
    [
      "find diabetes datasets",
      ["ds-diabetes", "ds-t1-title", "ds-t2-code", "ds-t2-title"],
    ],
    ["datasets about type 2 diabetes", ["ds-t2-code", "ds-t2-title"]],
    ["datasets about oncology", ["ds-lung"]],
    ["datasets about UTI", []],
    ["datasets about utilisation", ["ds-use"]],
    [
      "datasets from German hospitals",
      ["ds-asthma", "ds-diabetes", "ds-t2-title"],
    ],
    ["datasets about gout", []],
    [
      "Show me all datasets",
      [
        "ds-asthma",
        "ds-cf",
        "ds-diabetes",
        "ds-lung",
        "ds-t1-title",
        "ds-t2-code",
        "ds-t2-title",
        "ds-use",
      ],
    ],
  ])("finds the datasets that %s means", async (question, ids) => {
    const { body } = await ask(question);
    expect(body.templateName).toBe("federated_dataset_search");
    const found = body.results.map((r: { datasetId: string }) => r.datasetId);
    expect(found.sort()).toEqual(ids);
  });

  it.each([
    ["How many hospitals offer cystic fibrosis datasets?", 1],
    ["How many hospitals offer diabetes datasets?", 2],
    ["How many hospitals offer gout datasets?", 0],
  ])("counts the publishers for: %s", async (question, publishers) => {
    const { body } = await ask(question);
    expect(body.templateName).toBe("participant_count_by_theme");
    expect(body.results).toHaveLength(publishers);
  });

  it("applies the small-group rule to records full-text search lists", async () => {
    const res = await ask("digoxin");
    expect(res.body.method).toBe("fulltext");
    expect(res.body.minKApplied).toBe(5);
    expect(res.body.cypher).toContain("&!NotRealised");
  });

  it("says what an answer rests on", async () => {
    const { body } = await ask("How many patients have diabetes?");
    expect(body.basis).toEqual({
      scope: "hub",
      // Five persons have a diagnosis from October or later, four from
      // November. Of 57 diagnoses held by a patient, 16 carry a code: ten of
      // hypertension and six of cough. Four persons' diagnoses were read again
      // on 30 December, the others on the 29th. The question also looks at diagnoses
      // held through an encounter; the six encounters carry no date.
      records: [
        {
          kind: "Condition",
          newest: "2026-10",
          imported: "2026-12-29",
          codedPct: 28,
        },
        { kind: "Encounter", newest: null, imported: null, codedPct: null },
      ],
      // One opted out, one app account, and nine records of events that did
      // not happen: a refuted, six provisional and one erroneous diagnosis,
      // and a planned visit.
      leftOut: { optedOut: "<5", ownUse: "<5", notRealised: 9 },
    });
    const count = await ask("How many patients are there?");
    expect(count.body.basis).toMatchObject({ scope: "hub", records: [] });
  });

  it.each(QUESTIONS)("$question", async (q) => {
    const res = await ask(q.question);
    expect(res.status).toBe(200);
    expect(res.body.templateName).toBe(q.template);
    expect(res.body.results, q.why).toEqual(q.rows);
    if (q.cohortQuality) {
      expect(res.body.dataQuality, q.why).toMatchObject(q.cohortQuality);
    }
  });
});
