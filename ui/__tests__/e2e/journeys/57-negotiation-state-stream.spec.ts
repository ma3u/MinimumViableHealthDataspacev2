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
 * J1106–J1108: the negotiation state stream answers fast and never streams
 * what it should refuse (#1430, ADR-111).
 *
 * GET /api/negotiations/{id}/events is held open while a negotiation runs,
 * so the failure that matters is one that holds a connection without reason:
 * an anonymous caller, a missing participant, a negotiation nobody started.
 * Each of those must be a plain JSON error, at once. Whether the stream
 * delivers the agreement is J1092, on the live hub (53-live-dsp-negotiate).
 *
 * Runs anywhere the API routes run. Without a connector (the nightly) an
 * unknown negotiation is a 502; with one (the compose stack, Azure) a 404.
 */
import { test, expect, type APIResponse } from "@playwright/test";
import { signedInRequest, NO_FORGED_SESSION } from "../helpers/forged-session";

const PARTICIPANT = "pharmaco";

async function expectJsonError(res: APIResponse) {
  expect(res.headers()["content-type"] ?? "").toMatch(/application\/json/);
  const body = (await res.json()) as { error?: unknown };
  expect(typeof body.error, JSON.stringify(body)).toBe("string");
}

test.describe("Negotiation state stream: refusals (#1430)", () => {
  test("J1106 — no session, no stream: 401 with an error body", async ({
    request,
  }) => {
    const res = await request.get(
      `/api/negotiations/does-not-exist/events?participantId=${PARTICIPANT}`,
      { timeout: 15_000 },
    );
    expect(res.status()).toBe(401);
    await expectJsonError(res);
  });

  test("J1107 — without a participant the route refuses before asking the connector", async () => {
    const api = await signedInRequest();
    test.skip(!api, NO_FORGED_SESSION);
    const res = await api!.get("/api/negotiations/does-not-exist/events", {
      timeout: 15_000,
    });
    expect(res.status()).toBe(400);
    await expectJsonError(res);
    await api!.dispose();
  });

  test("J1108 — a negotiation nobody started is an error at once, not an open stream", async () => {
    // The operator, who may act as any context (ADR-129): a forged test
    // login acts for no organisation, so it would be refused before the
    // connector is asked.
    const api = await signedInRequest(undefined, "edcadmin");
    test.skip(!api, NO_FORGED_SESSION);
    const started = Date.now();
    const res = await api!.get(
      `/api/negotiations/e2e-none-${Date.now()}/events?participantId=${PARTICIPANT}`,
      { timeout: 20_000 },
    );
    const ms = Date.now() - started;
    test.info().annotations.push({
      type: "answer",
      description: `${res.status()} in ${ms} ms`,
    });

    // 404: the connector answered and has no such negotiation. 502: no
    // connector here (the nightly). Never 200: that would be a stream for a
    // negotiation the caller cannot see.
    expect([404, 502], `answered ${res.status()}`).toContain(res.status());
    expect(res.headers()["content-type"] ?? "").not.toMatch(
      /text\/event-stream/,
    );
    await expectJsonError(res);
    await api!.dispose();
  });
});
