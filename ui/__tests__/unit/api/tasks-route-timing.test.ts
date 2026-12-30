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
 * GET /api/tasks says where its time went in a Server-Timing header
 * (lib/server-timing.ts, #1451): the read of the participant contexts, their
 * lists with how many of them it asked the connector for, the task store when
 * the connector cannot be reached, and the total.
 */
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type MockInstance,
} from "vitest";

const mockManagement = vi.fn();
vi.mock("@/lib/edc", async (importOriginal) => ({
  edcClient: {
    management: (...args: unknown[]) => mockManagement(...args),
  },
  EDC_CONTEXT: "https://w3id.org/edc/v0.0.1/ns/",
  newestFirstQuery: (await importOriginal<typeof import("@/lib/edc")>())
    .newestFirstQuery,
}));

import { GET } from "@/app/api/tasks/route";
import { __resetCacheForTests } from "@/lib/server-cache";
import { __resetTaskStoreSyncForTests } from "@/lib/task-store-sync";

/** The clock the route reads; the connector and the store below move it. */
let clock = 0;

const CONTEXTS = [
  { "@id": "ctx-alpha", identity: "did:web:identityhub%3A7083:alpha-klinik" },
  { "@id": "ctx-pharmaco", identity: "did:web:identityhub%3A7083:pharmaco" },
];

/**
 * The connector: the participant read takes `participants` ms, a context's
 * negotiations 100 ms and its transfers 50 ms, on the route's clock.
 */
function connector({ participants = 300, unreachable = false } = {}) {
  mockManagement.mockImplementation(async (path: string) => {
    if (path === "/v5/participants") {
      clock += participants;
      if (unreachable) throw new Error("connect ECONNREFUSED");
      return CONTEXTS;
    }
    clock += path.includes("contractnegotiations") ? 100 : 50;
    return [];
  });
}

const request = () => new Request("http://localhost/api/tasks");

describe("GET /api/tasks, Server-Timing", () => {
  let nowSpy: MockInstance<() => number>;
  let fetchSpy: MockInstance<typeof fetch>;
  let errorSpy: MockInstance<typeof console.error>;

  beforeEach(() => {
    clock = 0;
    mockManagement.mockReset();
    __resetCacheForTests();
    __resetTaskStoreSyncForTests();
    nowSpy = vi.spyOn(performance, "now").mockImplementation(() => clock);
    // The store answers in 40 ms; the sync is a POST nobody waits for.
    fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_input, init) => {
        if (init?.method === "POST") return new Response("{}");
        clock += 40;
        return new Response(
          JSON.stringify({
            tasks: [],
            counts: { total: 0, negotiations: 0, transfers: 0, active: 0 },
          }),
        );
      });
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    nowSpy.mockRestore();
    fetchSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it("times the participant read, the lists and the whole call", async () => {
    connector();
    const res = await GET(request());
    expect(res.status).toBe(200);
    expect(res.headers.get("Server-Timing")).toBe(
      'participants;dur=300, lists;dur=300;desc="4 of 4 from the connector", total;dur=600',
    );
  });

  it("counts no read from the connector while the lists are kept", async () => {
    connector();
    await GET(request());
    const res = await GET(request());
    expect(res.headers.get("Server-Timing")).toBe(
      'participants;dur=300, lists;dur=0;desc="0 of 4 from the connector", total;dur=300',
    );
  });

  it("times a participant read that failed and the store that answered", async () => {
    connector({ participants: 5000, unreachable: true });
    const res = await GET(request());
    expect((await res.json()).source).toBe("store");
    expect(res.headers.get("Server-Timing")).toBe(
      "participants;dur=5000, store;dur=40, total;dur=5040",
    );
  });

  it("times both when the store fails as well", async () => {
    connector({ participants: 5000, unreachable: true });
    fetchSpy.mockImplementation(async () => {
      clock += 40;
      throw new Error("store unreachable");
    });
    const res = await GET(request());
    expect(res.status).toBe(502);
    expect(res.headers.get("Server-Timing")).toBe(
      "participants;dur=5000, store;dur=40, total;dur=5040",
    );
  });

  it("has no lists when the connector holds no participant context", async () => {
    mockManagement.mockImplementation(async () => {
      clock += 300;
      return [];
    });
    const res = await GET(request());
    expect(res.headers.get("Server-Timing")).toBe(
      "participants;dur=300, total;dur=300",
    );
  });
});
