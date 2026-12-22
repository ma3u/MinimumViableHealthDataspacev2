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
 * An id the caller names goes into a connector path only when it is plain
 * (lib/edc/path-id.ts). The hub calls the management API with its own
 * service token, which reaches every participant context; on the compose
 * stack on 2026-12-22 a PATIENT session read the context list, a context's
 * config and another context's negotiations by putting `#`, `?` or `../`
 * into `participantId` or the `[id]` segment.
 *
 * Two checks. Each route family refuses such an id with 400 and `{ error }`
 * before it calls anything. The inventory fails when a handler builds a
 * connector path from an id and checks none, so a new route cannot forget it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readdirSync, readFileSync, statSync } from "fs";
import path from "path";
import { NextRequest } from "next/server";

const edc = vi.hoisted(() => ({
  management: vi.fn(),
  identity: vi.fn(),
  issuer: vi.fn(),
  tenant: vi.fn(),
  provision: vi.fn(),
}));
vi.mock("@/lib/edc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/edc")>()),
  edcClient: edc,
}));
vi.mock("@/lib/neo4j", () => ({ runQuery: vi.fn(async () => []) }));

import * as transfers from "@/app/api/transfers/route";
import * as transfer from "@/app/api/transfers/[id]/route";
import * as transferData from "@/app/api/transfers/[id]/data/route";
import * as transferImport from "@/app/api/transfers/[id]/import/route";
import * as negotiations from "@/app/api/negotiations/route";
import * as negotiation from "@/app/api/negotiations/[id]/route";
import * as negotiationEvents from "@/app/api/negotiations/[id]/events/route";
import * as agreement from "@/app/api/agreements/[id]/route";
import * as assets from "@/app/api/assets/route";
import * as policies from "@/app/api/admin/policies/route";
import * as participant from "@/app/api/participants/[id]/route";
import * as participantCredentials from "@/app/api/participants/[id]/credentials/route";

const CTX = "24be78bf13fc4873b503844d908fcbd2";
const q = encodeURIComponent;
const get = (url: string) => new NextRequest(`http://localhost${url}`);
const send = (url: string, method: string, body: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method,
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** What reached the compose stack's management API on 2026-12-22. */
const NOT_PLAIN = ["ctx#", "ctx?x=1", "../participants", ".."];

type Case = [route: string, name: string, call: (bad: string) => unknown];

const FAMILIES: Record<string, Case[]> = {
  transfers: [
    [
      "GET /api/transfers",
      "participantId",
      (bad) => transfers.GET(get(`/api/transfers?participantId=${q(bad)}`)),
    ],
    [
      "POST /api/transfers",
      "participantId",
      (bad) =>
        transfers.POST(
          send("/api/transfers", "POST", {
            participantId: bad,
            contractId: "agreement-1",
            counterPartyAddress: "http://provider:8082/api/dsp",
          }),
        ),
    ],
    [
      "GET /api/transfers/[id]",
      "participantId",
      (bad) =>
        transfer.GET(
          get(`/api/transfers/t-1?participantId=${q(bad)}`),
          params("t-1"),
        ),
    ],
    [
      "GET /api/transfers/[id]",
      "id",
      (bad) =>
        transfer.GET(get(`/api/transfers/x?participantId=${CTX}`), params(bad)),
    ],
    [
      "GET /api/transfers/[id]/data",
      "participantId",
      (bad) =>
        transferData.GET(
          get(`/api/transfers/t-1/data?participantId=${q(bad)}`),
          params("t-1"),
        ),
    ],
    [
      "GET /api/transfers/[id]/data",
      "id",
      (bad) =>
        transferData.GET(
          get(`/api/transfers/x/data?participantId=${CTX}`),
          params(bad),
        ),
    ],
    [
      "POST /api/transfers/[id]/import",
      "participantId",
      (bad) =>
        transferImport.POST(
          send("/api/transfers/t-1/import", "POST", { participantId: bad }),
          params("t-1"),
        ),
    ],
    [
      "POST /api/transfers/[id]/import",
      "id",
      (bad) =>
        transferImport.POST(
          send("/api/transfers/x/import", "POST", { participantId: CTX }),
          params(bad),
        ),
    ],
  ],
  negotiations: [
    [
      "GET /api/negotiations",
      "participantId",
      (bad) =>
        negotiations.GET(get(`/api/negotiations?participantId=${q(bad)}`)),
    ],
    [
      "GET /api/negotiations?catalog=true",
      "participantId",
      (bad) =>
        negotiations.GET(
          get(
            `/api/negotiations?participantId=${q(
              bad,
            )}&catalog=true&providerDid=${q(
              "did:web:alpha-klinik.de:participant",
            )}`,
          ),
        ),
    ],
    [
      "POST /api/negotiations",
      "participantId",
      (bad) =>
        negotiations.POST(
          send("/api/negotiations", "POST", {
            participantId: bad,
            assetId: "asset-1",
            offerId: "offer-1",
          }),
        ),
    ],
    [
      "GET /api/negotiations/[id]",
      "participantId",
      (bad) =>
        negotiation.GET(
          get(`/api/negotiations/n-1?participantId=${q(bad)}`),
          params("n-1"),
        ),
    ],
    [
      "GET /api/negotiations/[id]",
      "id",
      (bad) =>
        negotiation.GET(
          get(`/api/negotiations/x?participantId=${CTX}`),
          params(bad),
        ),
    ],
    [
      "GET /api/negotiations/[id]/events",
      "participantId",
      (bad) =>
        negotiationEvents.GET(
          get(`/api/negotiations/n-1/events?participantId=${q(bad)}`),
          params("n-1"),
        ),
    ],
    [
      "GET /api/negotiations/[id]/events",
      "id",
      (bad) =>
        negotiationEvents.GET(
          get(`/api/negotiations/x/events?participantId=${CTX}`),
          params(bad),
        ),
    ],
    [
      "GET /api/agreements/[id]",
      "participantId",
      (bad) =>
        agreement.GET(
          get(`/api/agreements/a-1?participantId=${q(bad)}`),
          params("a-1"),
        ),
    ],
    [
      "GET /api/agreements/[id]",
      "id",
      (bad) =>
        agreement.GET(
          get(`/api/agreements/x?participantId=${CTX}`),
          params(bad),
        ),
    ],
  ],
  assets: [
    [
      "GET /api/assets",
      "participantId",
      (bad) => assets.GET(get(`/api/assets?participantId=${q(bad)}`)),
    ],
    [
      "POST /api/assets",
      "participantId",
      (bad) =>
        assets.POST(
          send("/api/assets", "POST", {
            participantId: bad,
            assetId: "asset-1",
            name: "Asset",
          }),
        ),
    ],
  ],
  policies: [
    [
      "GET /api/admin/policies",
      "participantId",
      (bad) => policies.GET(get(`/api/admin/policies?participantId=${q(bad)}`)),
    ],
    [
      "POST /api/admin/policies",
      "participantId",
      (bad) =>
        policies.POST(
          send("/api/admin/policies", "POST", {
            participantId: bad,
            policy: { "@id": "policy-1" },
          }),
        ),
    ],
    [
      "PUT /api/admin/policies",
      "participantId",
      (bad) =>
        policies.PUT(
          send("/api/admin/policies", "PUT", {
            participantId: bad,
            policyId: "policy-1",
            policy: {},
          }),
        ),
    ],
    [
      "PUT /api/admin/policies",
      "policyId",
      (bad) =>
        policies.PUT(
          send("/api/admin/policies", "PUT", {
            participantId: CTX,
            policyId: bad,
            policy: {},
          }),
        ),
    ],
    [
      "DELETE /api/admin/policies",
      "participantId",
      (bad) =>
        policies.DELETE(
          send("/api/admin/policies", "DELETE", {
            participantId: bad,
            policyId: "policy-1",
          }),
        ),
    ],
    [
      "DELETE /api/admin/policies",
      "policyId",
      (bad) =>
        policies.DELETE(
          send("/api/admin/policies", "DELETE", {
            participantId: CTX,
            policyId: bad,
          }),
        ),
    ],
  ],
  participants: [
    [
      "PATCH /api/participants/[id]",
      "id",
      (bad) =>
        participant.PATCH(
          send("/api/participants/x", "PATCH", {
            properties: { displayName: "AlphaKlinik Berlin" },
          }),
          params(bad),
        ),
    ],
    [
      "DELETE /api/participants/[id]",
      "id",
      (bad) =>
        participant.DELETE(
          new NextRequest("http://localhost/api/participants/x", {
            method: "DELETE",
          }),
          params(bad),
        ),
    ],
    [
      "GET /api/participants/[id]/credentials",
      "id",
      (bad) =>
        participantCredentials.GET(
          get("/api/participants/x/credentials"),
          params(bad),
        ),
    ],
  ],
};

const network = vi.fn(async () => {
  throw new Error("this test calls no service");
});

beforeEach(() => {
  for (const call of Object.values(edc)) {
    call.mockReset();
  }
  network.mockClear();
  vi.stubGlobal("fetch", network);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function calledNothing() {
  for (const call of Object.values(edc)) {
    expect(call).not.toHaveBeenCalled();
  }
  expect(network).not.toHaveBeenCalled();
}

describe.each(Object.entries(FAMILIES))(
  "the %s routes refuse an id that is not plain",
  (_family, cases) => {
    describe.each(cases)("%s, %s", (_route, name, call) => {
      it.each(NOT_PLAIN)(
        "refuses %j with 400 and calls nothing",
        async (bad) => {
          const res = (await call(bad)) as Response;
          expect(res.status).toBe(400);
          const body = await res.json();
          expect(body.error).toEqual(expect.stringContaining(name));
          calledNothing();
        },
      );
    });
  },
);

describe("a plain id still reaches the connector", () => {
  it("GET /api/transfers lists the context's transfers", async () => {
    edc.management.mockResolvedValue([]);
    const res = await transfers.GET(get(`/api/transfers?participantId=${CTX}`));
    expect(res.status).toBe(200);
    expect(edc.management.mock.calls[0][0]).toBe(
      `/v5/participants/${CTX}/transferprocesses/request`,
    );
  });

  it("GET /api/negotiations/[id] reads the one negotiation", async () => {
    edc.management.mockResolvedValue({ "@id": "n-1", state: "FINALIZED" });
    const id = "6c1f2b8e-1d6a-4f1e-9a51-3e0f1b2c4d5e";
    const res = await negotiation.GET(
      get(`/api/negotiations/${id}?participantId=${CTX}`),
      params(id),
    );
    expect(res.status).toBe(200);
    expect(edc.management).toHaveBeenCalledWith(
      `/v5/participants/${CTX}/contractnegotiations/${id}`,
    );
  });

  it("GET /api/participants/[id]/credentials asks IdentityHub for the context", async () => {
    edc.management.mockResolvedValue({
      "@id": CTX,
      identity: "did:web:identityhub%3A7083:alpha-klinik",
    });
    edc.identity.mockResolvedValue([]);
    const res = await participantCredentials.GET(
      get(`/api/participants/${CTX}/credentials`),
      params(CTX),
    );
    expect(res.status).toBe(200);
    expect(edc.identity).toHaveBeenCalledWith(
      `/v1/participants/${CTX}/credentials`,
    );
  });

  it("GET /api/admin/policies without a participantId still lists every context", async () => {
    edc.management.mockResolvedValue([]);
    const res = await policies.GET(get("/api/admin/policies"));
    expect(res.status).toBe(200);
    expect(edc.management).toHaveBeenCalledWith("/v5/participants");
  });
});

// ── The inventory ─────────────────────────────────────────────────────────

const API_DIR = path.resolve(__dirname, "../../../src/app/api");

/** Lib functions that put their first argument into a connector path. */
const PATH_HELPERS = [
  "getContext",
  "updateContextProperties",
  "removeParticipant",
  "pullTransferData",
];

/** Handlers whose connector paths hold only ids the server chose. */
const SERVER_IDS: Record<string, string> = {
  "GET tasks": "every context id comes from the control plane's own list",
  "POST credentials/actions":
    "the holder context comes from the credential in the graph, the issuer's from the environment",
};

/** A template literal that starts like a connector path and interpolates. */
const CONNECTOR_PATH = /`\/v\d[^`]*\$\{/;
const CHECKED = /\b(refuseNonPlainIds|isPlainId)\(/;

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

function handlersBuildingPaths() {
  const found: { handler: string; checked: boolean }[] = [];
  for (const file of routeFiles(API_DIR)) {
    const route = path.relative(API_DIR, path.dirname(file));
    const text = readFileSync(file, "utf8");
    // File-local helpers, as the session inventory finds them.
    const helpers = [
      ...text.matchAll(/function (\w+)\([^)]*\)[^{]*\{([\s\S]*?)\n\}\n/g),
    ].map((m) => ({ name: m[1], body: m[2] }));
    const handlers = [
      ...text.matchAll(
        /export async function (GET|POST|PUT|DELETE|PATCH)\b([\s\S]*?)(?=\nexport async function|$)/g,
      ),
    ];
    for (const [, method, body] of handlers) {
      const called = helpers.filter((h) =>
        new RegExp(`\\b${h.name}\\(`).test(body),
      );
      const reach = [body, ...called.map((h) => h.body)];
      const builds =
        reach.some((b) => CONNECTOR_PATH.test(b)) ||
        PATH_HELPERS.some((h) => new RegExp(`\\b${h}\\(`).test(body));
      if (!builds) continue;
      found.push({
        handler: `${method} ${route}`,
        checked: reach.some((b) => CHECKED.test(b)),
      });
    }
  }
  return found;
}

describe("every handler that builds a connector path from an id checks it", () => {
  it("finds the handlers this change guards", () => {
    const handlers = handlersBuildingPaths().map((h) => h.handler);
    expect(handlers).toEqual(
      expect.arrayContaining([
        "GET transfers",
        "POST transfers",
        "GET transfers/[id]",
        "GET negotiations",
        "POST negotiations",
        "GET negotiations/[id]/events",
        "DELETE admin/policies",
        "PATCH participants/[id]",
        "DELETE participants/[id]",
        "GET participants/[id]/credentials",
      ]),
    );
  });

  it("leaves none unchecked outside the server-chosen list", () => {
    const unchecked = handlersBuildingPaths()
      .filter((h) => !h.checked && !(h.handler in SERVER_IDS))
      .map((h) => h.handler);
    expect(unchecked).toEqual([]);
  });

  it("lists no server-chosen handler that no longer builds a path", () => {
    const building = new Set(handlersBuildingPaths().map((h) => h.handler));
    expect(Object.keys(SERVER_IDS).filter((h) => !building.has(h))).toEqual([]);
  });
});
