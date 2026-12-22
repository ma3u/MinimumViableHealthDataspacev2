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
 * Tiny in-memory stale-while-revalidate cache for slow server routes.
 *
 * - First call for a key blocks until the loader resolves. Callers that
 *   arrive while it runs wait for the same load: under load test, 50 users
 *   opening /graph at once ran the 34-query graph build 50 times (#540).
 * - Subsequent calls within TTL return the cached value immediately.
 * - After TTL expires, callers receive the stale value and a background
 *   refresh fires; the next caller after refresh sees the new value.
 *
 * In-memory, per process: each UI replica keeps its own copy and loads it
 * once per TTL, which suits read-mostly answers that may be a minute old.
 * Not for state one request writes and another reads (docs/gotchas.md,
 * 2026-10-04). The caller-supplied key should encode anything that varies
 * per request (auth role, query params).
 *
 * shareRecent() below is the strict kind: an answer kept for a few seconds,
 * never served older, and dropped by forgetRecent() when a request changes it.
 */

interface CacheEntry<T> {
  value: T;
  freshUntil: number; // epoch ms
  refreshing?: Promise<T>;
}

const cache = new Map<string, CacheEntry<unknown>>();
const loading = new Map<string, Promise<unknown>>();

export async function cached<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  const entry = cache.get(key) as CacheEntry<T> | undefined;

  if (entry && entry.freshUntil > now) {
    return entry.value;
  }

  // Stale-but-present: serve stale, kick off background refresh once.
  if (entry) {
    if (!entry.refreshing) {
      entry.refreshing = loader()
        .then((v) => {
          cache.set(key, { value: v, freshUntil: Date.now() + ttlMs });
          return v;
        })
        .catch(() => {
          // Refresh failed: keep the stale entry so callers don't get a
          // stampede of failures, and let a later caller retry. Not
          // rethrown: nobody awaits this promise, so a rethrow would be an
          // unhandled rejection.
          entry.refreshing = undefined;
          return entry.value;
        });
    }
    return entry.value;
  }

  // Cold cache: wait for the loader, the same one for every caller.
  const pending = loading.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const load = loader()
    .then((value) => {
      cache.set(key, { value, freshUntil: Date.now() + ttlMs });
      return value;
    })
    .finally(() => loading.delete(key));
  loading.set(key, load);
  return load;
}

/**
 * Drops a key, so the next caller loads it afresh. For an answer the caller
 * has found to be wrong, such as a participant context the connector no
 * longer has.
 */
export function forget(key: string) {
  cache.delete(key);
  loading.delete(key);
}

interface Recent {
  value: unknown;
  /** Epoch ms from which the answer is no longer served. */
  until: number;
}

const recent = new Map<string, Recent>();
const recentLoads = new Map<string, Promise<unknown>>();
/** The most answers shareRecent() keeps at once; past it the oldest go. */
const MAX_RECENT = 100;

function keepRecent(key: string, value: unknown, maxAgeMs: number) {
  const now = Date.now();
  // Set anew, so the map stays in the order the answers came in.
  recent.delete(key);
  recent.set(key, { value, until: now + maxAgeMs });
  if (recent.size <= MAX_RECENT) return;
  for (const [k, entry] of recent) {
    if (entry.until <= now) recent.delete(k);
  }
  for (const k of recent.keys()) {
    if (recent.size <= MAX_RECENT) break;
    recent.delete(k);
  }
}

/**
 * One load at a time per key, and its answer kept for `maxAgeMs` after it
 * came: callers in that time get it without a load, callers that arrive
 * while a load runs get that load's answer, and the first caller after it
 * waits for a new load. Unlike cached(), nothing older than `maxAgeMs` is
 * ever served, however long nobody asked. A failed load is not kept, so the
 * next caller tries again. For reads many callers make at the same moment
 * that may be a few seconds old, such as a participant's transfer list or a
 * provider's DSP catalogue (lib/edc/kept-reads.ts). The caller-supplied key
 * encodes everything the answer depends on.
 */
export function shareRecent<T>(
  key: string,
  maxAgeMs: number,
  loader: () => Promise<T>,
): Promise<T> {
  const kept = recent.get(key);
  if (kept) {
    if (kept.until > Date.now()) return Promise.resolve(kept.value as T);
    recent.delete(key);
  }
  const pending = recentLoads.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const load: Promise<T> = loader()
    .then((value) => {
      // A load forgetRecent() let go of may have read before the change
      // that let it go: its own callers get the answer, nobody after them.
      if (recentLoads.get(key) === load) keepRecent(key, value, maxAgeMs);
      return value;
    })
    .finally(() => {
      if (recentLoads.get(key) === load) recentLoads.delete(key);
    });
  recentLoads.set(key, load);
  return load;
}

/**
 * Drops what shareRecent() keeps under every key that starts with `prefix`,
 * and lets go of the loads running for them: the next caller loads afresh,
 * and an answer read before the change is not kept. For a request that has
 * just changed what such a key answers, such as a transfer started for a
 * participant.
 */
export function forgetRecent(prefix: string) {
  for (const key of [...recent.keys()]) {
    if (key.startsWith(prefix)) recent.delete(key);
  }
  for (const key of [...recentLoads.keys()]) {
    if (key.startsWith(prefix)) recentLoads.delete(key);
  }
}

/** Test-only helper to clear the cache between specs. */
export function __resetCacheForTests() {
  cache.clear();
  loading.clear();
  recent.clear();
  recentLoads.clear();
}
