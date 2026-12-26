/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import pg from "pg";
import { logger } from "./logger.js";
import { taskDbConfig } from "./task-db-config.js";

let taskPool: pg.Pool | null = null;
let warnedUnconfigured = false;

/**
 * The proxy's one pool on the task database, or null when it is not
 * configured (logged once). The task list (routes/tasks.ts) and the UI's
 * shared state (routes/ui-state.ts) draw on it together: Azure's Postgres has
 * 35 connections for users and a load run used 30 of them (ADR-126).
 */
export function getTaskPool(): pg.Pool | null {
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
