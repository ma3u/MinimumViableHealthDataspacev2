/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { NEO4J_PROXY_URL } from "@/lib/proxy";

/**
 * GET /api/tasks hands the list it read from the connector to the hub's task
 * store (POST /tasks/sync on the neo4j-proxy, Postgres behind it). The route
 * reads the store only when the connector cannot be reached.
 *
 * The route used to wait for the store on every call, while the proxy wrote
 * the list one statement per task: up to 500 round trips to Postgres before
 * the page had its answer. With the UI on whole cores the task list was still
 * the slowest route on Azure, at a median of 934 ms (#1451). Now nobody waits.
 * Per UI process the store gets a list it does not hold yet, one sync at a
 * time; a list that comes while one is under way follows it, only the newest.
 * A sync that fails is not remembered, so the next call sends the list again.
 */

/** A task as the store keeps it (services/neo4j-proxy/src/routes/tasks.ts). */
export interface TaskStoreRow {
  id: string;
  type: "negotiation" | "transfer";
  participant: string;
  participant_id: string;
  asset: string;
  asset_id: string;
  state: string;
  counter_party: string;
  timestamp_ms: number;
  contract_id: string | null;
  transfer_type: string | null;
  edr_available: boolean;
}

/** How long a sync may take before the hub stops waiting for its answer. */
export const TASK_SYNC_TIMEOUT_MS = 5_000;

interface Sync {
  body: string;
  headers: Record<string, string>;
}

/** The body of the last sync the store took. */
let stored: string | null = null;
/** The sync under way, if any. */
let inFlight: Promise<void> | null = null;
/** The newest list that came while a sync was under way. */
let waiting: Sync | null = null;
/** Whether the last sync failed: a failure is logged once, not on every call. */
let failing = false;

/**
 * Hands the list to the task store and returns at once. `headers` go with
 * the request: the caller's load test id and X-Caller (lib/proxy.ts).
 */
export function syncTaskStore(
  rows: TaskStoreRow[],
  headers: Record<string, string>,
): void {
  const body = JSON.stringify({ tasks: rows });
  if (body === stored) return;
  if (inFlight) {
    waiting = { body, headers };
    return;
  }
  inFlight = send({ body, headers });
}

async function send(sync: Sync): Promise<void> {
  try {
    const res = await fetch(`${NEO4J_PROXY_URL}/tasks/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...sync.headers },
      body: sync.body,
      signal: AbortSignal.timeout(TASK_SYNC_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    stored = sync.body;
    failing = false;
  } catch (err) {
    if (!failing) {
      console.warn(
        "Task store sync failed:",
        err instanceof Error ? err.message : String(err),
      );
    }
    failing = true;
  } finally {
    const next = waiting;
    waiting = null;
    inFlight = next && next.body !== stored ? send(next) : null;
  }
}

/** Test-only: forget what the store took and any sync under way. */
export function __resetTaskStoreSyncForTests() {
  stored = null;
  inFlight = null;
  waiting = null;
  failing = false;
}
