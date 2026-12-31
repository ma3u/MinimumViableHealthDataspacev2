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
 * GET /api/catalog/quality: the EU Dataset Catalogue's quality score, from
 * hdeu-mqa-evaluator through the proxy, passed through (ADR-118).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/catalog/quality/route";

const fetchMock = vi.fn();
// The same answer the static export serves: the proxy's real output.
const MOCK = JSON.parse(
  readFileSync(join(process.cwd(), "public/mock/catalog_quality.json"), "utf8"),
);

function req(qs = ""): NextRequest {
  return new NextRequest(`http://localhost/api/catalog/quality${qs}`);
}

function answer(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("GET /api/catalog/quality", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks the proxy for the whole catalogue and passes the scores on", async () => {
    fetchMock.mockResolvedValue(answer(200, MOCK));
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/catalog\/quality$/);
    const body = await res.json();
    expect(body.available).toBe(true);
    expect(body.datasets[0].rating).toMatch(/^(excellent|good|sufficient)$/);
  });

  it.each([".", ".."])(
    "refuses the id %s, which would leave the dataset's path (ADR-137)",
    async (id) => {
      const res = await GET(req(`?id=${id}`));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain("dataset");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("asks for one dataset's full assessment with ?id", async () => {
    fetchMock.mockResolvedValue(answer(200, MOCK.datasets[0]));
    await GET(req("?id=dataset:omop-cdm-v54-analytics"));
    expect(String(fetchMock.mock.calls[0][0])).toMatch(
      /\/catalog\/datasets\/dataset%3Aomop-cdm-v54-analytics\/quality$/,
    );
  });

  it("passes on that no evaluator runs", async () => {
    fetchMock.mockResolvedValue(
      answer(200, { available: false, reason: "none", datasets: [] }),
    );
    const body = await (await GET(req())).json();
    expect(body).toEqual({ available: false, reason: "none", datasets: [] });
  });

  it("answers 404 for an unknown dataset", async () => {
    fetchMock.mockResolvedValue(answer(404, { error: "Dataset x not found" }));
    const res = await GET(req("?id=x"));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toContain("x");
  });

  it("answers 502 with the proxy's reason when the evaluator fails", async () => {
    fetchMock.mockResolvedValue(
      answer(503, { error: "The quality evaluator did not answer" }),
    );
    const res = await GET(req("?id=x"));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe(
      "The quality evaluator did not answer",
    );
  });

  it("answers 502 when the proxy cannot be reached", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    const res = await GET(req());
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("Quality score unavailable");
  });
});
