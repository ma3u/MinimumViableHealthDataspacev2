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
import type pg from "pg";
import { app, uiStateLimiter } from "../app.js";
import { logger } from "../logger.js";
import { getTaskPool } from "../task-db.js";

// ---- What the UI's replicas share (ADR-126) --------------------------------
//
// A wallet sign-in in flight and the demonstrator's own records, which a
// request to one UI replica writes and a request to another reads. The proxy
// keeps them and cannot read them: the UI seals each value with a key of its
// own (ui/src/lib/shared-state.ts), and a key here is a hash. So this store
// needs no caller check to be safe against a forged sign-in, only against
// being filled: hence the size, the lifetime and the rate limit.

/** `<kind>:<sha-256>`: the caller's id itself never reaches the proxy. */
const KEY = /^[a-z]{1,20}:[0-9a-f]{64}$/;
const MAX_VALUE_LENGTH = 90_000;
const MAX_TTL_MS = 24 * 60 * 60 * 1000;
const SWEEP_MS = 60_000;

let tableReady: Promise<void> | null = null;
let sweeper: NodeJS.Timeout | null = null;

/**
 * UNLOGGED: the rows never enter the write-ahead log, so no backup and no
 * point-in-time restore holds a sign-in. A crash of the server empties the
 * table, which costs the sign-ins under way and nothing else.
 */
function ensureTable(pool: pg.Pool): Promise<void> {
  tableReady ??= pool
    .query(
      `CREATE UNLOGGED TABLE IF NOT EXISTS ui_state (
         key        TEXT PRIMARY KEY,
         value      TEXT NOT NULL,
         version    INTEGER NOT NULL,
         expires_at TIMESTAMPTZ NOT NULL
       )`,
    )
    .then(() => undefined)
    .catch((err: unknown) => {
      tableReady = null; // try again on the next request
      throw err;
    });
  return tableReady;
}

/** Deletes expired rows every minute. No read returns one before that either. */
function startSweeper(pool: pg.Pool): void {
  if (sweeper) return;
  sweeper = setInterval(() => {
    pool
      .query("DELETE FROM ui_state WHERE expires_at <= now()")
      .catch((err: unknown) => logger.warn({ err }, "ui state sweep failed"));
  }, SWEEP_MS);
  sweeper.unref();
}

/** The pool, once the key is valid and the table is there; answers otherwise. */
async function ready(req: Request, res: Response): Promise<pg.Pool | null> {
  if (!KEY.test(String(req.params.key))) {
    res.status(400).json({ error: "Not a state key" });
    return null;
  }
  const pool = getTaskPool();
  if (!pool) {
    res.status(503).json({ error: "State store not configured" });
    return null;
  }
  await ensureTable(pool);
  // From the first call on, so rows a restarted proxy left behind go too.
  startSweeper(pool);
  return pool;
}

/** GET /ui-state/:key answers { value, version }, or 404 once it expired. */
app.get(
  "/ui-state/:key",
  uiStateLimiter,
  async (req: Request, res: Response) => {
    try {
      const pool = await ready(req, res);
      if (!pool) return;
      const { rows } = await pool.query(
        "SELECT value, version FROM ui_state WHERE key = $1 AND expires_at > now()",
        [req.params.key],
      );
      if (rows.length === 0) {
        res.status(404).json({ error: "Not found" });
        return;
      }
      res.json({ value: rows[0].value, version: rows[0].version });
    } catch (err) {
      logger.error({ err }, "ui state read failed");
      res.status(500).json({ error: "Failed to read state" });
    }
  },
);

/** A new key, or one whose row expired and was not swept yet. */
const CREATE_SQL = `
  INSERT INTO ui_state AS cur (key, value, version, expires_at)
  VALUES ($1, $2, 1, now() + $3::bigint * interval '1 millisecond')
  ON CONFLICT (key) DO UPDATE SET
    value = EXCLUDED.value,
    version = cur.version + 1,
    expires_at = EXCLUDED.expires_at
  WHERE cur.expires_at <= now()
  RETURNING version`;

/** Only over the version the caller read; without a lifetime the row keeps its own. */
const CHANGE_SQL = `
  UPDATE ui_state SET
    value = $2,
    version = version + 1,
    expires_at = CASE WHEN $3::bigint IS NULL THEN expires_at
      ELSE now() + $3::bigint * interval '1 millisecond' END
  WHERE key = $1 AND version = $4 AND expires_at > now()
  RETURNING version`;

/**
 * PUT /ui-state/:key with { value, version, ttlMs? } writes over the version
 * the caller read, 0 for "there was none". 409 when someone else wrote in
 * between or the row expired: the caller reads again and decides anew. That
 * is what makes a wallet sign-in single-use across replicas.
 */
app.put(
  "/ui-state/:key",
  uiStateLimiter,
  async (req: Request, res: Response) => {
    const { value, version, ttlMs } = (req.body ?? {}) as Record<
      string,
      unknown
    >;
    const lifetimeOk =
      ttlMs === undefined
        ? version !== 0
        : Number.isInteger(ttlMs) &&
          (ttlMs as number) > 0 &&
          (ttlMs as number) <= MAX_TTL_MS;
    if (
      typeof value !== "string" ||
      value.length === 0 ||
      value.length > MAX_VALUE_LENGTH ||
      !Number.isInteger(version) ||
      (version as number) < 0 ||
      !lifetimeOk
    ) {
      res.status(400).json({
        error: "Body must be { value, version, ttlMs }, within the limits",
      });
      return;
    }
    try {
      const pool = await ready(req, res);
      if (!pool) return;
      const { rows } =
        version === 0
          ? await pool.query(CREATE_SQL, [req.params.key, value, ttlMs])
          : await pool.query(CHANGE_SQL, [
              req.params.key,
              value,
              ttlMs ?? null,
              version,
            ]);
      if (rows.length === 0) {
        res.status(409).json({ error: "Changed or expired in the meantime" });
        return;
      }
      res.json({ version: rows[0].version });
    } catch (err) {
      logger.error({ err }, "ui state write failed");
      res.status(500).json({ error: "Failed to write state" });
    }
  },
);
