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
 * ADR-069: the SPE workspaces run on Azure as ACI confidential container
 * groups, and the morning start brings them up while the proxy is already
 * running; a workspace answers only once it has attested and loaded. The proxy
 * used to try SPE-2 once and then run without it all day; connectSpe2() keeps
 * trying until SPE-2 answers, and leaves no driver behind when it never does.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Driver } from "neo4j-driver";
import { connectSpe2, getSpeDrivers, Nudge, setSpe2Driver } from "../src/db.js";

function fakeDriver(
  answers: boolean,
  address = "mvhd-spe-2-b53a0449.westeurope.azurecontainer.io:7687",
) {
  return {
    getServerInfo: answers
      ? vi.fn().mockResolvedValue({ address })
      : vi.fn().mockRejectedValue(new Error("ServiceUnavailable")),
    close: vi.fn().mockResolvedValue(undefined),
  };
}

beforeEach(() => {
  setSpe2Driver(null);
});

describe("connectSpe2", () => {
  it("keeps trying until SPE-2 answers, then federates over it", async () => {
    const drivers = [fakeDriver(false), fakeDriver(false), fakeDriver(true)];
    let made = 0;
    const sleep = vi.fn().mockResolvedValue(undefined);
    const onConnected = vi.fn();

    const ok = await connectSpe2({
      create: () => drivers[made++] as unknown as Driver,
      attempts: 5,
      intervalMs: 15000,
      sleep,
      onConnected,
    });

    expect(ok).toBe(true);
    expect(made).toBe(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(15000);
    // The drivers that never connected are closed, the one that did is kept.
    expect(drivers[0].close).toHaveBeenCalled();
    expect(drivers[1].close).toHaveBeenCalled();
    expect(drivers[2].close).not.toHaveBeenCalled();
    expect(onConnected).toHaveBeenCalledWith(
      "mvhd-spe-2-b53a0449.westeurope.azurecontainer.io:7687",
      3,
    );
    expect(getSpeDrivers().map((s) => s.label)).toEqual(["SPE-1", "SPE-2"]);
  });

  it("gives up after the last attempt and leaves SPE-1 alone", async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    const onGiveUp = vi.fn();
    const made: ReturnType<typeof fakeDriver>[] = [];

    const ok = await connectSpe2({
      create: () => {
        const d = fakeDriver(false);
        made.push(d);
        return d as unknown as Driver;
      },
      attempts: 3,
      intervalMs: 10,
      sleep,
      onGiveUp,
    });

    expect(ok).toBe(false);
    expect(made).toHaveLength(3);
    // No wait after the last attempt.
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(onGiveUp).toHaveBeenCalledWith(expect.any(Error));
    expect(made.every((d) => d.close.mock.calls.length === 1)).toBe(true);
    expect(getSpeDrivers().map((s) => s.label)).toEqual(["SPE-1"]);
  });

  it("connects on the first attempt without waiting", async () => {
    const sleep = vi.fn();
    const ok = await connectSpe2({
      create: () => fakeDriver(true) as unknown as Driver,
      attempts: 1,
      intervalMs: 0,
      sleep,
    });
    expect(ok).toBe(true);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("backs off 15 s, 30 s, then 60 s at most, and logs the first failure once", async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    const onFirstFailure = vi.fn();
    const ok = await connectSpe2({
      create: () => fakeDriver(false) as unknown as Driver,
      attempts: 5,
      intervalMs: 15000,
      maxIntervalMs: 60000,
      sleep,
      onFirstFailure,
    });
    expect(ok).toBe(false);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([
      15000, 30000, 60000, 60000,
    ]);
    expect(onFirstFailure).toHaveBeenCalledOnce();
  });

  it("counts a try that never answers as failed after timeoutMs", async () => {
    const hung = {
      getServerInfo: vi.fn(() => new Promise(() => undefined)),
      close: vi.fn().mockResolvedValue(undefined),
    };
    const ok = await connectSpe2({
      create: () => hung as unknown as Driver,
      attempts: 1,
      intervalMs: 0,
      timeoutMs: 20,
    });
    expect(ok).toBe(false);
    expect(hung.close).toHaveBeenCalled();
  });

  // 2026-12-10: Neo4j in SPE-1 answered at 05:50:12 and the proxy, a minute
  // into its third wait, connected at 05:51:03.
  it("tries at once when nudged, and starts the back-off over", async () => {
    const nudge = new Nudge();
    const waits: number[] = [];
    // The first two waits run out; the third is cut short by a status read.
    const sleep = (ms: number) => {
      waits.push(ms);
      if (waits.length < 3) return Promise.resolve();
      if (waits.length === 3) queueMicrotask(() => nudge.now());
      return waits.length === 3
        ? new Promise<void>(() => undefined)
        : Promise.resolve();
    };
    const ok = await connectSpe2({
      create: () => fakeDriver(false) as unknown as Driver,
      attempts: 5,
      intervalMs: 15000,
      maxIntervalMs: 60000,
      sleep,
      nudge,
    });
    expect(ok).toBe(false);
    // 60 s was never slept through, and the wait after the nudge is 15 s again.
    expect(waits).toEqual([15000, 30000, 60000, 15000]);
  });

  it("a nudge with no wait in progress does nothing, and a late timer ends no later wait", async () => {
    const nudge = new Nudge();
    nudge.now();
    let endFirst: () => void = () => undefined;
    const first = nudge.wait(
      1000,
      () => new Promise<void>((resolve) => (endFirst = resolve)),
    );
    nudge.now();
    expect(await first).toBe(true);
    const second = nudge.wait(1000, () => new Promise<void>(() => undefined));
    endFirst(); // the first wait's timer fires late
    const state = await Promise.race([
      second.then(() => "ended"),
      new Promise((resolve) => setTimeout(() => resolve("waiting"), 20)),
    ]);
    expect(state).toBe("waiting");
    nudge.now();
    expect(await second).toBe(true);
  });
});
