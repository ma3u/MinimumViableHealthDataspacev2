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
 * POST /tasks/sync writes the task list GET /api/tasks read in one statement
 * (#1451). It was one statement per task, each awaited before the next, and a
 * list over the default 100 kB body limit (about 260 tasks) was refused before
 * it reached the store. The statement itself runs against a real Postgres in
 * the PR's check, not here: pg is mocked.
 */
import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  afterAll,
  beforeEach,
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
let app: Express;

beforeAll(async () => {
  process.env.TASK_DB_URL = "postgresql://u:p@db:5432/taskdb";
  // A caller the UI names in X-Caller gets 4 requests a minute here; callers
  // it does not name (every other test) keep a participant's 1,000.
  process.env.RATE_LIMIT_MAX = "4";
  ({ app } = await import("../src/app.js"));
  await import("../src/routes/tasks.js");
  // Last, as in index.ts: it answers every error, a refused body too.
  await import("../src/error-handler.js");
});

afterAll(() => {
  process.env = saved;
});

/** A task as GET /api/tasks sends it, about 390 bytes as JSON. */
const task = (id: string, state = "REQUESTED") => ({
  id,
  type: "negotiation",
  participant: "PharmaCo Research AG",
  participant_id: "0b6f5c3e-8f7d-4c2a-9a51-3d2e7f1c9b10",
  asset: "Fhir Patient Search",
  asset_id: "fhir-patient-search",
  state,
  counter_party: "AlphaKlinik Berlin",
  timestamp_ms: 1766660000000,
  contract_id: "6c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
  transfer_type: null,
  edr_available: false,
});
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const isSync = (sql: unknown) => String(sql).includes("jsonb_to_recordset");
const syncQueries = () => query.mock.calls.filter(([sql]) => isSync(sql));
const sent = (call = 0) =>
  JSON.parse(syncQueries()[call][1][0] as string) as {
    id: string;
    state: string;
  }[];
const sync = (body: unknown) =>
  supertest(app)
    .post("/tasks/sync")
    .send(body as object);

beforeEach(() => {
  query.mockReset();
  query.mockImplementation(async (sql: string) =>
    isSync(sql) ? { rowCount: 2, rows: [] } : { rowCount: 0, rows: [] },
  );
});

describe("POST /tasks/sync", () => {
  it("writes the whole list in one statement", async () => {
    const res = await sync({
      tasks: [task(uuid(1)), task(uuid(2)), task(uuid(3))],
    });

    expect(res.status).toBe(200);
    expect(syncQueries()).toHaveLength(1);
    expect(sent().map((t) => t.id)).toEqual([uuid(1), uuid(2), uuid(3)]);
    // It took three tasks; the statement inserted or changed two.
    expect(res.body).toEqual({ upserted: 3, written: 2 });
  });

  it("writes only what changed, the rows in the order of their ids", async () => {
    await sync({ tasks: [task(uuid(1))] });

    const [sql] = syncQueries()[0];
    expect(sql).toMatch(/WHERE \(cur\.state,[\s\S]+IS DISTINCT FROM/);
    expect(sql).toMatch(/ORDER BY t\.id\s+ON CONFLICT \(id\) DO UPDATE/);
  });

  it("writes an id listed twice once, from its last entry", async () => {
    const res = await sync({
      tasks: [
        task(uuid(1), "REQUESTED"),
        task(uuid(2)),
        task(uuid(1), "FINALIZED"),
      ],
    });

    expect(res.status).toBe(200);
    expect(sent().map((t) => `${t.id} ${t.state}`)).toEqual([
      `${uuid(1)} FINALIZED`,
      `${uuid(2)} REQUESTED`,
    ]);
    expect(res.body.upserted).toBe(2);
  });

  it("takes a list of 500 tasks, which the 100 kB default refused", async () => {
    const tasks = Array.from({ length: 500 }, (_, i) => task(uuid(i)));
    expect(JSON.stringify({ tasks }).length).toBeGreaterThan(100 * 1024);

    const res = await sync({ tasks });

    expect(res.status).toBe(200);
    expect(res.body.upserted).toBe(500);
    expect(sent()).toHaveLength(500);
  });

  it("still refuses a body over 1 MB, without a statement", async () => {
    const tasks = Array.from({ length: 3000 }, (_, i) => task(uuid(i)));
    expect(JSON.stringify({ tasks }).length).toBeGreaterThan(1024 * 1024);

    const res = await sync({ tasks });

    expect(res.status).toBe(500);
    expect(query).not.toHaveBeenCalled();
  });

  it("answers 400 for a body that is not a list of tasks with ids", async () => {
    for (const body of [
      { tasks: { id: uuid(1) } },
      { tasks: [{ state: "REQUESTED" }] },
      { tasks: [task(uuid(1)), null] },
      { tasks: [{ ...task(uuid(1)), id: "" }] },
    ]) {
      const res = await sync(body);
      expect(res.status).toBe(400);
      expect(res.body.error).toContain("string id");
    }
    expect(query).not.toHaveBeenCalled();
  });

  it("takes an empty list without touching the store", async () => {
    const res = await sync({ tasks: [] });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ upserted: 0, written: 0 });
    expect(query).not.toHaveBeenCalled();
  });

  it("answers 500 when the statement fails", async () => {
    query.mockImplementation(async (sql: string) => {
      if (isSync(sql)) throw new Error("deadlock detected");
      return { rowCount: 0, rows: [] };
    });

    const res = await sync({ tasks: [task(uuid(1))] });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "Failed to sync tasks" });
  });
});

describe("the task store's routes and the general limit", () => {
  // Counted twice, the third request would be refused; not limited, the fifth
  // would pass.
  it("counts each sync once against the caller's limit", async () => {
    const own = { "X-Caller": "a1".repeat(8) };
    for (let i = 1; i <= 4; i++) {
      const res = await sync({ tasks: [task(uuid(i))] }).set(own);
      expect(res.status, `sync ${i}`).toBe(200);
    }

    const fifth = await sync({ tasks: [task(uuid(5))] }).set(own);

    expect(fifth.status).toBe(429);
    expect(fifth.body.error).toMatch(/^Too many requests/);
    expect(syncQueries()).toHaveLength(4);
  });

  it("counts each read of the store once against the caller's limit", async () => {
    const own = { "X-Caller": "b2".repeat(8) };
    for (let i = 1; i <= 4; i++) {
      const res = await supertest(app).get("/tasks").set(own);
      expect(res.status, `read ${i}`).toBe(200);
    }

    const fifth = await supertest(app).get("/tasks").set(own);

    expect(fifth.status).toBe(429);
    expect(fifth.body.error).toMatch(/^Too many requests/);
  });
});
