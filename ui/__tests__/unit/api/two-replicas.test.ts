/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// @vitest-environment node
/**
 * Two replicas of the UI without sticky sessions (ADR-126): each has its own
 * copy of every module, and they share only the store behind the proxy. A
 * sign-in started on one is polled and finished on the other (#708), and a
 * record the demonstrator made on one is in the list of the other.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeStateStore } from "../../fixtures/fake-state-store";

vi.mock("@/lib/eudi-verifier", () => ({
  startPresentation: vi.fn(async () => ({
    transactionId: "tx-1",
    clientId: "c",
    requestUri: "https://v/r",
    walletLink: "openid4vp://?x",
  })),
  getPresentationResult: vi.fn(async () => ({
    status: "completed",
    pid: { givenName: "Maria", familyName: "Schmidt" },
  })),
  walletFetchedRequest: vi.fn(async () => false),
}));
vi.mock("qrcode", () => ({
  default: { toDataURL: vi.fn(async () => "data:image/png;base64,QR") },
}));

/** A fresh process: no module and no globalThis anchor of another replica. */
async function replica() {
  vi.resetModules();
  delete (globalThis as Record<string, unknown>).__uiState;
  const { POST: start } = await import("@/app/api/auth/eudi/start/route");
  const { GET: status } = await import("@/app/api/auth/eudi/status/route");
  const { eudiWalletProvider } = await import("@/lib/eudi-sign-in");
  const demo = await import("@/lib/demo-records");
  const wallet = eudiWalletProvider as unknown as {
    options: {
      authorize: (c: { sid: string }) => Promise<{
        preferredUsername: string;
      } | null>;
    };
  };
  return {
    start: async (): Promise<string> => {
      const res = await start(
        new Request("http://x/api/auth/eudi/start", { method: "POST" }),
      );
      return (await res.json()).sid;
    },
    poll: (sid: string) =>
      status(new Request(`http://x/api/auth/eudi/status?sid=${sid}`)),
    signIn: (sid: string) => wallet.options.authorize({ sid }),
    demo,
  };
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(fakeStateStore().fetcher));
  vi.stubEnv("NEXTAUTH_SECRET", "a-secret-of-the-hub");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("two UI replicas on the shared store", () => {
  beforeEach(() => {
    vi.stubEnv("UI_STATE_STORE", "proxy");
  });

  it("finish on one a wallet sign-in started on the other", async () => {
    const a = await replica();
    const b = await replica();
    const sid = await a.start();
    const res = await b.poll(sid);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "completed" });
    expect((await a.signIn(sid))?.preferredUsername).toBe("patient1");
  });

  it("sign in once when both are asked at the same moment", async () => {
    const a = await replica();
    const b = await replica();
    const sid = await a.start();
    await b.poll(sid);
    const users = await Promise.all([
      a.signIn(sid),
      b.signIn(sid),
      a.signIn(sid),
      b.signIn(sid),
    ]);
    expect(users.filter(Boolean)).toHaveLength(1);
  });

  it("show on one a demo record made on the other", async () => {
    const a = await replica();
    const b = await replica();
    await a.demo.recordDemo("negotiation", "ctx-1", { "@id": "demo-1" });
    await b.demo.recordDemo("negotiation", "ctx-1", { "@id": "demo-2" });
    expect(await a.demo.listDemo("negotiation", "ctx-1")).toEqual([
      { "@id": "demo-2" },
      { "@id": "demo-1" },
    ]);
  });

  it("keep polling while the store does not answer, and list without demo records", async () => {
    const a = await replica();
    const sid = await a.start();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await a.poll(sid);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "pending" });
    expect(await a.signIn(sid)).toBeNull();
    expect(await a.demo.listDemo("negotiation", "ctx-1")).toEqual([]);
    error.mockRestore();
    warn.mockRestore();
  });
});

describe("two UI replicas that each keep their own", () => {
  it("lose the sign-in, which is why UI_STATE_STORE=proxy is needed (#708)", async () => {
    vi.stubEnv("UI_STATE_STORE", "");
    const a = await replica();
    const b = await replica();
    const sid = await a.start();
    expect((await b.poll(sid)).status).toBe(404);
  });
});
