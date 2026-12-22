/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQualityCache, evaluateDataset, summarise } from "../src/mqa.js";

const HERE = dirname(fileURLToPath(import.meta.url));
// A real answer of hdeu-mqa-evaluator (methodology 1.0) for one hub dataset.
const ASSESSMENT = JSON.parse(
  readFileSync(join(HERE, "fixtures", "mqa-assessment.json"), "utf8"),
);

const DOC = {
  "@context": {},
  "@id": "https://hub/ds/1",
  "@type": "dcat:Dataset",
};

function answer(status: number, body: unknown) {
  return vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
  );
}

describe("summarise", () => {
  it("keeps the score, rating, profile and improvements of a real assessment", () => {
    const s = summarise(ASSESSMENT);
    expect(s).not.toBeNull();
    expect(s!.rating).toMatch(/^(excellent|good|sufficient)$/);
    expect(s!.display).toMatch(/^\d+(\.\d)?$/);
    expect(s!.profile).toMatch(/^(PUBLIC|RESTRICTED|NON_PUBLIC)$/);
    expect(s!.methodology.version).toBe("1.0");
    expect(s!.improvementsTotal).toBeGreaterThanOrEqual(s!.improvements.length);
    // Most points lost first, as the evaluator orders them.
    const lost = s!.improvements.map((i) => i.pointsLost);
    expect([...lost].sort((a, b) => b - a)).toEqual(lost);
  });

  it("refuses an answer that is not an assessment", () => {
    expect(summarise({ status: 400, message: "bad" })).toBeNull();
    expect(summarise({ final: { score: 1, rating: "great" } })).toBeNull();
    expect(summarise(null)).toBeNull();
  });
});

describe("evaluateDataset", () => {
  beforeEach(() => {
    clearQualityCache();
    vi.stubEnv("MQA_EVALUATOR_URL", "http://mqa:8080/");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("answers 503 without an evaluator and never calls out", async () => {
    vi.stubEnv("MQA_EVALUATOR_URL", "");
    const f = answer(200, ASSESSMENT);
    const r = await evaluateDataset(DOC, "https://hub/ds/1", f);
    expect(r).toMatchObject({ ok: false, status: 503 });
    expect(f).not.toHaveBeenCalled();
  });

  it("posts the JSON-LD and names the dataset", async () => {
    const f = answer(200, ASSESSMENT);
    const r = await evaluateDataset(DOC, "https://hub/ds/1", f);
    expect(r.ok).toBe(true);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      "http://mqa:8080/evaluations?dataset=https%3A%2F%2Fhub%2Fds%2F1",
    );
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe(
      "application/ld+json",
    );
    expect(JSON.parse(String(init.body))).toEqual(DOC);
  });

  it("evaluates an unchanged description once", async () => {
    const f = answer(200, ASSESSMENT);
    await evaluateDataset(DOC, "https://hub/ds/1", f);
    await evaluateDataset(DOC, "https://hub/ds/1", f);
    expect(f).toHaveBeenCalledTimes(1);
    await evaluateDataset(
      { ...DOC, "dct:title": "changed" },
      "https://hub/ds/1",
      f,
    );
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("passes on the evaluator's refusal as 502 with its message", async () => {
    const f = answer(422, { status: 422, message: "No dcat:Dataset found" });
    const r = await evaluateDataset(DOC, "https://hub/ds/1", f);
    expect(r).toEqual({
      ok: false,
      status: 502,
      error: "The quality evaluator answered 422: No dcat:Dataset found",
    });
  });

  it("answers 503 when the evaluator cannot be reached", async () => {
    const f = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const r = await evaluateDataset(DOC, "https://hub/ds/1", f);
    expect(r).toMatchObject({ ok: false, status: 503 });
  });
});
