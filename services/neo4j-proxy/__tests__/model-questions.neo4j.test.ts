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
 * Questions no template answers, so a language model writes the query (#1581).
 *
 * The patients are those of the question set, and the expected numbers are
 * counted by hand from fixtures/question-set.cypher. A model may name its
 * columns and phrase its query as it likes: only the number is compared.
 *
 * On every run with a database, a stand-in for the model returns the reference
 * query. That proves that each question reaches the model, that the expected
 * number is right, and that a wrong one is noticed.
 *
 * With MODEL_QUESTIONS=1 the model behind OLLAMA_URL (or any other the proxy
 * is configured with) answers, and the result goes into a report:
 *
 *   QUESTION_SET_IT_BOLT=bolt://localhost:17688 MODEL_QUESTIONS=1 \
 *     OLLAMA_URL=http://localhost:11434 OLLAMA_MODEL=qwen2.5-coder:7b \
 *     npm run test:model
 *
 * MODEL_QUESTIONS_MIN sets how many answers must be right. The default is 1:
 * a model that answers nothing right is a broken setup, not a weak model.
 */
import { appendFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import neo4j from "neo4j-driver";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { matchTemplate } from "../src/nlq/engine.js";
import { fixture, loadQuestionSet } from "./question-set-db.js";

interface ModelQuestion {
  question: string;
  why: string;
  expect: { value: number | string | (number | string)[] } | { withheld: true };
  reference: string;
}

const QUESTIONS = JSON.parse(
  fixture("model-questions.json"),
) as ModelQuestion[];

interface Answer {
  results?: Record<string, unknown>[];
  aggregateSuppressed?: boolean;
  error?: string;
}

/**
 * Whether one row holds the expected number, or one of several that are
 * right, in whatever column. Several rows are a list and not the number asked
 * for. Withheld means by the small-group rule: a query that failed is wrong.
 */
function isRight(answer: Answer, expected: ModelQuestion["expect"]): boolean {
  const rows = answer.results ?? [];
  if ("withheld" in expected) {
    const refused = answer.error?.startsWith("Query blocked") ?? false;
    return (
      rows.length === 0 && (refused || answer.aggregateSuppressed === true)
    );
  }
  const right = [expected.value].flat();
  return (
    rows.length === 1 &&
    Object.values(rows[0]).some((v) => right.includes(v as number | string))
  );
}

describe("the comparison", () => {
  it("takes the number from any column, and nothing but the number", () => {
    const five = { value: 5 };
    expect(isRight({ results: [{ anything: 5 }] }, five)).toBe(true);
    expect(isRight({ results: [{ label: "men", n: 5 }] }, five)).toBe(true);
    expect(isRight({ results: [{ n: 6 }] }, { value: [5, 6] })).toBe(true);
    expect(isRight({ results: [{ n: "<5" }] }, { value: "<5" })).toBe(true);
    expect(isRight({ results: [{ n: 6 }] }, five)).toBe(false);
    expect(isRight({ results: [{ n: "<5" }] }, five)).toBe(false);
    expect(isRight({ results: [{ n: 5 }, { n: 7 }] }, five)).toBe(false);
    expect(isRight({ results: [] }, five)).toBe(false);
    expect(isRight({}, five)).toBe(false);
  });

  it("does not take a query that failed for one that was withheld", () => {
    const withheld = { withheld: true } as const;
    expect(isRight({ results: [], aggregateSuppressed: true }, withheld)).toBe(
      true,
    );
    expect(isRight({ error: "Query blocked: not a count" }, withheld)).toBe(
      true,
    );
    expect(
      isRight({ results: [], error: "Query execution failed: x" }, withheld),
    ).toBe(false);
    expect(isRight({ results: [{ avg: 55.1 }] }, withheld)).toBe(false);
  });

  it.each(QUESTIONS)("$question matches no template", ({ question }) => {
    expect(matchTemplate(question)).toBeNull();
  });
});

const BOLT = process.env.QUESTION_SET_IT_BOLT;
const REAL = process.env.MODEL_QUESTIONS === "1";

describe.skipIf(!BOLT)("questions for the model", { timeout: 60_000 }, () => {
  const driver = neo4j.driver(
    BOLT ?? "bolt://localhost:17688",
    neo4j.auth.basic(
      process.env.NEO4J_USER ?? "neo4j",
      process.env.NEO4J_PASSWORD ?? "healthdataspace",
    ),
  );
  let standIn: Server | undefined;
  /** What the stand-in answers instead of the reference query. */
  let instead: string | undefined;
  let ask: (question: string) => Promise<supertest.Response>;

  beforeAll(async () => {
    await loadQuestionSet(driver);
    if (!REAL) {
      standIn = createServer((req, res) => {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
          if (req.url !== "/api/generate") {
            res.writeHead(404).end("{}");
            return;
          }
          const { prompt } = JSON.parse(body) as { prompt: string };
          const asked = QUESTIONS.find((q) =>
            prompt.endsWith(`Question: ${q.question}\nCypher:`),
          );
          res.end(JSON.stringify({ response: instead ?? asked?.reference }));
        });
      });
      await new Promise<void>(
        (ready) => standIn?.listen(0, "127.0.0.1", ready),
      );
      // src/config.ts read the environment with the import at the top.
      vi.resetModules();
      const { port } = standIn.address() as AddressInfo;
      process.env.OLLAMA_URL = `http://127.0.0.1:${port}`;
    }
    const { app } = await import("../src/index.js");
    const { setDriver } = await import("../src/db.js");
    setDriver(driver);
    ask = (question) => supertest(app).post("/nlq").send({ question });
  }, 60_000);

  afterAll(async () => {
    standIn?.close();
    await driver.close();
  });

  describe.skipIf(REAL)("with the reference query", () => {
    it.each(QUESTIONS)("$question", async (q) => {
      const { body } = await ask(q.question);
      expect(body.method).toBe("llm");
      expect(isRight(body, q.expect), JSON.stringify(body.results)).toBe(true);
    });

    it("notices a query that counts records instead of patients", async () => {
      instead =
        "MATCH (:Patient)-[:HAS_CONDITION]->(c:Condition) RETURN count(c) AS patients";
      try {
        const q = QUESTIONS.find((x) => x.question.includes("four different"));
        const { body } = await ask(q!.question);
        expect(body.method).toBe("llm");
        expect(isRight(body, q!.expect)).toBe(false);
      } finally {
        instead = undefined;
      }
    });
  });

  it.skipIf(!REAL)(
    "with the configured model",
    { timeout: 50 * 60_000 },
    async () => {
      const lines = [
        `### Questions for the model: ${
          process.env.OLLAMA_MODEL ?? "as configured"
        }`,
        "",
        "| Question | Expected | Answer | Right |",
        "| --- | --- | --- | --- |",
      ];
      const queries: string[] = [];
      let right = 0;
      for (const q of QUESTIONS) {
        const { body } = await ask(q.question);
        const ok = isRight(body, q.expect);
        if (ok) right++;
        const expected =
          "value" in q.expect
            ? [q.expect.value].flat().join(" or ")
            : "withheld";
        const answer = JSON.stringify(
          body.error ?? body.message ?? body.results?.slice(0, 3) ?? null,
        );
        lines.push(
          `| ${q.question} | ${expected} | ${answer
            .slice(0, 160)
            .replace(/\|/g, "/")} | ${ok ? "yes" : "**no**"} |`,
        );
        queries.push(`// ${q.question}\n${body.cypher ?? "(no query)"}`);
      }
      lines.push("", `**${right} of ${QUESTIONS.length} right.**`, "");
      const report = [
        ...lines,
        "<details><summary>The queries</summary>",
        "",
        "```cypher",
        queries.join("\n\n"),
        "```",
        "",
        "</details>",
        "",
      ].join("\n");
      process.stdout.write(`${report}\n`);
      if (process.env.GITHUB_STEP_SUMMARY)
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
      expect(right).toBeGreaterThanOrEqual(
        Number(process.env.MODEL_QUESTIONS_MIN ?? 1),
      );
    },
  );
});
