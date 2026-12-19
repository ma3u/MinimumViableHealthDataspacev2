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
 * GET /api/negotiations/[id]/events: a negotiation's state changes as
 * server-sent events, so the negotiate page shows FINALIZED when it happens
 * instead of at its next poll (#1430, ADR-111).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { EdcApiError } from "@/lib/edc/client";

const mockManagement = vi.fn();
vi.mock("@/lib/edc", () => ({
  edcClient: {
    management: (...args: unknown[]) => mockManagement(...args),
  },
}));

import { GET } from "@/app/api/negotiations/[id]/events/route";

const fetchSpy = vi.fn();

function call(id: string, query = "?participantId=ctx-1") {
  return GET(
    new NextRequest(`http://localhost/api/negotiations/${id}/events${query}`),
    { params: Promise.resolve({ id }) },
  );
}

beforeEach(() => {
  mockManagement.mockReset();
  fetchSpy.mockReset();
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("GET /api/negotiations/[id]/events", () => {
  it("needs the participant context", async () => {
    const res = await call("neg-1", "");
    expect(res.status).toBe(400);
    expect(mockManagement).not.toHaveBeenCalled();
  });

  it("answers 404 for a negotiation the context does not have, and opens nothing", async () => {
    mockManagement.mockRejectedValue(new EdcApiError("not found", 404));
    const res = await call("guessed-id");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("answers 502 when the control plane does not answer", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    const res = await call("neg-1");
    expect(res.status).toBe(502);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("gives a negotiation that is already final its state at once, without the proxy", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-2", state: "FINALIZED" });
    const res = await call("neg-2");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/event-stream/);
    const body = await res.text();
    expect(body).toBe(
      'event: state\ndata: {"process":"contract-negotiation","processId":"neg-2","event":"finalized"}\n\n',
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("streams the proxy's events for a negotiation still running, with the audit token", async () => {
    vi.stubEnv("AUDIT_CALLBACK_TOKEN", "t0ken");
    mockManagement.mockResolvedValue({ "@id": "neg-3", state: "REQUESTED" });
    const sse =
      'event: state\ndata: {"processId":"neg-3","event":"finalized"}\n\n';
    fetchSpy.mockResolvedValue(
      new Response(sse, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );
    const res = await call("neg-3");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/event-stream/);
    expect(res.headers.get("cache-control")).toContain("no-transform");
    expect(await res.text()).toBe(sse);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toMatch(/\/audit\/dsp\/stream\/neg-3$/);
    expect(init.headers["x-audit-token"]).toBe("t0ken");
    expect(init.signal).toBeDefined();
  });

  it("answers 502 when the proxy has no stream, and the page polls instead", async () => {
    mockManagement.mockResolvedValue({ "@id": "neg-4", state: "AGREED" });
    fetchSpy.mockResolvedValue(new Response("nope", { status: 401 }));
    const res = await call("neg-4");
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/polls instead/);
  });
});
