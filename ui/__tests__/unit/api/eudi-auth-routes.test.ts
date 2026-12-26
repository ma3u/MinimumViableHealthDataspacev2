/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/eudi-verifier", () => ({
  startPresentation: vi.fn(),
  getPresentationResult: vi.fn(),
  walletFetchedRequest: vi.fn(async () => false),
}));
vi.mock("qrcode", () => ({
  default: { toDataURL: vi.fn(async () => "data:image/png;base64,QR") },
}));

import { POST } from "@/app/api/auth/eudi/start/route";
import { GET } from "@/app/api/auth/eudi/status/route";
import {
  startPresentation,
  getPresentationResult,
  walletFetchedRequest,
} from "@/lib/eudi-verifier";
import { getTransaction } from "@/lib/eudi-store";
import { patientPseudonym } from "@/lib/patient-identity";

const started = {
  transactionId: "tx",
  clientId: "c",
  requestUri: "https://v/r",
  walletLink: "openid4vp://?x",
};

async function startSid(txId: string): Promise<string> {
  vi.mocked(startPresentation).mockResolvedValue({
    ...started,
    transactionId: txId,
  });
  const json = await (await POST(plainStart())).json();
  return json.sid as string;
}

/** A plain POST without a body, as the page sends it. */
function plainStart(): Request {
  return new Request("http://x/api/auth/eudi/start", { method: "POST" });
}

function demoRequest(body: unknown = { demo: true }): Request {
  return new Request("http://x/api/auth/eudi/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/auth/eudi/start", () => {
  it("returns sid + qrDataUri + walletLink and stores the transaction", async () => {
    vi.mocked(startPresentation).mockResolvedValue(started);
    const res = await POST(plainStart());
    const json = await res.json();
    expect(json.sid).toBeTruthy();
    expect(json.qrDataUri).toContain("data:image/png");
    expect(json.walletLink).toBe("openid4vp://?x");
    expect((await getTransaction(json.sid))?.transactionId).toBe("tx");
  });

  it("returns 502 when the verifier fails", async () => {
    vi.mocked(startPresentation).mockRejectedValue(new Error("down"));
    const res = await POST(plainStart());
    expect(res.status).toBe(502);
  });

  it("a body without demo:true is an ordinary start", async () => {
    vi.mocked(startPresentation).mockResolvedValue(started);
    const res = await POST(demoRequest({ demo: "true" }));
    expect(res.status).toBe(200);
    expect(startPresentation).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/auth/eudi/start with { demo: true }", () => {
  it("is refused (404) unless the deployment sets EUDI_DEMO_WALLET=true", async () => {
    vi.stubEnv("EUDI_DEMO_WALLET", "");
    const res = await POST(demoRequest());
    expect(res.status).toBe(404);
    expect((await res.json()).error).toMatch(/simulated wallet/i);
    expect(startPresentation).not.toHaveBeenCalled();
  });

  it("completes a transaction for the demo patient without touching the verifier", async () => {
    vi.stubEnv("EUDI_DEMO_WALLET", "true");
    const res = await POST(demoRequest());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.demo).toBe(true);
    expect(json.qrDataUri).toBeUndefined();
    const tx = await getTransaction(json.sid);
    expect(tx?.status).toBe("completed");
    expect(tx?.verifiedPatient).toEqual({
      username: "patient1",
      displayName: patientPseudonym("P1"),
      roles: ["PATIENT"],
      assurance: "low",
    });
    expect(tx?.consumed).toBeFalsy();
    expect(startPresentation).not.toHaveBeenCalled();
  });

  it("the status route reports a demo transaction as completed", async () => {
    vi.stubEnv("EUDI_DEMO_WALLET", "true");
    const { sid } = await (await POST(demoRequest())).json();
    const res = await GET(
      new Request(`http://x/api/auth/eudi/status?sid=${sid}`),
    );
    expect((await res.json()).status).toBe("completed");
    expect(getPresentationResult).not.toHaveBeenCalled();
  });
});

describe("GET /api/auth/eudi/status", () => {
  it("404 for an unknown sid", async () => {
    const res = await GET(
      new Request("http://x/api/auth/eudi/status?sid=nope"),
    );
    expect(res.status).toBe(404);
  });

  it("pending while the wallet has not responded", async () => {
    const sid = await startSid("tx2");
    vi.mocked(getPresentationResult).mockResolvedValue({ status: "pending" });
    const res = await GET(
      new Request(`http://x/api/auth/eudi/status?sid=${sid}`),
    );
    expect((await res.json()).status).toBe("pending");
  });

  it("says the wallet opened the request, and asks the verifier only once (#708)", async () => {
    const sid = await startSid("tx-opened");
    vi.mocked(getPresentationResult).mockResolvedValue({ status: "pending" });
    vi.mocked(walletFetchedRequest).mockResolvedValueOnce(false);
    const url = `http://x/api/auth/eudi/status?sid=${sid}`;
    expect(await (await GET(new Request(url))).json()).toEqual({
      status: "pending",
      walletOpened: false,
    });
    vi.mocked(walletFetchedRequest).mockResolvedValueOnce(true);
    expect(await (await GET(new Request(url))).json()).toEqual({
      status: "pending",
      walletOpened: true,
    });
    expect(await (await GET(new Request(url))).json()).toEqual({
      status: "pending",
      walletOpened: true,
    });
    expect(walletFetchedRequest).toHaveBeenCalledTimes(2);
  });

  it("stays pending when the event log throws", async () => {
    const sid = await startSid("tx-events-down");
    vi.mocked(getPresentationResult).mockResolvedValue({ status: "pending" });
    vi.mocked(walletFetchedRequest).mockRejectedValueOnce(new Error("down"));
    const res = await GET(
      new Request(`http://x/api/auth/eudi/status?sid=${sid}`),
    );
    expect(await res.json()).toEqual({
      status: "pending",
      walletOpened: false,
    });
  });

  it("pins the patient the PID belongs to, at level high (#708)", async () => {
    const sid = await startSid("tx3");
    vi.mocked(getPresentationResult).mockResolvedValue({
      status: "completed",
      pid: { givenName: "Jan", familyName: "de Vries" },
    });
    const res = await GET(
      new Request(`http://x/api/auth/eudi/status?sid=${sid}`),
    );
    expect((await res.json()).status).toBe("completed");
    expect((await getTransaction(sid))?.verifiedPatient).toMatchObject({
      username: "patient2",
      assurance: "high",
    });
  });

  it("refuses a PID that belongs to no record with 403, and keeps refusing (#708)", async () => {
    const sid = await startSid("tx6");
    vi.mocked(getPresentationResult).mockResolvedValue({
      status: "completed",
      pid: { givenName: "Erika", familyName: "Mustermann" },
    });
    const url = `http://x/api/auth/eudi/status?sid=${sid}`;
    const res = await GET(new Request(url));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      status: "refused",
      error: expect.stringMatching(/no record/i),
    });
    expect((await getTransaction(sid))?.verifiedPatient).toBeUndefined();
    // the sid stays refused; nothing asks the verifier again
    vi.mocked(getPresentationResult).mockClear();
    expect((await GET(new Request(url))).status).toBe(403);
    expect(getPresentationResult).not.toHaveBeenCalled();
  });

  it("refuses with 403 when the wallet declined or sent no readable PID", async () => {
    const sid = await startSid("tx7");
    vi.mocked(getPresentationResult).mockResolvedValue({
      status: "failed",
      reason: "wallet: access_denied",
    });
    const res = await GET(
      new Request(`http://x/api/auth/eudi/status?sid=${sid}`),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).status).toBe("refused");
  });

  it("short-circuits to completed once already completed", async () => {
    const sid = await startSid("tx4");
    vi.mocked(getPresentationResult).mockResolvedValue({
      status: "completed",
      pid: { givenName: "Maria", familyName: "Schmidt" },
    });
    await GET(new Request(`http://x/api/auth/eudi/status?sid=${sid}`));
    const res2 = await GET(
      new Request(`http://x/api/auth/eudi/status?sid=${sid}`),
    );
    expect((await res2.json()).status).toBe("completed");
  });

  it("keeps polling (pending) when the verifier throws", async () => {
    const sid = await startSid("tx5");
    vi.mocked(getPresentationResult).mockRejectedValue(new Error("hiccup"));
    const res = await GET(
      new Request(`http://x/api/auth/eudi/status?sid=${sid}`),
    );
    expect((await res.json()).status).toBe("pending");
  });
});
