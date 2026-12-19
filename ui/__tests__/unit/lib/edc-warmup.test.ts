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
 * The UI server warms the dataspace up when it starts, so the first
 * negotiation of the day does not pay for the cold DID and status-list hops
 * (#1430, ADR-111).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockManagement = vi.fn();
vi.mock("@/lib/edc", () => ({
  edcClient: {
    management: (...args: unknown[]) => mockManagement(...args),
  },
  EDC_CONTEXT: "https://w3id.org/edc/connector/management/v2",
}));

import { ringOf, scheduleDspWarmUp, warmUpDsp } from "@/lib/edc/warmup";
import { shouldWarmUp } from "@/instrumentation";

const ctx = (id: string, state = "CREATED") => ({
  "@id": id,
  identity: `did:web:mvhd-identityhub%3A7083:${id}`,
  state,
});

beforeEach(() => {
  mockManagement.mockReset();
});

describe("the ring of contexts", () => {
  it("takes only contexts with an id and a DID", () => {
    expect(
      ringOf([ctx("a"), { "@id": "b" }, { identity: "did:web:x" }, ctx("c")]),
    ).toEqual([ctx("a"), ctx("c")]);
  });

  it("prefers ACTIVATED contexts, and takes CREATED ones when fewer than two are", () => {
    expect(
      ringOf([ctx("a", "ACTIVATED"), ctx("b"), ctx("c", "ACTIVATED")]),
    ).toEqual([ctx("a", "ACTIVATED"), ctx("c", "ACTIVATED")]);
    expect(ringOf([ctx("a", "ACTIVATED"), ctx("b")])).toHaveLength(2);
  });

  it("asks at most ten, whatever the control plane holds", () => {
    expect(
      ringOf(Array.from({ length: 25 }, (_, i) => ctx(`p${i}`))),
    ).toHaveLength(10);
  });
});

describe("warmUpDsp", () => {
  it("asks each context for the next one's catalogue, the last for the first's", async () => {
    mockManagement.mockImplementation((path: string) =>
      path === "/v5/participants"
        ? Promise.resolve([ctx("alpha"), ctx("pharmaco"), ctx("medreg")])
        : Promise.resolve({ "@type": "Catalog" }),
    );
    const r = await warmUpDsp();
    expect(r).toMatchObject({ contexts: 3, asked: 3, answered: 3 });
    const asks = mockManagement.mock.calls.slice(1);
    expect(asks.map(([path]) => path)).toEqual([
      "/v5/participants/alpha/catalog/request",
      "/v5/participants/pharmaco/catalog/request",
      "/v5/participants/medreg/catalog/request",
    ]);
    expect(asks.map(([, , body]) => body.counterPartyId)).toEqual([
      ctx("pharmaco").identity,
      ctx("medreg").identity,
      ctx("alpha").identity,
    ]);
    expect(asks[0][1]).toBe("POST");
    expect(asks[0][2]).toMatchObject({
      "@type": "CatalogRequest",
      counterPartyAddress: expect.stringContaining("/pharmaco/"),
    });
  });

  it("sends no negotiation, only catalogue requests", async () => {
    mockManagement.mockImplementation((path: string) =>
      path === "/v5/participants"
        ? Promise.resolve([ctx("a"), ctx("b")])
        : Promise.resolve({}),
    );
    await warmUpDsp();
    expect(
      mockManagement.mock.calls.some(([path]) =>
        String(path).includes("contractnegotiations"),
      ),
    ).toBe(false);
  });

  it("counts a context that does not answer and goes on with the rest", async () => {
    mockManagement.mockImplementation((path: string) => {
      if (path === "/v5/participants")
        return Promise.resolve([ctx("a"), ctx("b"), ctx("c")]);
      if (path.startsWith("/v5/participants/b/"))
        return Promise.reject(new Error("401"));
      return Promise.resolve({});
    });
    expect(await warmUpDsp()).toMatchObject({ asked: 3, answered: 2 });
  });

  it("asks nothing with fewer than two contexts", async () => {
    mockManagement.mockResolvedValue([ctx("alone")]);
    expect(await warmUpDsp()).toMatchObject({ contexts: 1, asked: 0 });
    expect(mockManagement).toHaveBeenCalledTimes(1);
  });
});

describe("scheduleDspWarmUp", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("waits, then warms up once when the control plane answers", async () => {
    mockManagement.mockImplementation((path: string) =>
      path === "/v5/participants"
        ? Promise.resolve([ctx("a"), ctx("b")])
        : Promise.resolve({}),
    );
    scheduleDspWarmUp(30_000, 3);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(mockManagement).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(mockManagement).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(mockManagement).toHaveBeenCalledTimes(3);
  });

  it("tries again a minute later while the control plane is not up, and then stops", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));
    scheduleDspWarmUp(0, 2);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(mockManagement).toHaveBeenCalledTimes(3);
  });
});

describe("when the server warms up", () => {
  const live = {
    NODE_ENV: "production",
    EDC_MANAGEMENT_URL: "http://mvhd-controlplane:8081/api/mgmt",
  } as unknown as NodeJS.ProcessEnv;

  it("in a production server that talks to a connector", () => {
    expect(shouldWarmUp(live)).toBe(true);
  });

  it("never offline, on the static site, without a connector, in dev, or when switched off", () => {
    expect(shouldWarmUp({ ...live, LIVE_DEMO_OFFLINE: "true" })).toBe(false);
    expect(shouldWarmUp({ ...live, NEXT_PUBLIC_STATIC_EXPORT: "true" })).toBe(
      false,
    );
    expect(shouldWarmUp({ ...live, EDC_MANAGEMENT_URL: "" })).toBe(false);
    expect(
      shouldWarmUp({ ...live, NODE_ENV: "development" } as NodeJS.ProcessEnv),
    ).toBe(false);
    expect(shouldWarmUp({ ...live, EDC_WARMUP: "false" })).toBe(false);
  });
});
