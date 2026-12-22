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
 * (#1451, docs/developer/edc-1-0-under-load.md, "What follows"):
 *
 * - GET /api/transfers keeps the control plane's page for a few seconds per
 *   participant and page; a transfer started for the participant drops it,
 *   and the demo rows are read on every call.
 * - The catalogue request keeps the provider's catalogue for 30 s per
 *   consumer context and provider, never across consumers, and keeps no
 *   failure, so the demo catalogue answers as before.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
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

import { GET as negotiations } from "@/app/api/negotiations/route";
import {
  GET as transfers,
  POST as startTransfer,
} from "@/app/api/transfers/route";
import { CATALOG_KEPT_MS, TRANSFER_PAGE_KEPT_MS } from "@/lib/edc/kept-reads";
import { __resetCacheForTests } from "@/lib/server-cache";
import { __resetDemoRecordsForTests, recordDemo } from "@/lib/demo-records";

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
  __resetDemoRecordsForTests();
});

afterEach(() => {
  vi.useRealTimers();
});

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
    recordDemo("transfer", "ctx-1", {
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
      return [{ "@id": "tp-maybe" }, { "@id": "tp-1" }];
    });
    expect((await start()).status).toBe(502);
    // A timeout may still have created the process: the next read asks.
    expect(await ids(await list())).toEqual(["tp-maybe", "tp-1"]);
    expect(listCalls()).toHaveLength(2);
  });

  it("keeps the page when the permit gate refuses: the control plane was never asked", async () => {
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
    expect(fallback.upstreamError).toBe("DSP unreachable");
    expect(fallback.dataset[0]["@id"]).toBe("demo-asset-1");

    mockManagement.mockImplementation(async (path: string) =>
      path === "/v5/participants" ? CONTEXTS : catalogFor("pharma-ctx"),
    );
    expect(await (await catalog()).json()).toEqual(catalogFor("pharma-ctx"));
    expect(catalogRequests()).toHaveLength(2);
  });
});
