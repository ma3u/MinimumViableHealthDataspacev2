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
 * Tests for /api/tasks/route.ts — Task aggregation API
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock edcClient
const mockManagement = vi.fn();
vi.mock("@/lib/edc", async (importOriginal) => ({
  edcClient: {
    management: (...args: unknown[]) => mockManagement(...args),
  },
  EDC_CONTEXT: "https://w3id.org/edc/v0.0.1/ns/",
  newestFirstQuery: (await importOriginal<typeof import("@/lib/edc")>())
    .newestFirstQuery,
}));

// Mock fetch for the task store (proxy) and the sync
const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { GET } from "@/app/api/tasks/route";
import { EdcApiError } from "@/lib/edc/client";
import { __resetCacheForTests } from "@/lib/server-cache";
import { __resetTaskStoreSyncForTests } from "@/lib/task-store-sync";

/** A plain request: the route reads only the load test header from it. */
const request = () => new Request("http://localhost/api/tasks");

describe("/api/tasks GET", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockResolvedValue({ ok: false }); // default: sync fails silently
    // Each context's lists are kept a few seconds (lib/edc/kept-reads.ts);
    // every test here starts from what the control plane answers it.
    __resetCacheForTests();
    __resetTaskStoreSyncForTests();
  });

  it("returns empty tasks when no participants found", async () => {
    mockManagement.mockResolvedValueOnce([]);
    const res = await GET(request());
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.source).toBe("edc");
    expect(data.tasks).toEqual([]);
    expect(data.counts).toEqual({
      total: 0,
      negotiations: 0,
      transfers: 0,
      active: 0,
    });
  });

  it("returns empty tasks when participants is not an array", async () => {
    mockManagement.mockResolvedValueOnce(null);
    const res = await GET(request());
    const data = await res.json();
    expect(data.tasks).toEqual([]);
  });

  it("aggregates negotiations from participants", async () => {
    mockManagement
      .mockResolvedValueOnce([
        {
          "@id": "ctx-1",
          participantId: "did:web:example.com:alpha-klinik",
        },
      ])
      // negotiations for ctx-1
      .mockResolvedValueOnce([
        {
          "@id": "neg-1",
          state: "FINALIZED",
          assetId: "fhir-r4-bundle",
          counterPartyId: "did:web:example.com:pharmaco",
          stateTimestamp: 1000,
          contractAgreementId: "contract-1",
        },
      ])
      // transfers for ctx-1
      .mockResolvedValueOnce([]);

    const res = await GET(request());
    const data = await res.json();

    expect(data.tasks).toHaveLength(1);
    expect(data.tasks[0].type).toBe("negotiation");
    expect(data.tasks[0].participant).toBe("AlphaKlinik Berlin");
    expect(data.tasks[0].state).toBe("FINALIZED");
    expect(data.tasks[0].counterParty).toContain("PharmaCo");
    expect(data.counts.negotiations).toBe(1);
    expect(data.counts.transfers).toBe(0);
  });

  it("aggregates transfers with EDR detection", async () => {
    mockManagement
      .mockResolvedValueOnce([
        { "@id": "ctx-2", participantId: "did:web:example.com:pharmaco" },
      ])
      .mockResolvedValueOnce([]) // negotiations
      .mockResolvedValueOnce([
        {
          "@id": "tx-1",
          state: "STARTED",
          assetId: "omop-cohort",
          stateTimestamp: 2000,
          contractId: "contract-2",
          counterPartyId: "did:web:example.com:alpha-klinik",
          contentDataAddress: {
            "https://w3id.org/edc/v0.0.1/ns/endpoint":
              "http://dp-omop:11012/pull",
          },
          transferType: "HttpData-PULL",
        },
      ]);

    const res = await GET(request());
    const data = await res.json();

    expect(data.tasks).toHaveLength(1);
    expect(data.tasks[0].type).toBe("transfer");
    expect(data.tasks[0].edrAvailable).toBe(true);
    expect(data.tasks[0].transferType).toBe("HttpData-PULL");
    expect(data.counts.active).toBe(1); // STARTED is active
  });

  it("marks EDR unavailable for non-STARTED transfers", async () => {
    mockManagement
      .mockResolvedValueOnce([{ "@id": "ctx-1", participantId: "test:did" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          "@id": "tx-2",
          state: "COMPLETED",
          assetId: "test-asset",
          stateTimestamp: 3000,
          contentDataAddress: {
            "https://w3id.org/edc/v0.0.1/ns/endpoint": "http://example.com",
          },
        },
      ]);

    const res = await GET(request());
    const data = await res.json();

    expect(data.tasks[0].edrAvailable).toBe(false);
    expect(data.counts.active).toBe(0); // COMPLETED is not active
  });

  it("sorts tasks by timestamp descending", async () => {
    mockManagement
      .mockResolvedValueOnce([{ "@id": "ctx-1", participantId: "did:1" }])
      .mockResolvedValueOnce([
        { "@id": "n1", state: "REQUESTED", stateTimestamp: 100, assetId: "a" },
        { "@id": "n2", state: "AGREED", stateTimestamp: 300, assetId: "b" },
        {
          "@id": "n3",
          state: "FINALIZED",
          stateTimestamp: 200,
          assetId: "c",
        },
      ])
      .mockResolvedValueOnce([]);

    const res = await GET(request());
    const data = await res.json();

    expect(data.tasks[0].timestamp).toBe(300);
    expect(data.tasks[1].timestamp).toBe(200);
    expect(data.tasks[2].timestamp).toBe(100);
  });

  it("handles edc-prefixed fields", async () => {
    mockManagement
      .mockResolvedValueOnce([{ "@id": "ctx-1", participantId: "did:1" }])
      .mockResolvedValueOnce([
        {
          "@id": "n4",
          "edc:state": "OFFERED",
          "edc:assetId": "my-asset",
          "edc:stateTimestamp": 500,
          "edc:counterPartyId": "did:web:example.com:lmc",
        },
      ])
      .mockResolvedValueOnce([]);

    const res = await GET(request());
    const data = await res.json();

    expect(data.tasks[0].state).toBe("OFFERED");
    expect(data.tasks[0].counterParty).toBe("Limburg Medical Centre"); // lmc → SLUG_NAMES["lmc"]
  });

  it("handles negotiation and transfer fetch failures gracefully", async () => {
    mockManagement
      .mockResolvedValueOnce([{ "@id": "ctx-1", participantId: "did:1" }])
      .mockRejectedValueOnce(new Error("EDC unavailable")) // negotiations fail
      .mockRejectedValueOnce(new Error("EDC unavailable")); // transfers fail

    const res = await GET(request());
    const data = await res.json();

    expect(data.tasks).toEqual([]);
    expect(data.counts.total).toBe(0);
  });

  it("serves the store's tasks, marked, when the connector is offline (#571)", async () => {
    mockManagement.mockRejectedValueOnce(new Error("Connection refused"));

    mockFetch
      // sync call won't happen
      // the task store
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            tasks: [{ id: "fallback-1", type: "negotiation" }],
            counts: { total: 1, negotiations: 1, transfers: 0, active: 0 },
          }),
      });

    const res = await GET(request());
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.tasks).toHaveLength(1);
    expect(data.tasks[0].id).toBe("fallback-1");
    expect(data.source).toBe("store");
    expect(data.backend).toEqual({ edc: "the connector could not be reached" });
  });

  it("answers 502 with both errors when the store fails too; never fixtures (#571)", async () => {
    mockManagement.mockRejectedValueOnce(
      new EdcApiError(
        "EDC POST /v5alpha/participants/ctx-x/contractnegotiations/request failed: 404 Not Found",
        404,
      ),
    );
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: () => Promise.resolve({ error: "must be owner of table tasks" }),
    });

    const res = await GET(request());
    const data = await res.json();

    expect(res.status).toBe(502);
    expect(data.tasks).toEqual([]);
    expect(data.backend).toEqual({
      edc: "the connector answered 404",
      store: "the task store answered 500",
    });
    expect(data.error).toContain("the connector answered 404");
    expect(data.error).toContain("the task store answered 500");
    // The connector's own message, with its management path, and what the
    // store's database said stay in the log (ADR-137).
    expect(JSON.stringify(data)).not.toContain("/v5alpha");
    expect(JSON.stringify(data)).not.toContain("must be owner");
  });

  it("answers 502 when the store cannot be reached at all", async () => {
    mockManagement.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    mockFetch.mockRejectedValueOnce(
      new TypeError("fetch failed: connect ECONNREFUSED 10.0.3.9:9090"),
    );

    const res = await GET(request());
    const data = await res.json();

    expect(res.status).toBe(502);
    expect(data.backend).toEqual({
      edc: "the connector could not be reached",
      store: "the task store could not be reached",
    });
    expect(JSON.stringify(data)).not.toContain("10.0.3.9");
  });

  it("passes a load test's run id on to the proxy (#519)", async () => {
    mockManagement.mockRejectedValueOnce(new Error("Connection refused"));
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ tasks: [], counts: {} }),
    });

    await GET(
      new Request("http://localhost/api/tasks", {
        headers: { "X-Load-Test": "20261005-load-local" },
      }),
    );

    const [, init] = mockFetch.mock.calls[0];
    expect(init.headers["X-Load-Test"]).toBe("20261005-load-local");
  });

  it("computes active count excluding terminal states", async () => {
    mockManagement
      .mockResolvedValueOnce([{ "@id": "ctx-1", participantId: "did:1" }])
      .mockResolvedValueOnce([
        { "@id": "n1", state: "REQUESTED", stateTimestamp: 1, assetId: "a" },
        { "@id": "n2", state: "FINALIZED", stateTimestamp: 2, assetId: "b" },
        { "@id": "n3", state: "TERMINATED", stateTimestamp: 3, assetId: "c" },
        { "@id": "n4", state: "AGREED", stateTimestamp: 4, assetId: "d" },
      ])
      .mockResolvedValueOnce([
        { "@id": "t1", state: "STARTED", stateTimestamp: 5, assetId: "e" },
        { "@id": "t2", state: "COMPLETED", stateTimestamp: 6, assetId: "f" },
      ]);

    const res = await GET(request());
    const data = await res.json();

    expect(data.counts.total).toBe(6);
    expect(data.counts.active).toBe(3); // REQUESTED + AGREED + STARTED
    expect(data.counts.negotiations).toBe(4);
    expect(data.counts.transfers).toBe(2);
  });
});

/**
 * The list the route read goes to the task store without the caller waiting
 * (lib/task-store-sync.ts), and each context's lists are its newest rows
 * (#1451).
 */
describe("/api/tasks, the newest rows and the task store (#1451)", () => {
  type Row = Record<string, unknown>;
  /** The negotiations the control plane holds for ctx-1. */
  let held: Row[];

  const syncCalls = () =>
    mockFetch.mock.calls.filter(([url]) => String(url).endsWith("/tasks/sync"));
  const synced = (call: number) =>
    (
      JSON.parse(syncCalls()[call][1].body as string) as {
        tasks: { id: string; state: string }[];
      }
    ).tasks.map((t) => `${t.id} ${t.state}`);
  /** Lets the syncs under way settle. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  /** A call that reads the lists afresh, as one TASK_LIST_KEPT_MS later. */
  const readAfresh = () => {
    __resetCacheForTests();
    return GET(request());
  };
  const holdState = (state: string, stateTimestamp: number) => {
    held = [{ "@id": "neg-1", state, assetId: "a", stateTimestamp }];
  };

  beforeEach(() => {
    mockManagement.mockReset();
    mockFetch.mockReset();
    __resetCacheForTests();
    __resetTaskStoreSyncForTests();
    holdState("REQUESTED", 1);
    mockManagement.mockImplementation(async (path: string) => {
      if (path === "/v5/participants")
        return [{ "@id": "ctx-1", participantId: "did:web:h:pharmaco" }];
      if (path.endsWith("/contractnegotiations/request"))
        return held.map((r) => ({ ...r }));
      return [];
    });
    mockFetch.mockResolvedValue({ ok: true, status: 200 });
  });

  it("asks each context for its newest 50 negotiations and transfers (#1076)", async () => {
    await GET(request());

    const queries = mockManagement.mock.calls
      .filter(([path]) => String(path).endsWith("/request"))
      .map(([, , body]) => body);
    expect(queries).toHaveLength(2);
    for (const query of queries) {
      expect(query).toMatchObject({
        "@type": "QuerySpec",
        sortField: "createdAt",
        sortOrder: "DESC",
        limit: 50,
        offset: 0,
      });
    }
  });

  it("answers without waiting for the task store", async () => {
    mockFetch.mockReturnValue(new Promise(() => {})); // the store never answers

    const res = await GET(request());

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.source).toBe("edc");
    expect(data.tasks.map((t: { id: string }) => t.id)).toEqual(["neg-1"]);
    expect(syncCalls()).toHaveLength(1);
  });

  it("answers when the store cannot be reached at all", async () => {
    mockFetch.mockRejectedValue(new Error("fetch failed"));

    const res = await GET(request());

    expect(res.status).toBe(200);
    expect((await res.json()).tasks).toHaveLength(1);
  });

  it("sends the store the caller's load test id and X-Caller (#519)", async () => {
    await GET(
      new Request("http://localhost/api/tasks", {
        headers: { "X-Load-Test": "20261225-load-local" },
      }),
    );

    const [, init] = syncCalls()[0];
    expect(init.method).toBe("POST");
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.headers["X-Load-Test"]).toBe("20261225-load-local");
    expect(init.headers["X-Caller"]).toMatch(/^[0-9a-f]{32}$/);
    expect(synced(0)).toEqual(["neg-1 REQUESTED"]);
  });

  it("does not send a list the store holds already", async () => {
    await GET(request());
    await settle();
    await readAfresh();
    await settle();

    expect(syncCalls()).toHaveLength(1);
  });

  it("sends the list again once it changed", async () => {
    await GET(request());
    await settle();
    holdState("FINALIZED", 2);
    await readAfresh();

    expect(syncCalls()).toHaveLength(2);
    expect(synced(1)).toEqual(["neg-1 FINALIZED"]);
  });

  it("keeps one sync under way; only the newest list waiting follows it", async () => {
    let answer!: (res: unknown) => void;
    mockFetch.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await GET(request());
    holdState("AGREED", 2);
    await readAfresh();
    holdState("FINALIZED", 3);
    await readAfresh();
    expect(syncCalls()).toHaveLength(1);

    answer({ ok: true, status: 200 });
    await vi.waitFor(() => expect(syncCalls()).toHaveLength(2));
    expect(synced(1)).toEqual(["neg-1 FINALIZED"]);
    await settle();
    expect(syncCalls()).toHaveLength(2);
  });

  it("sends the list again after a failed sync, and logs the failure once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      mockFetch.mockResolvedValue({ ok: false, status: 413 });
      await GET(request());
      await settle();
      await readAfresh();
      await settle();
      expect(syncCalls()).toHaveLength(2);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0].join(" ")).toContain("HTTP 413");

      // Once the store takes the list, the same list is not sent again.
      mockFetch.mockResolvedValue({ ok: true, status: 200 });
      await readAfresh();
      await settle();
      await readAfresh();
      await settle();
      expect(syncCalls()).toHaveLength(3);
    } finally {
      warn.mockRestore();
    }
  });
});
