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
 * The neo4j-proxy's `/ui-state/:key` as the UI sees it, in memory: what
 * services/neo4j-proxy/src/routes/ui-state.ts answers, for a stubbed `fetch`.
 */
export interface StoredRow {
  value: string;
  version: number;
  expiresAt: number;
}

export function fakeStateStore() {
  const rows = new Map<string, StoredRow>();
  const urls: string[] = [];
  /** Runs before a write is applied, to put another writer in between. */
  let beforeWrite: (() => Promise<void> | void) | undefined;

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status });

  const fetcher = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = String(input);
    urls.push(url);
    const key = /\/ui-state\/([a-z]+:[0-9a-f]{64})$/.exec(url)?.[1];
    if (!key) return json(400, { error: "Not a state key" });
    const live = () => {
      const row = rows.get(key);
      return row && row.expiresAt > Date.now() ? row : undefined;
    };
    if (init?.method !== "PUT") {
      const row = live();
      return row
        ? json(200, { value: row.value, version: row.version })
        : json(404, { error: "Not found" });
    }
    const hook = beforeWrite;
    beforeWrite = undefined;
    await hook?.();
    const { value, version, ttlMs } = JSON.parse(String(init.body)) as {
      value: string;
      version: number;
      ttlMs?: number;
    };
    const row = live();
    if ((row?.version ?? 0) !== version) return json(409, { error: "Changed" });
    rows.set(key, {
      value,
      version: version + 1,
      expiresAt:
        ttlMs === undefined ? (row as StoredRow).expiresAt : Date.now() + ttlMs,
    });
    return json(200, { version: version + 1 });
  };

  return {
    rows,
    urls,
    fetcher,
    beforeNextWrite(hook: () => Promise<void> | void) {
      beforeWrite = hook;
    },
  };
}
