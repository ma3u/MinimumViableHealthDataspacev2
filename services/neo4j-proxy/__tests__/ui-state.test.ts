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
 * /ui-state/:key, what the UI's replicas share (ADR-126). pg is mocked here;
 * the statements ran against a real Postgres in the PR's two-replica check.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import supertest from "supertest";
import type { Express } from "express";

const query = vi.fn();
vi.mock("pg", () => ({
  default: {
    Pool: class {
      query = query;
    },
  },
}));

const saved = { ...process.env };
const KEY = `eudi:${"a".repeat(64)}`;
let app: Express;

beforeAll(async () => {
  process.env.TASK_DB_URL = "postgresql://u:p@db:5432/taskdb";
  process.env.RATE_LIMIT_PARTICIPANT_MAX = "2";
  ({ app } = await import("../src/app.js"));
  await import("../src/routes/ui-state.js");
});

afterAll(() => {
  process.env = saved;
});

beforeEach(() => {
  query.mockReset();
  query.mockResolvedValue({ rows: [] });
});

const put = (body: object, key = KEY) =>
  supertest(app).put(`/ui-state/${key}`).send(body);
const statements = () => query.mock.calls.map((c) => String(c[0]));

describe("GET /ui-state/:key", () => {
  it("keeps its rows out of the write-ahead log and so out of every backup", async () => {
    await supertest(app).get(`/ui-state/${KEY}`);
    expect(statements()[0]).toContain("CREATE UNLOGGED TABLE IF NOT EXISTS");
  });

  it("answers the value and its version, asking only for a live row", async () => {
    query.mockResolvedValue({ rows: [{ value: "sealed", version: 3 }] });
    const res = await supertest(app).get(`/ui-state/${KEY}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ value: "sealed", version: 3 });
    expect(statements().at(-1)).toContain("expires_at > now()");
  });

  it("answers 404 with the error the UI tells from a missing route", async () => {
    const res = await supertest(app).get(`/ui-state/${KEY}`);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found" });
  });

  it("refuses a key that is not a hash, without asking the database", async () => {
    const res = await supertest(app).get("/ui-state/eudi:my-sid");
    expect(res.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("answers 500 when the database does not", async () => {
    query.mockRejectedValue(new Error("gone"));
    expect((await supertest(app).get(`/ui-state/${KEY}`)).status).toBe(500);
  });
});

describe("PUT /ui-state/:key", () => {
  it("creates at version 0 with a lifetime", async () => {
    query.mockResolvedValue({ rows: [{ version: 1 }] });
    const res = await put({ value: "v", version: 0, ttlMs: 1000 });
    expect(res.body).toEqual({ version: 1 });
    expect(query.mock.calls.at(-1)?.[1]).toEqual([KEY, "v", 1000]);
    expect(statements().at(-1)).toContain("INSERT INTO ui_state");
  });

  it("changes only over the version read, and keeps the lifetime", async () => {
    query.mockResolvedValue({ rows: [{ version: 3 }] });
    expect((await put({ value: "v", version: 2 })).body).toEqual({
      version: 3,
    });
    expect(query.mock.calls.at(-1)?.[1]).toEqual([KEY, "v", null, 2]);
    expect(statements().at(-1)).toContain("version = $4");
  });

  it("answers 409 when no row was at that version", async () => {
    expect((await put({ value: "v", version: 2 })).status).toBe(409);
  });

  it.each([
    ["no value", { version: 1 }],
    ["an empty value", { value: "", version: 1 }],
    ["a value over the limit", { value: "x".repeat(90_001), version: 1 }],
    ["no version", { value: "v" }],
    ["a new entry without a lifetime", { value: "v", version: 0 }],
    ["a lifetime over a day", { value: "v", version: 0, ttlMs: 86_400_001 }],
    ["a lifetime of nothing", { value: "v", version: 0, ttlMs: 0 }],
  ])("refuses %s", async (_name, body) => {
    expect((await put(body)).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("does not count against the general limit of the UI's address", async () => {
    query.mockResolvedValue({ rows: [{ version: 3 }] });
    for (let i = 0; i < 4; i++) {
      expect((await put({ value: "v", version: 2 })).status).toBe(200);
    }
  });
});
