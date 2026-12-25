/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { type Request, type Response } from "express";
import pg from "pg";
import { app, generalLimiter } from "../app.js";
import { logger } from "../logger.js";
import { taskDbConfig } from "../task-db-config.js";

// ---- Persistent Task Management (Phase 13) ---------------------------------

let taskPool: pg.Pool | null = null;
let tableReady: Promise<void> | null = null;
let warnedUnconfigured = false;

/** The pool, or null when the task store is not configured (logged once). */
function getTaskPool(): pg.Pool | null {
  if (taskPool) return taskPool;
  const config = taskDbConfig();
  if (!config) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      logger.error(
        "task store not configured: set TASK_DB_URL or TASK_DB_HOST (#566)",
      );
    }
    return null;
  }
  taskPool = new pg.Pool(config);
  return taskPool;
}

/** Ensure the tasks table exists, once per process (was twice per request). */
function ensureTaskTable(pool: pg.Pool): Promise<void> {
  tableReady ??= createTaskTable(pool).catch((err: unknown) => {
    tableReady = null; // try again on the next request
    throw err;
  });
  return tableReady;
}

async function createTaskTable(pool: pg.Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tasks (
      id              TEXT PRIMARY KEY,
      type            TEXT NOT NULL CHECK (type IN ('negotiation', 'transfer')),
      participant     TEXT NOT NULL,
      participant_id  TEXT NOT NULL,
      asset           TEXT NOT NULL DEFAULT '',
      asset_id        TEXT NOT NULL DEFAULT '',
      state           TEXT NOT NULL DEFAULT 'REQUESTED',
      counter_party   TEXT NOT NULL DEFAULT '',
      timestamp_ms    BIGINT NOT NULL DEFAULT 0,
      contract_id     TEXT,
      transfer_type   TEXT,
      edr_available   BOOLEAN DEFAULT FALSE,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await pool.query(
    `CREATE INDEX IF NOT EXISTS idx_tasks_participant_id ON tasks(participant_id)`,
  );
}

const EMPTY_COUNTS = { total: 0, negotiations: 0, transfers: 0, active: 0 };

interface TaskRow {
  id: string;
  type: "negotiation" | "transfer";
  participant: string;
  participant_id: string;
  asset: string;
  asset_id: string;
  state: string;
  counter_party: string;
  timestamp_ms: string;
  contract_id: string | null;
  transfer_type: string | null;
  edr_available: boolean;
}

/** A task as GET /api/tasks sends it: a TaskRow, its timestamp a number. */
type SyncTask = { id: string } & Record<string, unknown>;

function isSyncTask(task: unknown): task is SyncTask {
  const id = (task as { id?: unknown } | null)?.id;
  return typeof id === "string" && id !== "";
}

/**
 * The whole list in one statement. A task whose state, timestamp, contract,
 * transfer type and EDR flag are what the store holds is not written again.
 * The rows go in in the order of their ids, so two syncs at once (two UI
 * replicas) take their row locks in the same order and cannot deadlock.
 */
const SYNC_TASKS_SQL = `
  INSERT INTO tasks AS cur (id, type, participant, participant_id, asset,
    asset_id, state, counter_party, timestamp_ms, contract_id, transfer_type,
    edr_available)
  SELECT t.id, t.type, t.participant, t.participant_id, t.asset, t.asset_id,
    t.state, t.counter_party, t.timestamp_ms, t.contract_id, t.transfer_type,
    COALESCE(t.edr_available, FALSE)
  FROM jsonb_to_recordset($1::jsonb) AS t(id TEXT, type TEXT, participant TEXT,
    participant_id TEXT, asset TEXT, asset_id TEXT, state TEXT,
    counter_party TEXT, timestamp_ms BIGINT, contract_id TEXT,
    transfer_type TEXT, edr_available BOOLEAN)
  ORDER BY t.id
  ON CONFLICT (id) DO UPDATE SET
    state = EXCLUDED.state,
    timestamp_ms = EXCLUDED.timestamp_ms,
    contract_id = EXCLUDED.contract_id,
    transfer_type = EXCLUDED.transfer_type,
    edr_available = EXCLUDED.edr_available,
    updated_at = now()
  WHERE (cur.state, cur.timestamp_ms, cur.contract_id, cur.transfer_type,
      cur.edr_available)
    IS DISTINCT FROM (EXCLUDED.state, EXCLUDED.timestamp_ms,
      EXCLUDED.contract_id, EXCLUDED.transfer_type, EXCLUDED.edr_available)`;

/**
 * POST /tasks/sync: the task list GET /api/tasks read from the connector,
 * written to PostgreSQL. Body: { tasks: Task[] }
 *
 * One statement for the list (SYNC_TASKS_SQL). It was one statement per task,
 * each awaited before the next: up to 500 round trips to the Flexible Server,
 * and the task list waited for them on every call (#1451). An id the list
 * holds twice is written once, from its last entry: a statement cannot change
 * a row twice.
 *
 * Answers { upserted, written }: the tasks it took, and how many of them it
 * inserted or changed. Both task routes name the general limit themselves, so
 * that it shows on the routes that reach PostgreSQL; app.ts does not count
 * them a second time.
 */
app.post("/tasks/sync", generalLimiter, async (req: Request, res: Response) => {
  const pool = getTaskPool();
  if (!pool) {
    res.status(503).json({ error: "Task store not configured" });
    return;
  }
  const tasks: unknown = req.body?.tasks ?? [];
  if (!Array.isArray(tasks) || !tasks.every(isSyncTask)) {
    res
      .status(400)
      .json({ error: "Body must be { tasks: [...] }, each with a string id" });
    return;
  }
  const unique = [...new Map(tasks.map((t) => [t.id, t])).values()];
  if (unique.length === 0) {
    res.json({ upserted: 0, written: 0 });
    return;
  }
  try {
    await ensureTaskTable(pool);
    const result = await pool.query(SYNC_TASKS_SQL, [JSON.stringify(unique)]);
    res.json({ upserted: unique.length, written: result.rowCount ?? 0 });
  } catch (err) {
    logger.error({ err }, "tasks sync failed");
    res.status(500).json({ error: "Failed to sync tasks" });
  }
});

/**
 * GET /tasks: every persisted task from PostgreSQL, newest first.
 * Query params: ?participantId=<ctx> (optional filter)
 */
app.get("/tasks", generalLimiter, async (req: Request, res: Response) => {
  const pool = getTaskPool();
  if (!pool) {
    res.status(503).json({
      error: "Task store not configured",
      tasks: [],
      counts: EMPTY_COUNTS,
    });
    return;
  }
  try {
    await ensureTaskTable(pool);
    const participantId = req.query.participantId as string | undefined;

    let query = "SELECT * FROM tasks";
    const params: string[] = [];
    if (participantId) {
      query += " WHERE participant_id = $1";
      params.push(participantId);
    }
    query += " ORDER BY timestamp_ms DESC";

    const result = await pool.query(query, params);
    const tasks = result.rows.map((r: TaskRow) => ({
      id: r.id,
      type: r.type,
      participant: r.participant,
      participantId: r.participant_id,
      asset: r.asset,
      assetId: r.asset_id,
      state: r.state,
      counterParty: r.counter_party,
      timestamp: parseInt(r.timestamp_ms as string, 10) || 0,
      contractId: r.contract_id,
      transferType: r.transfer_type,
      edrAvailable: r.edr_available,
    }));

    const active = tasks.filter(
      (t: { state: string }) =>
        !["FINALIZED", "COMPLETED", "TERMINATED", "ERROR"].includes(
          t.state?.toUpperCase() || "",
        ),
    ).length;

    res.json({
      tasks,
      counts: {
        total: tasks.length,
        negotiations: tasks.filter(
          (t: { type: string }) => t.type === "negotiation",
        ).length,
        transfers: tasks.filter((t: { type: string }) => t.type === "transfer")
          .length,
        active,
      },
    });
  } catch (err) {
    logger.error({ err }, "tasks query failed");
    res.status(500).json({
      error: "Failed to retrieve tasks",
      tasks: [],
      counts: EMPTY_COUNTS,
    });
  }
});
