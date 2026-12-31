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
 * The transfer list and the catalogue request are kept for a short while
 * (lib/edc/kept-reads.ts), so the control plane's CPU goes to negotiations
 * (#1451, docs/loadtest/2026-12-edc-1-0-measurements.md, "What follows"):
 *
 * - GET /api/transfers keeps the control plane's page for a few seconds per
 *   participant and page; a transfer started for the participant drops it,
 *   and the demo rows are read on every call.
 * - The catalogue request keeps the provider's catalogue for 30 s per
 *   consumer context and provider, never across consumers, and keeps no
 *   failure, so the demo catalogue answers as before.
 * - GET /api/tasks keeps each participant context's negotiations and
 *   transfers for a few seconds and keeps no failure. A negotiation the hub
 *   starts drops that participant's negotiations, a transfer it starts drops
 *   their transfers. The contexts are read on every call, so a connector
 *   that cannot be reached still sends the page to the store (#571).
 */
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type MockInstance,
} from "vitest";
import { NextRequest } from "next/server";

const mockManagement = vi.fn();
vi.mock("@/lib/edc", async (importOriginal) => ({
  edcClient: { management: (...a: unknown[]) => mockManagement(...a) },
  EDC_CONTEXT: "https://w3id.org/edc/connector/management/v2",
  newestFirstQuery: (await importOriginal<typeof import("@/lib/edc")>())
    .newestFirstQuery,
}));

const mockReadFile = vi.fn();
vi.mock("fs", () => ({
  default: { promises: { readFile: (...a: unknown[]) => mockReadFile(...a) } },
  promises: { readFile: (...a: unknown[]) => mockReadFile(...a) },
}));

const mockCheckPermit = vi.fn();
vi.mock("@/lib/permit-gate", () => ({
  PERMIT_ARTICLE: "Regulation (EU) 2025/327, Art. 61(1) and Art. 68",
  checkPermit: (...a: unknown[]) => mockCheckPermit(...a),
  didFromCounterParty: () => null,
  recordPermittedTransfer: vi.fn().mockResolvedValue(undefined),
}));

// The provider the tests negotiate and transfer with is a context the hub
// knows (lib/edc/dsp-address.ts, ADR-137); the lookup sends nothing, so the
// control plane mock sees only what these tests count.
vi.mock("@/lib/edc/context-lookup", async (orig) => ({
  ...(await orig<typeof import("@/lib/edc/context-lookup")>()),
  identityOfContext: vi.fn(async (id: string) =>
    id === "alpha-ctx" ? "did:web:identityhub%3A7083:alpha-klinik" : null,
  ),
}));

import {
  GET as negotiations,
  POST as startNegotiation,
} from "@/app/api/negotiations/route";
import { GET as tasks } from "@/app/api/tasks/route";
import {
  GET as transfers,
  POST as startTransfer,
} from "@/app/api/transfers/route";
import {
  CATALOG_KEPT_MS,
  TASK_LIST_KEPT_MS,
  TRANSFER_PAGE_KEPT_MS,
  keptCatalog,
} from "@/lib/edc/kept-reads";
import { __resetCacheForTests } from "@/lib/server-cache";
import { recordDemo } from "@/lib/demo-records";
import { __resetSharedStateForTests } from "@/lib/shared-state";
import { __resetTaskStoreSyncForTests } from "@/lib/task-store-sync";

const get = (path: string) => new NextRequest(`http://localhost:3000${path}`);
const ids = async (res: Response) =>
  ((await res.json()) as { "@id": string }[]).map((r) => r["@id"]);

const PERMITTED = {
  allowed: true,
  consumerDid: "did:web:pharmaco.de:research",
  permitId: "permit-app-pharmaco-1",
  datasetId: "dataset:synthea-fhir-r4-mvd",
  datasetMatched: true,
  validUntil: "2027-09-17T23:59:59Z",
  purpose: "SCIENTIFIC_RESEARCH",
  reason: "Covered by data permit permit-app-pharmaco-1.",
  article: "Regulation (EU) 2025/327, Art. 61(1) and Art. 68",
};

beforeEach(() => {
  mockManagement.mockReset();
  mockReadFile.mockReset();
  // No mock rows: what a list shows is what the control plane answered.
  mockReadFile.mockResolvedValue("[]");
  mockCheckPermit.mockReset();
  mockCheckPermit.mockResolvedValue(PERMITTED);
  __resetCacheForTests();
  __resetSharedStateForTests();
  __resetTaskStoreSyncForTests();
});

afterEach(() => {
  vi.useRealTimers();
});

/** The agreement the transfers below run under, as the connector holds it. */
const AGREEMENT = { "@id": "agreement-live-1", assetId: "fhir-patient-search" };

describe("GET /api/transfers, kept for a few seconds", () => {
  /** Transfer processes per participant context, as the control plane holds them. */
  let held: Record<string, { "@id": string }[]>;
  const listCalls = (ctx?: string) =>
    mockManagement.mock.calls.filter((c) =>
      ctx
        ? c[0] === `/v5/participants/${ctx}/transferprocesses/request`
        : String(c[0]).endsWith("/transferprocesses/request"),
    );
  const list = (ctx = "ctx-1", page = "") =>
    transfers(get(`/api/transfers?participantId=${ctx}${page}`));
  const start = (ctx = "ctx-1") =>
    startTransfer(
      new NextRequest("http://localhost:3000/api/transfers", {
        method: "POST",
        body: JSON.stringify({
          participantId: ctx,
          contractId: "agreement-live-1",
          assetId: "fhir-patient-search",
          counterPartyAddress:
            "http://controlplane:8082/api/dsp/alpha-ctx/2025-1",
          consumerDid: "did:web:pharmaco.de:research",
        }),
      }),
    );

  beforeEach(() => {
    held = { "ctx-1": [{ "@id": "tp-1" }], "ctx-2": [{ "@id": "tp-2" }] };
    mockManagement.mockImplementation(async (path: string) => {
      const listed =
        /^\/v5\/participants\/([^/]+)\/transferprocesses\/request$/.exec(path);
      if (listed) return [...(held[listed[1]] ?? [])];
      const created = /^\/v5\/participants\/([^/]+)\/transferprocesses$/.exec(
        path,
      );
      if (created) {
        held[created[1]] = [{ "@id": "tp-new" }, ...(held[created[1]] ?? [])];
        return { "@id": "tp-new" };
      }
      if (path === "/v5/participants/ctx-1/contractagreements/agreement-live-1")
        return AGREEMENT;
      throw new Error(`unexpected management call ${path}`);
    });
  });

  it("answers a second read from the kept page without asking the control plane", async () => {
    expect(await ids(await list())).toEqual(["tp-1"]);
    expect(await ids(await list())).toEqual(["tp-1"]);
    expect(listCalls()).toHaveLength(1);
  });

  it("asks the control plane again once the page is TRANSFER_PAGE_KEPT_MS old", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await list();
    vi.setSystemTime(Date.now() + TRANSFER_PAGE_KEPT_MS - 1);
    await list();
    expect(listCalls()).toHaveLength(1);

    held["ctx-1"] = [{ "@id": "tp-3" }, { "@id": "tp-1" }];
    vi.setSystemTime(Date.now() + 1);
    expect(await ids(await list())).toEqual(["tp-3", "tp-1"]);
    expect(listCalls()).toHaveLength(2);
  });

  it("keeps participants and pages apart", async () => {
    expect(await ids(await list("ctx-1"))).toEqual(["tp-1"]);
    expect(await ids(await list("ctx-2"))).toEqual(["tp-2"]);
    await list("ctx-1", "&limit=20");
    await list("ctx-1", "&limit=50&offset=50");
    expect(listCalls()).toHaveLength(4);
    expect(listCalls().map((c) => c[2])).toEqual([
      expect.objectContaining({ limit: 50, offset: 0 }),
      expect.objectContaining({ limit: 50, offset: 0 }),
      expect.objectContaining({ limit: 20, offset: 0 }),
      expect.objectContaining({ limit: 50, offset: 50 }),
    ]);
  });

  it("still reads the demo rows on every call: only the control plane's page is kept", async () => {
    await list();
    await recordDemo("transfer", "ctx-1", {
      "@id": "demo-transfer:agreement-fhir-cohort-001",
      state: "STARTED",
      demo: true,
    });
    expect(await ids(await list())).toEqual([
      "demo-transfer:agreement-fhir-cohort-001",
      "tp-1",
    ]);
    expect(listCalls()).toHaveLength(1);
  });

  it("lists afresh for a page that asks: the transfer was started on another replica (ADR-126)", async () => {
    await list();
    held["ctx-1"] = [{ "@id": "tp-new" }, { "@id": "tp-1" }];
    expect(await ids(await list())).toEqual(["tp-1"]);
    expect(await ids(await list("ctx-1", "&fresh=1"))).toEqual([
      "tp-new",
      "tp-1",
    ]);
    // What it read is kept for the next caller.
    expect(await ids(await list())).toEqual(["tp-new", "tp-1"]);
    expect(listCalls()).toHaveLength(2);
  });

  it("drops the participant's kept pages once a transfer is started, and only theirs", async () => {
    await list("ctx-1");
    await list("ctx-1", "&limit=20");
    await list("ctx-2");
    expect(listCalls()).toHaveLength(3);

    const res = await start("ctx-1");
    expect(res.status).toBe(201);

    // The transfer page reads the list right after: the new row is in it.
    expect(await ids(await list("ctx-1"))).toEqual(["tp-new", "tp-1"]);
    await list("ctx-1", "&limit=20");
    expect(listCalls("ctx-1")).toHaveLength(4);
    // Another participant's kept page is left alone.
    await list("ctx-2");
    expect(listCalls("ctx-2")).toHaveLength(1);
  });

  it("drops the kept pages when the control plane refuses the transfer too", async () => {
    await list();
    mockManagement.mockImplementation(async (path: string) => {
      if (path.endsWith("/transferprocesses")) throw new Error("504 timeout");
      if (path.includes("/contractagreements/")) return AGREEMENT;
      return [{ "@id": "tp-maybe" }, { "@id": "tp-1" }];
    });
    expect((await start()).status).toBe(502);
    // A timeout may still have created the process: the next read asks.
    expect(await ids(await list())).toEqual(["tp-maybe", "tp-1"]);
    expect(listCalls()).toHaveLength(2);
  });

  it("keeps the page when the permit gate refuses: the control plane was not asked to transfer", async () => {
    mockCheckPermit.mockResolvedValue({
      ...PERMITTED,
      allowed: false,
      permitId: null,
      reason: "No permit names this dataset.",
    });
    await list();
    expect((await start()).status).toBe(403);
    await list();
    expect(listCalls()).toHaveLength(1);
  });

  it("does not keep a failed read: the next call asks the control plane again", async () => {
    mockManagement.mockRejectedValueOnce(new Error("503 Service Unavailable"));
    const failed = await list();
    expect(failed.status).toBe(200);
    expect(await ids(failed)).toEqual([]);

    expect(await ids(await list())).toEqual(["tp-1"]);
    expect(listCalls()).toHaveLength(2);
  });
});

describe("GET /api/negotiations?catalog=true, kept for 30 s", () => {
  const PROVIDER = "did:web:h:alpha-klinik";
  const CONTEXTS = [
    { "@id": "pharma-ctx", identity: "did:web:h:pharmaco" },
    { "@id": "lmc-ctx", identity: "did:web:h:lmc" },
    { "@id": "alpha-ctx", identity: PROVIDER },
  ];
  /** The catalogue each consumer context is offered: its own. */
  const catalogFor = (ctx: string) => ({
    "@type": "dcat:Catalog",
    dataset: [{ "@id": `asset-for-${ctx}` }],
  });
  const catalog = (consumer = "pharma-ctx") =>
    negotiations(
      get(
        `/api/negotiations?participantId=${consumer}&catalog=true&providerDid=` +
          encodeURIComponent(PROVIDER),
      ),
    );
  it("keeps two consumer and provider pairs apart, colons and all", async () => {
    // Joined with a colon, both pairs read catalog:ctx:a:did:web:b.
    const one = await keptCatalog("ctx:a", "did:web:b", async () => "one");
    const two = await keptCatalog("ctx", "a:did:web:b", async () => "two");
    expect([one, two]).toEqual(["one", "two"]);
  });

  const catalogRequests = () =>
    mockManagement.mock.calls.filter((c) =>
      String(c[0]).endsWith("/catalog/request"),
    );

  beforeEach(() => {
    mockManagement.mockImplementation(async (path: string) => {
      if (path === "/v5/participants") return CONTEXTS;
      const consumer = /^\/v5\/participants\/([^/]+)\/catalog\/request$/.exec(
        path,
      );
      if (consumer) return catalogFor(consumer[1]);
      throw new Error(`unexpected management call ${path}`);
    });
  });

  it("answers a second request from the kept catalogue without a DSP request", async () => {
    expect(await (await catalog()).json()).toEqual(catalogFor("pharma-ctx"));
    expect(await (await catalog()).json()).toEqual(catalogFor("pharma-ctx"));
    expect(catalogRequests()).toHaveLength(1);
  });

  it("asks the provider again once the catalogue is CATALOG_KEPT_MS old", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await catalog();
    vi.setSystemTime(Date.now() + CATALOG_KEPT_MS - 1);
    await catalog();
    expect(catalogRequests()).toHaveLength(1);

    vi.setSystemTime(Date.now() + 1);
    await catalog();
    expect(catalogRequests()).toHaveLength(2);
  });

  it("never serves one consumer the catalogue another was offered", async () => {
    expect(await (await catalog("pharma-ctx")).json()).toEqual(
      catalogFor("pharma-ctx"),
    );
    expect(await (await catalog("lmc-ctx")).json()).toEqual(
      catalogFor("lmc-ctx"),
    );
    expect(catalogRequests().map((c) => c[0])).toEqual([
      "/v5/participants/pharma-ctx/catalog/request",
      "/v5/participants/lmc-ctx/catalog/request",
    ]);
  });

  it("keeps no failure: the demo catalogue answers, and the next request asks again", async () => {
    mockReadFile.mockImplementation(async (file: string) =>
      String(file).endsWith("assets.json")
        ? JSON.stringify([
            { identity: PROVIDER, assets: [{ "@id": "demo-asset-1" }] },
          ])
        : "[]",
    );
    mockManagement.mockImplementation(async (path: string) => {
      if (path === "/v5/participants") return CONTEXTS;
      throw new Error("DSP unreachable");
    });
    const fallback = await (await catalog()).json();
    expect(fallback.demo).toBe(true);
    expect(fallback.upstreamError).toBe("the connector could not be reached");
    expect(fallback.dataset[0]["@id"]).toBe("demo-asset-1");

    mockManagement.mockImplementation(async (path: string) =>
      path === "/v5/participants" ? CONTEXTS : catalogFor("pharma-ctx"),
    );
    expect(await (await catalog()).json()).toEqual(catalogFor("pharma-ctx"));
    expect(catalogRequests()).toHaveLength(2);
  });
});

describe("GET /api/tasks, kept for a few seconds per participant", () => {
  const CONTEXTS = [
    { "@id": "ctx-1", identity: "did:web:h:alpha-klinik" },
    { "@id": "ctx-2", identity: "did:web:h:pharmaco" },
  ];
  type Kind = "contractnegotiations" | "transferprocesses";
  type Row = { "@id": string; state: string; stateTimestamp: number };
  /** What the control plane holds per participant context. */
  let held: Record<string, Record<Kind, Row[]>>;
  let fetchSpy: MockInstance<typeof fetch>;

  const listCalls = (kind: Kind, ctx?: string) =>
    mockManagement.mock.calls.filter((c) =>
      ctx
        ? c[0] === `/v5/participants/${ctx}/${kind}/request`
        : String(c[0]).endsWith(`/${kind}/request`),
    );
  const read = async () => {
    const res = await tasks(new Request("http://localhost/api/tasks"));
    return (await res.json()) as {
      tasks: { id: string; state: string }[];
      source: string;
      backend?: Record<string, string>;
    };
  };
  const taskIds = async () => (await read()).tasks.map((t) => t.id);
  const stateOf = async (id: string) =>
    (await read()).tasks.find((t) => t.id === id)?.state;
  const negotiate = (ctx: string) =>
    startNegotiation(
      new NextRequest("http://localhost:3000/api/negotiations", {
        method: "POST",
        body: JSON.stringify({
          participantId: ctx,
          counterPartyId: "alpha-ctx",
          providerDid: "did:web:h:alpha-klinik",
          offerId: "offer-fhir-patient-search",
          assetId: "fhir-patient-search",
        }),
      }),
    );
  const transfer = (ctx: string) =>
    startTransfer(
      new NextRequest("http://localhost:3000/api/transfers", {
        method: "POST",
        body: JSON.stringify({
          participantId: ctx,
          contractId: "agreement-live-1",
          assetId: "fhir-patient-search",
          counterPartyAddress:
            "http://controlplane:8082/api/dsp/alpha-ctx/2025-1",
          consumerDid: "did:web:pharmaco.de:research",
        }),
      }),
    );

  beforeEach(() => {
    held = {
      "ctx-1": {
        contractnegotiations: [
          { "@id": "cn-1", state: "FINALIZED", stateTimestamp: 100 },
        ],
        transferprocesses: [
          { "@id": "tp-1", state: "STARTED", stateTimestamp: 200 },
        ],
      },
      "ctx-2": {
        contractnegotiations: [
          { "@id": "cn-2", state: "REQUESTED", stateTimestamp: 300 },
        ],
        transferprocesses: [],
      },
    };
    mockManagement.mockImplementation(async (path: string) => {
      if (path === "/v5/participants") return CONTEXTS;
      const listed =
        /^\/v5\/participants\/([^/]+)\/(contractnegotiations|transferprocesses)\/request$/.exec(
          path,
        );
      // Copies: what the hub keeps must not change when the connector does.
      if (listed)
        return held[listed[1]][listed[2] as Kind].map((r) => ({ ...r }));
      const started =
        /^\/v5\/participants\/([^/]+)\/(contractnegotiations|transferprocesses)$/.exec(
          path,
        );
      if (started) {
        const kind = started[2] as Kind;
        const row =
          kind === "contractnegotiations"
            ? { "@id": "cn-new", state: "REQUESTED", stateTimestamp: 400 }
            : { "@id": "tp-new", state: "REQUESTED", stateTimestamp: 500 };
        held[started[1]][kind].unshift(row);
        return { "@id": row["@id"] };
      }
      if (path === "/v5/participants/ctx-1/contractagreements/agreement-live-1")
        return AGREEMENT;
      throw new Error(`unexpected management call ${path}`);
    });
    // The route hands what it read to the task store (lib/task-store-sync.ts).
    fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }));
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it("answers a second call from the kept lists without listing them again", async () => {
    expect(await taskIds()).toEqual(["cn-2", "tp-1", "cn-1"]);
    expect(await taskIds()).toEqual(["cn-2", "tp-1", "cn-1"]);
    // One list of each kind per context, for both calls.
    expect(listCalls("contractnegotiations")).toHaveLength(2);
    expect(listCalls("transferprocesses")).toHaveLength(2);
  });

  it("reads afresh once the lists are TASK_LIST_KEPT_MS old, never serving the older answer", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await read();
    // The connector agrees cn-2 right after the first call.
    held["ctx-2"].contractnegotiations = [
      { "@id": "cn-2", state: "FINALIZED", stateTimestamp: 300 },
    ];
    vi.setSystemTime(Date.now() + TASK_LIST_KEPT_MS - 1);
    expect(await stateOf("cn-2")).toBe("REQUESTED");
    expect(listCalls("contractnegotiations")).toHaveLength(2);

    // At TASK_LIST_KEPT_MS the first caller waits for the new lists: no
    // stale answer while they load, as cached() would give.
    vi.setSystemTime(Date.now() + 1);
    expect(await stateOf("cn-2")).toBe("FINALIZED");
    expect(listCalls("contractnegotiations")).toHaveLength(4);
    expect(listCalls("transferprocesses")).toHaveLength(4);
  });

  it("drops the participant's negotiations once the hub starts one, and only theirs", async () => {
    await read();
    expect((await negotiate("ctx-1")).status).toBe(201);

    // The task list read right after shows the new negotiation.
    expect(await taskIds()).toEqual(["cn-new", "cn-2", "tp-1", "cn-1"]);
    expect(listCalls("contractnegotiations", "ctx-1")).toHaveLength(2);
    // Another participant's negotiations, and the transfers, stay kept.
    expect(listCalls("contractnegotiations", "ctx-2")).toHaveLength(1);
    expect(listCalls("transferprocesses")).toHaveLength(2);
  });

  it("drops the negotiations when the control plane's answer to the start is lost too", async () => {
    await read();
    const answer = mockManagement.getMockImplementation()!;
    mockManagement.mockImplementation(
      async (path: string, ...rest: unknown[]) => {
        if (path === "/v5/participants/ctx-1/contractnegotiations") {
          // The connector creates the negotiation; its answer times out.
          await answer(path, ...rest);
          throw new Error("504 Gateway Timeout");
        }
        return answer(path, ...rest);
      },
    );
    expect((await negotiate("ctx-1")).status).toBe(502);
    expect(await taskIds()).toContain("cn-new");
    expect(listCalls("contractnegotiations", "ctx-1")).toHaveLength(2);
  });

  it("drops the participant's transfers once the hub starts one, and only theirs", async () => {
    await read();
    expect((await transfer("ctx-1")).status).toBe(201);

    expect(await taskIds()).toEqual(["tp-new", "cn-2", "tp-1", "cn-1"]);
    expect(listCalls("transferprocesses", "ctx-1")).toHaveLength(2);
    expect(listCalls("transferprocesses", "ctx-2")).toHaveLength(1);
    expect(listCalls("contractnegotiations")).toHaveLength(2);
  });

  it("keeps no failed read: the context's list counts as empty, and the next call asks again", async () => {
    const answer = mockManagement.getMockImplementation()!;
    let down = true;
    mockManagement.mockImplementation(
      async (path: string, ...rest: unknown[]) => {
        if (
          down &&
          path === "/v5/participants/ctx-1/contractnegotiations/request"
        )
          throw new Error("503 Service Unavailable");
        return answer(path, ...rest);
      },
    );
    expect(await taskIds()).toEqual(["cn-2", "tp-1"]);

    down = false;
    expect(await taskIds()).toEqual(["cn-2", "tp-1", "cn-1"]);
    expect(listCalls("contractnegotiations", "ctx-1")).toHaveLength(2);
    // The lists that did answer were kept.
    expect(listCalls("contractnegotiations", "ctx-2")).toHaveLength(1);
    expect(listCalls("transferprocesses")).toHaveLength(2);
  });

  it("lists the contexts on every call, so an unreachable connector still sends the page to the store (#571)", async () => {
    await read();
    const answer = mockManagement.getMockImplementation()!;
    mockManagement.mockImplementation(
      async (path: string, ...rest: unknown[]) => {
        if (path === "/v5/participants") throw new Error("Connection refused");
        return answer(path, ...rest);
      },
    );
    fetchSpy.mockImplementation(async (input) =>
      String(input).endsWith("/tasks")
        ? new Response(
            JSON.stringify({
              tasks: [{ id: "stored-1", type: "negotiation" }],
              counts: { total: 1, negotiations: 1, transfers: 0, active: 0 },
            }),
            { headers: { "Content-Type": "application/json" } },
          )
        : new Response(null, { status: 204 }),
    );

    const body = await read();
    expect(body.source).toBe("store");
    expect(body.backend).toEqual({ edc: "the connector could not be reached" });
    expect(body.tasks.map((t) => t.id)).toEqual(["stored-1"]);
  });
});
