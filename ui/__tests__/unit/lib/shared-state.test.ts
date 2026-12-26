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
 * What the UI's replicas share (ADR-126), in this process and through the
 * proxy: the same rules, and nothing in the store that the proxy could read
 * or forge.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetSharedStateForTests,
  changeState,
  readState,
  StateUnavailableError,
} from "@/lib/shared-state";
import { fakeStateStore } from "../../fixtures/fake-state-store";

type Doc = { n: number; who?: string };

let store: ReturnType<typeof fakeStateStore>;

beforeEach(() => {
  __resetSharedStateForTests();
  store = fakeStateStore();
  vi.stubGlobal("fetch", vi.fn(store.fetcher));
  vi.stubEnv("NEXTAUTH_SECRET", "a-secret-of-the-hub");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe.each([
  ["in this process", ""],
  ["through the proxy", "proxy"],
])("shared state %s", (_name, mode) => {
  beforeEach(() => {
    vi.stubEnv("UI_STATE_STORE", mode);
  });

  it("reads back what was written, and nothing for an unknown id", async () => {
    await changeState<Doc>("t", "a", () => ({ n: 1 }), 1000);
    expect(await readState<Doc>("t", "a")).toEqual({ n: 1 });
    expect(await readState<Doc>("t", "b")).toBeUndefined();
    expect(await readState<Doc>("u", "a")).toBeUndefined();
  });

  it("leaves the entry alone when the change returns undefined", async () => {
    await changeState<Doc>("t", "a", () => ({ n: 1 }), 1000);
    expect(await changeState<Doc>("t", "a", () => undefined)).toBeUndefined();
    expect(await readState<Doc>("t", "a")).toEqual({ n: 1 });
  });

  it("loses no write when many change one entry at once", async () => {
    await Promise.all(
      Array.from({ length: 5 }, () =>
        changeState<Doc>("t", "a", (d) => ({ n: (d?.n ?? 0) + 1 }), 1000),
      ),
    );
    expect(await readState<Doc>("t", "a")).toEqual({ n: 5 });
  });

  it("expires an entry, and a change without a lifetime does not extend it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await changeState<Doc>("t", "a", () => ({ n: 1 }), 1000);
    vi.setSystemTime(Date.now() + 900);
    await changeState<Doc>("t", "a", (d) => ({ n: d!.n + 1 }));
    expect(await readState<Doc>("t", "a")).toEqual({ n: 2 });
    vi.setSystemTime(Date.now() + 100);
    expect(await readState<Doc>("t", "a")).toBeUndefined();
  });
});

describe("through the proxy", () => {
  beforeEach(() => {
    vi.stubEnv("UI_STATE_STORE", "proxy");
  });

  it("hands the proxy neither the value nor the id", async () => {
    await changeState<Doc>("t", "sid-1", () => ({ n: 1, who: "kb-x" }), 1000);
    const [[key, row]] = [...store.rows];
    expect(key).toMatch(/^t:[0-9a-f]{64}$/);
    expect(store.urls.join()).not.toContain("sid-1");
    expect(Buffer.from(row.value, "base64").toString("latin1")).not.toContain(
      "kb-x",
    );
  });

  it("does not accept a forged value, one of another entry, or one under another secret", async () => {
    await changeState<Doc>("t", "a", () => ({ n: 1 }), 1000);
    await changeState<Doc>("t", "b", () => ({ n: 2 }), 1000);
    const [a, b] = [...store.rows.values()];
    a.value = b.value;
    expect(await readState<Doc>("t", "a")).toBeUndefined();
    a.value = Buffer.from(JSON.stringify({ n: 9 })).toString("base64");
    expect(await readState<Doc>("t", "a")).toBeUndefined();
    vi.stubEnv("NEXTAUTH_SECRET", "rotated");
    expect(await readState<Doc>("t", "b")).toBeUndefined();
    // and such an entry can be replaced
    await changeState<Doc>("t", "b", () => ({ n: 3 }), 1000);
    expect(await readState<Doc>("t", "b")).toEqual({ n: 3 });
  });

  it("decides again on the newer value when another replica wrote in between", async () => {
    await changeState<Doc>("t", "a", () => ({ n: 1 }), 1000);
    store.beforeNextWrite(async () => {
      await changeState<Doc>("t", "a", () => ({ n: 2 }));
    });
    const seen: number[] = [];
    await changeState<Doc>("t", "a", (d) => {
      seen.push(d!.n);
      return d!.n === 1 ? { n: 10 } : undefined;
    });
    expect(seen).toEqual([1, 2]);
    expect(await readState<Doc>("t", "a")).toEqual({ n: 2 });
  });

  it.each([
    ["is down", () => Promise.reject(new Error("ECONNREFUSED"))],
    ["fails", async () => new Response("{}", { status: 500 })],
    [
      "is a proxy without this route",
      async () => new Response("<pre>Cannot GET</pre>", { status: 404 }),
    ],
  ])("says so when the store %s, not that the entry is gone", async (_n, f) => {
    vi.stubGlobal("fetch", vi.fn(f));
    await expect(readState("t", "a")).rejects.toThrow(StateUnavailableError);
    await expect(changeState("t", "a", () => ({}), 1000)).rejects.toThrow(
      StateUnavailableError,
    );
  });
});
