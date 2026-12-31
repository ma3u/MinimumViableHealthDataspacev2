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
 * A model at its limit is asked once more, and then the reader is told it is
 * busy (#1581). On 2026-12-31 the live hub answered every question over the
 * limit with the advice to connect a model, with one connected.
 */
import supertest from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({
  AZURE_OPENAI_GPT4O_URL: "https://aoai.test/chat" as string | undefined,
  AZURE_OPENAI_API_KEY: "test-key" as string | undefined,
  OPENAI_API_KEY: undefined as string | undefined,
  OLLAMA_URL: undefined as string | undefined,
  ANTHROPIC_API_KEY: undefined as string | undefined,
}));
vi.mock("../src/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/config.js")>();
  return new Proxy(actual, {
    get: (target, key) =>
      key in config
        ? config[key as keyof typeof config]
        : target[key as keyof typeof target],
  });
});

// No answer comes from the database.
vi.mock("neo4j-driver", () => ({
  default: {
    driver: vi.fn(() => ({
      session: vi.fn(() => ({
        run: vi.fn().mockRejectedValue(new Error("no such index")),
        close: vi.fn(),
      })),
      getServerInfo: vi.fn().mockResolvedValue({ address: "mock:7687" }),
      close: vi.fn(),
    })),
    auth: { basic: vi.fn() },
    int: vi.fn((n: number) => n),
    isInt: vi.fn(() => false),
  },
}));

const QUESTION = "How many women with cough are older than 60?";
const { llmText2Cypher, ModelBusyError, withoutTerminator } = await import(
  "../src/nlq/engine.js"
);
const { app } = await import("../src/index.js");

const busy = (seconds?: string, status = 429) =>
  new Response("{}", {
    status,
    headers: seconds === undefined ? {} : { "Retry-After": seconds },
  });
const query = () =>
  new Response(
    JSON.stringify({ choices: [{ message: { content: "RETURN 1 AS n" } }] }),
  );

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Object.assign(config, {
    AZURE_OPENAI_GPT4O_URL: "https://aoai.test/chat",
    AZURE_OPENAI_API_KEY: "test-key",
    OPENAI_API_KEY: undefined,
  });
});

describe("a busy model", () => {
  it("is asked once more after the time it names", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(busy("7")).mockResolvedValueOnce(query());
    const answer = llmText2Cypher(QUESTION);
    await vi.advanceTimersByTimeAsync(6_900);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(await answer).toBe("RETURN 1 AS n");
  });

  it.each([429, 503, 529])("is asked twice at most (%i)", async (status) => {
    fetchMock.mockImplementation(async () => busy("0", status));
    await expect(llmText2Cypher(QUESTION)).rejects.toThrow(ModelBusyError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("is not waited for longer than a reader would", async () => {
    fetchMock.mockImplementation(async () => busy("42"));
    await expect(llmText2Cypher(QUESTION)).rejects.toMatchObject({
      retryAfterSeconds: 42,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("leaves the question to the next one connected", async () => {
    config.OPENAI_API_KEY = "test-key";
    fetchMock.mockResolvedValueOnce(busy("42")).mockResolvedValueOnce(query());
    expect(await llmText2Cypher(QUESTION)).toBe("RETURN 1 AS n");
  });
});

describe("what the reader is told", () => {
  const message = async () => {
    const res = await supertest(app).post("/nlq").send({ question: QUESTION });
    expect(res.status).toBe(200);
    expect(res.body.method).toBe("none");
    return res.body.message as string;
  };

  it("says that the model is busy, and until when", async () => {
    fetchMock.mockImplementation(async () => busy("41.2"));
    const text = await message();
    expect(text).toContain("it is busy");
    expect(text).toContain("in about 42 seconds");
    expect(text).not.toContain("API_KEY");
  });

  it("does not ask for a model when one is connected", async () => {
    fetchMock.mockImplementation(
      async () => new Response("{}", { status: 400 }),
    );
    const text = await message();
    expect(text).toContain("found no query");
    expect(text).not.toContain("API_KEY");
  });

  it("asks for one when none is", async () => {
    config.AZURE_OPENAI_API_KEY = undefined;
    expect(await message()).toContain("the operator connects one");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("the semicolon a model may end its query with", () => {
  it.each([
    ["RETURN 1 AS n;", "RETURN 1 AS n"],
    ["RETURN 1 AS n ;\n;\n", "RETURN 1 AS n"],
    ["RETURN ';' AS n", "RETURN ';' AS n"],
  ])("%j", (query, expected) => {
    expect(withoutTerminator(query)).toBe(expected);
  });

  // Refused on the live hub as "women_with_hypertension; ... needs a name".
  it("does not block a count", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    "MATCH (p:Patient) RETURN count(DISTINCT p) AS women;",
                },
              },
            ],
          }),
        ),
    );
    const res = await supertest(app).post("/nlq").send({ question: QUESTION });
    expect(res.status).toBe(200);
    expect(res.body.method).toBe("llm");
    expect(res.body.cypher).toMatch(/AS women$/);
  });
});
