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
 * A route's own account of where its time went, as a `Server-Timing` header
 * (W3C Server Timing, https://www.w3.org/TR/server-timing/). The browser
 * shows it in the network panel; the load test reads it to tell which part
 * each slow call waited for (load-tests/server-timing.js, #1451).
 *
 * Durations are milliseconds with one decimal. `total` comes last: the time
 * from `startServerTiming()` to the header, so what the named parts leave
 * out (the session check, building the answer) is `total` minus them.
 */

interface Entry {
  name: string;
  dur: number;
  desc?: string;
}

export interface ServerTiming {
  /**
   * Starts the part `name`. It ends when the returned function is called,
   * with an optional description.
   */
  start(name: string): (desc?: string) => void;
  /** Runs `work` and records how long it took as `name`, also when it fails. */
  time<T>(name: string, work: () => Promise<T>): Promise<T>;
  /** The header: every part in the order it ended, then `total`. */
  header(): string;
  /** Sets the header on `res` and returns it. */
  stamp<R extends Response>(res: R): R;
}

const ms = (value: number) => Math.round(value * 10) / 10;

const quoted = (text: string) => `"${text.replace(/["\\]/g, "\\$&")}"`;

const format = ({ name, dur, desc }: Entry) =>
  `${name};dur=${ms(dur)}${desc === undefined ? "" : `;desc=${quoted(desc)}`}`;

/** Starts the clock for one call; `now` is there for the tests. */
export function startServerTiming(
  now: () => number = () => performance.now(),
): ServerTiming {
  const began = now();
  const entries: Entry[] = [];
  const timing: ServerTiming = {
    start(name) {
      const started = now();
      return (desc) => {
        entries.push({ name, dur: now() - started, desc });
      };
    },
    async time(name, work) {
      const end = timing.start(name);
      try {
        return await work();
      } finally {
        end();
      }
    },
    header() {
      return [...entries, { name: "total", dur: now() - began }]
        .map(format)
        .join(", ");
    },
    stamp(res) {
      res.headers.set("Server-Timing", timing.header());
      return res;
    },
  };
  return timing;
}
