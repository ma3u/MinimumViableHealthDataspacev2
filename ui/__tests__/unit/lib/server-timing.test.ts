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
 * The Server-Timing header a route writes (lib/server-timing.ts), and the
 * load test reading it as written (load-tests/server-timing.js, #1451).
 */
import { describe, it, expect } from "vitest";
import { startServerTiming } from "@/lib/server-timing";
import {
  parseServerTiming,
  partsOf,
  slowestPart,
} from "../../../../load-tests/server-timing.js";

/** A clock the test moves by hand. */
function handClock() {
  let t = 1000;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

/** What GET /api/tasks writes for a call that waited on the participant read. */
async function slowParticipantRead() {
  const clock = handClock();
  const timing = startServerTiming(clock.now);
  clock.advance(2); // the session check
  await timing.time("participants", async () => clock.advance(812.46));
  const listsDone = timing.start("lists");
  clock.advance(96.21);
  listsDone("4 of 12 from the connector");
  clock.advance(19.3); // building the answer
  return timing.header();
}

describe("startServerTiming", () => {
  it("lists the parts in the order they ended, then the total, to one decimal", async () => {
    expect(await slowParticipantRead()).toBe(
      'participants;dur=812.5, lists;dur=96.2;desc="4 of 12 from the connector", total;dur=930',
    );
  });

  it("times a part that fails and passes the failure on", async () => {
    const clock = handClock();
    const timing = startServerTiming(clock.now);
    await expect(
      timing.time("participants", async () => {
        clock.advance(5000);
        throw new Error("connect ECONNREFUSED");
      }),
    ).rejects.toThrow("ECONNREFUSED");
    expect(timing.header()).toBe("participants;dur=5000, total;dur=5000");
  });

  it("quotes a description and escapes its quotes and backslashes", () => {
    const timing = startServerTiming(handClock().now);
    timing.start("lists")('say "kept" \\ read');
    expect(timing.header()).toBe(
      'lists;dur=0;desc="say \\"kept\\" \\\\ read", total;dur=0',
    );
  });

  it("sets the header on the answer", () => {
    const timing = startServerTiming(handClock().now);
    const res = timing.stamp(new Response("{}"));
    expect(res.headers.get("Server-Timing")).toBe("total;dur=0");
  });
});

describe("the load test reads the header the route writes", () => {
  it("as the same parts, durations and description", async () => {
    expect(parseServerTiming(await slowParticipantRead())).toEqual([
      { name: "participants", dur: 812.5, desc: "" },
      { name: "lists", dur: 96.2, desc: "4 of 12 from the connector" },
      { name: "total", dur: 930, desc: "" },
    ]);
    const timing = startServerTiming(handClock().now);
    timing.start("lists")('say "kept" \\ read');
    expect(parseServerTiming(timing.header())[0].desc).toBe(
      'say "kept" \\ read',
    );
  });

  it("and tells the route's own rest, the time outside it and the slowest part", async () => {
    const parts = partsOf(parseServerTiming(await slowParticipantRead()), 1450);
    expect(parts.participants).toBe(812.5);
    expect(parts.lists).toBe(96.2);
    expect(parts.handler).toBeCloseTo(21.3, 6);
    expect(parts.outside).toBe(520);
    expect(slowestPart(parts)).toBe("participants");
    // A call that waited before the route started: a busy replica, the ingress.
    const queued = partsOf(
      parseServerTiming("participants;dur=20, total;dur=40"),
      2400,
    );
    expect(slowestPart(queued)).toBe("outside");
  });

  it("reads a quoted comma or semicolon, and no header as no parts", () => {
    expect(
      parseServerTiming('a;dur=1;desc="x, y; \\"z\\"", total;dur=2'),
    ).toEqual([
      { name: "a", dur: 1, desc: 'x, y; "z"' },
      { name: "total", dur: 2, desc: "" },
    ]);
    expect(parseServerTiming(undefined)).toEqual([]);
    expect(partsOf([], 100)).toEqual({});
    expect(slowestPart({})).toBeNull();
  });
});
