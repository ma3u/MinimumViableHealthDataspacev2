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
 * The Azure OpenAI deployment is gpt-5-mini, a reasoning model. It answers
 * 400 to `max_tokens` and to `temperature: 0`, and both calls sent them, so on
 * Azure the query assistant never got a query from the LLM and said nothing
 * about why. These tests pin the body both calls send and that a refusal is
 * logged.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../src/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/config.js")>()),
  AZURE_OPENAI_GPT4O_URL:
    "https://aoai.test/openai/deployments/gpt-5-mini/chat/completions",
  AZURE_OPENAI_API_KEY: "test-key",
  OPENAI_API_KEY: undefined,
  OLLAMA_URL: undefined,
  ANTHROPIC_API_KEY: undefined,
}));

const { llmText2Cypher, graphRagRerank } = await import("../src/nlq/engine.js");
const { logger } = await import("../src/logger.js");

function answer(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function sentBody(): Record<string, unknown> {
  return JSON.parse(fetchMock.mock.calls[0][1].body as string);
}

describe("Azure OpenAI chat calls (gpt-5-mini)", () => {
  it("Text2Cypher sends max_completion_tokens and no temperature", async () => {
    fetchMock.mockResolvedValue(
      answer(200, {
        choices: [{ message: { content: "MATCH (c:Contract) RETURN c" } }],
      }),
    );
    const cypher = await llmText2Cypher(
      "Which agreements govern which offerings?",
    );
    expect(cypher).toBe("MATCH (c:Contract) RETURN c");
    const body = sentBody();
    expect(body).toHaveProperty("max_completion_tokens");
    expect(body).not.toHaveProperty("max_tokens");
    expect(body).not.toHaveProperty("temperature");
  });

  it("Text2Cypher logs the status when Azure refuses", async () => {
    const warn = vi.spyOn(logger, "warn");
    fetchMock.mockResolvedValue(
      answer(400, { error: { code: "unsupported_parameter" } }),
    );
    expect(
      await llmText2Cypher("Which agreements govern which offerings?"),
    ).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      { status: 400 },
      "Azure OpenAI Text2Cypher refused",
    );
  });

  it("Text2Cypher logs an empty answer with its finish reason", async () => {
    const warn = vi.spyOn(logger, "warn");
    fetchMock.mockResolvedValue(
      answer(200, {
        choices: [{ message: { content: "" }, finish_reason: "length" }],
      }),
    );
    expect(
      await llmText2Cypher("Which agreements govern which offerings?"),
    ).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      { finishReason: "length" },
      "Azure OpenAI Text2Cypher returned no query",
    );
  });

  it("the GraphRAG rerank sends max_completion_tokens and no temperature", async () => {
    fetchMock.mockResolvedValue(
      answer(200, {
        choices: [
          {
            message: {
              content: JSON.stringify({
                topNodeIds: ["4:a:1"],
                cypher: "MATCH (n) WHERE elementId(n) IN $topIds RETURN n",
              }),
            },
          },
        ],
      }),
    );
    const decision = await graphRagRerank("contracts", [
      { nodeId: "4:a:1", label: "Contract", score: 0.9, text: "EHDS Contract" },
    ]);
    expect(decision?.topNodeIds).toEqual(["4:a:1"]);
    const body = sentBody();
    expect(body).toHaveProperty("max_completion_tokens");
    expect(body).not.toHaveProperty("max_tokens");
    expect(body).not.toHaveProperty("temperature");
    expect(body.response_format).toEqual({ type: "json_object" });
  });
});
