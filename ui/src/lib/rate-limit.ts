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
 * A sliding-window limit kept in memory, per replica: at most `perKey`
 * calls per key and `inTotal` calls overall within `windowMs`. Enough for an
 * anonymous form (ADR-048); not a shared or durable quota.
 *
 * A call with the key `null` has no known caller: it counts toward `inTotal`
 * only.
 */
export function createRateLimiter(opts: {
  windowMs: number;
  perKey: number;
  inTotal: number;
}) {
  const byKey = new Map<string, number[]>();
  let all: number[] = [];

  return {
    /** Counts the call and returns true, or returns false over the limit. */
    allow(key: string | null, now: number = Date.now()): boolean {
      all = all.filter((t) => now - t < opts.windowMs);
      if (key === null) {
        if (all.length >= opts.inTotal) return false;
        all.push(now);
        return true;
      }
      const mine = (byKey.get(key) ?? []).filter(
        (t) => now - t < opts.windowMs,
      );
      if (mine.length >= opts.perKey || all.length >= opts.inTotal) {
        if (mine.length) byKey.set(key, mine);
        else byKey.delete(key);
        return false;
      }
      mine.push(now);
      byKey.set(key, mine);
      all.push(now);
      return true;
    },
    reset(): void {
      byKey.clear();
      all = [];
    },
  };
}
