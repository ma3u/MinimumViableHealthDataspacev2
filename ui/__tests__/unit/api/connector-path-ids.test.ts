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
 * stack on 2026-12-22 a PATIENT session read the list of every context and a
 * context's config, and turned the transfer list into a negotiation list, by
 * putting `#`, `?` or `../` into `participantId` or the `[id]` segment.
 *
 * Two checks. Each route family refuses such an id, and a JSON value that is
 * not a string, with 400 and `{ error }` before it calls anything. The
 * inventory reads every route with the TypeScript compiler and fails when a
 * handler puts a value into a connector path, itself or through a helper,
 * without checking it first, unless the server chose the value.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readdirSync, readFileSync, statSync } from "fs";
import path from "path";
import ts from "typescript";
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
import * as assetDataset from "@/app/api/assets/[id]/dataset/route";
import * as assetDatasets from "@/app/api/assets/datasets/route";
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

/**
 * The first four reached the compose stack's management API on 2026-12-22;
 * the rest are what else a URL parser reads as more than one segment. No
 * empty id: on GET /api/assets and GET /api/admin/policies it means every
 * context, whose ids come from the control plane.
 */
const NOT_PLAIN: [label: string, id: string][] = [
  ["a fragment", "ctx#"],
  ["a query", "ctx?x=1"],
  ["a climb", "../participants"],
  ["a dot segment", ".."],
  ["the other dot segment", "."],
  ["a slash", "ctx/config"],
  ["a backslash", "ctx\\config"],
  ["an encoded dot segment", "%2e%2e"],
  ["a newline", "ctx\nconfig"],
  ["a slash look-alike", "ctx\u2215config"],
  ["257 characters", "x".repeat(257)],
];

/** What a JSON body can carry in place of a string. */
const NOT_A_STRING: [label: string, value: unknown][] = [
  ["a number", 42],
  ["a boolean", true],
  ["an array", [CTX]],
  ["an object", { "@id": CTX }],
];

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
      "GET /api/assets/datasets",
      "participantId",
      (bad) =>
        assetDatasets.GET(get(`/api/assets/datasets?participantId=${q(bad)}`)),
    ],
    [
      "GET /api/assets/[id]/dataset",
      "id",
      (bad) =>
        assetDataset.GET(
          get(`/api/assets/x/dataset?participantId=${CTX}`),
          params(bad),
        ),
    ],
    [
      "GET /api/assets/[id]/dataset",
      "participantId",
      (bad) =>
        assetDataset.GET(
          get(`/api/assets/x/dataset?participantId=${q(bad)}`),
          params("asset-1"),
        ),
    ],
    [
      "PUT /api/assets/[id]/dataset",
      "id",
      (bad) =>
        assetDataset.PUT(
          send("/api/assets/x/dataset", "PUT", {
            participantId: CTX,
            datasetId: "dataset:cardiology",
          }),
          params(bad),
        ),
    ],
    [
      "PUT /api/assets/[id]/dataset",
      "participantId",
      (bad) =>
        assetDataset.PUT(
          send("/api/assets/x/dataset", "PUT", {
            participantId: bad,
            datasetId: "dataset:cardiology",
          }),
          params("asset-1"),
        ),
    ],
    [
      "POST /api/assets",
      "assetId",
      // Checked only with a dataset: undoing a failed link deletes the asset
      // by its id.
      (bad) =>
        assets.POST(
          send("/api/assets", "POST", {
            participantId: CTX,
            assetId: bad,
            name: "Asset",
            datasetId: "dataset:cardiology",
          }),
        ),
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

async function refused(res: unknown, name: string) {
  const answer = res as Response;
  expect(answer.status).toBe(400);
  const body = await answer.json();
  expect(body.error).toEqual(expect.stringContaining(name));
  calledNothing();
}

describe.each(Object.entries(FAMILIES))(
  "the %s routes refuse an id that is not plain",
  (_family, cases) => {
    describe.each(cases)("%s, %s", (_route, name, call) => {
      it.each(NOT_PLAIN)(
        "refuses %s with 400 and calls nothing",
        async (_label, bad) => {
          await refused(await call(bad), name);
        },
      );
    });
  },
);

// A handler other than GET takes the id from its JSON body, except the [id]
// segment, which the router hands over as a string.
const BODY_CASES = Object.values(FAMILIES)
  .flat()
  .filter(([route, name]) => !route.startsWith("GET ") && name !== "id");

describe.each(BODY_CASES)(
  "%s refuses a %s that is not a string",
  (_route, name, call) => {
    it.each(NOT_A_STRING)(
      "refuses %s with 400 and calls nothing",
      async (_label, value) => {
        await refused(await call(value as never), name);
      },
    );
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
//
// Read with the TypeScript compiler, so a comment is not code and each value
// a connector path interpolates can be matched to a check that comes before
// it. What it cannot see: a path built with `new URL()`, a handler wrapped in
// another function, a lib function exported as anything but a function.

const SRC = path.resolve(__dirname, "../../../src");
const API_DIR = path.join(SRC, "app/api");
const LIB_DIR = path.join(SRC, "lib");
const METHODS = new Set(["GET", "POST", "PUT", "DELETE", "PATCH"]);

/** A path on a connector's API: a /v<n>/ segment, CFM's /v1alpha1/ included. */
const CONNECTOR = /\/v\d+(?:(?:alpha|beta)\d+)?\//;
/** A module constant from the server's configuration, such as ISSUER_CTX. */
const CONSTANT = /^[A-Z][A-Z0-9_]*$/;
const CHECKS = new Set(["isPlainId", "refuseNonPlainIds"]);

/**
 * Lib functions that put an argument into a path the scan does not read as a
 * connector path, by argument position. The others are found in lib/.
 */
const HAND_LISTED_HELPERS: Record<string, number[]> = {
  // flowAccess() puts both into siglet's token path, /tokens/<ctx>/<flow>.
  pullTransferData: [0, 1],
};

/**
 * Values a handler puts into a connector path that the server chose, by
 * handler and the variable they are read from, with where they come from.
 * A value read from the caller under another name is not covered.
 */
const SERVER_IDS: Record<string, Record<string, string>> = {
  "GET tasks": { ctxId: "each context in the control plane's own list" },
  "GET assets": { p: "each context in the control plane's own list" },
  "GET admin/policies": { p: "each context in the control plane's own list" },
};

type Fn = ts.FunctionLikeDeclaration;
interface PathValue {
  name: string;
  checked: boolean;
}

function filesUnder(dir: string, keep: (name: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return filesUnder(full, keep);
    return keep(name) ? [full] : [];
  });
}

const parsed = new Map<string, ts.SourceFile>();

function parse(file: string): ts.SourceFile {
  let sf = parsed.get(file);
  if (!sf) {
    sf = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    parsed.set(file, sf);
  }
  return sf;
}

function each(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => each(child, visit));
}

function isExported(stmt: ts.Statement): boolean {
  return (
    ts.canHaveModifiers(stmt) &&
    (ts.getModifiers(stmt) ?? []).some(
      (m) => m.kind === ts.SyntaxKind.ExportKeyword,
    )
  );
}

function calleeName(call: ts.CallExpression): string | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return undefined;
}

function isConnectorPath(node: ts.TemplateExpression): boolean {
  const text =
    node.head.text +
    node.templateSpans.map((s) => "${}" + s.literal.text).join("");
  return CONNECTOR.test(text);
}

/** The variables an expression reads: no callees, property names or constants. */
function variablesIn(expr: ts.Node): string[] {
  const names: string[] = [];
  each(expr, (n) => {
    if (!ts.isIdentifier(n)) return;
    const parent = n.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.name === n) return;
    if (ts.isPropertyAssignment(parent) && parent.name === n) return;
    if (ts.isCallExpression(parent) && parent.expression === n) return;
    if (!CONSTANT.test(n.text)) names.push(n.text);
  });
  return names;
}

/** The functions a file declares at its top level, and which it exports. */
function functionsOf(sf: ts.SourceFile) {
  const local = new Map<string, Fn>();
  const exported = new Map<string, Fn>();
  /** Handlers exported in a form the scan cannot follow. */
  const unread: string[] = [];
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      local.set(stmt.name.text, stmt);
      if (isExported(stmt)) exported.set(stmt.name.text, stmt);
    } else if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        const init = d.initializer;
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
          local.set(d.name.text, init);
          if (isExported(stmt)) exported.set(d.name.text, init);
        } else if (isExported(stmt) && METHODS.has(d.name.text)) {
          unread.push(d.name.text);
        }
      }
    } else if (
      ts.isExportDeclaration(stmt) &&
      stmt.exportClause &&
      ts.isNamedExports(stmt.exportClause)
    ) {
      for (const el of stmt.exportClause.elements) {
        if (METHODS.has(el.name.text)) unread.push(el.name.text);
      }
    }
  }
  return { local, exported, unread };
}

/**
 * The variables a function puts into connector paths, each with whether a
 * check on it came first. A file-local helper's paths count where it is
 * called, its parameters standing for the arguments it was called with.
 */
function pathValues(
  fn: Fn,
  local: Map<string, Fn>,
  helpers: Map<string, number[]>,
  depth = 0,
): PathValue[] {
  if (!fn.body || depth > 3) return [];
  const checks: { name: string; at: number }[] = [];
  each(fn.body, (n) => {
    if (ts.isCallExpression(n) && CHECKS.has(calleeName(n) ?? "")) {
      for (const arg of n.arguments) {
        for (const name of variablesIn(arg)) {
          checks.push({ name, at: n.getStart() });
        }
      }
    }
  });
  const out: PathValue[] = [];
  const read = (expr: ts.Node | undefined, at: number) => {
    for (const name of expr ? variablesIn(expr) : []) {
      out.push({
        name,
        checked: checks.some((c) => c.name === name && c.at < at),
      });
    }
  };
  each(fn.body, (n) => {
    if (ts.isTemplateExpression(n) && isConnectorPath(n)) {
      for (const span of n.templateSpans) {
        read(span.expression, span.expression.getStart());
      }
      return;
    }
    if (!ts.isCallExpression(n)) return;
    const name = calleeName(n);
    if (!name) return;
    const at = n.getStart();
    for (const i of helpers.get(name) ?? []) read(n.arguments[i], at);
    const helper = local.get(name);
    if (!helper || helper === fn) return;
    const params = helper.parameters.map((p) =>
      ts.isIdentifier(p.name) ? p.name.text : "",
    );
    for (const value of pathValues(helper, local, helpers, depth + 1)) {
      const i = params.indexOf(value.name);
      if (i < 0) out.push(value);
      else if (!value.checked) read(n.arguments[i], at);
    }
  });
  return out;
}

/**
 * Every lib function that puts one of its parameters into a connector path
 * unchecked, by parameter position: a handler that calls one checks first.
 */
function libPathHelpers(): Map<string, number[]> {
  const helpers = new Map(Object.entries(HAND_LISTED_HELPERS));
  const units = filesUnder(
    LIB_DIR,
    (n) => n.endsWith(".ts") && !n.endsWith(".d.ts"),
  ).map((file) => functionsOf(parse(file)));
  // A lib function that calls another one passes the duty on: repeat until
  // nothing new turns up.
  for (let round = 0; round < 5; round++) {
    let grew = false;
    for (const { local, exported } of units) {
      for (const [name, fn] of exported) {
        const params = fn.parameters.map((p) =>
          ts.isIdentifier(p.name) ? p.name.text : "",
        );
        const positions = new Set(helpers.get(name) ?? []);
        for (const value of pathValues(fn, local, helpers)) {
          const i = params.indexOf(value.name);
          if (i >= 0 && !value.checked && !positions.has(i)) {
            positions.add(i);
            grew = true;
          }
        }
        if (positions.size > 0) {
          helpers.set(
            name,
            [...positions].sort((a, b) => a - b),
          );
        }
      }
    }
    if (!grew) break;
  }
  return helpers;
}

interface RouteScan {
  route: string;
  handlers: { handler: string; values: PathValue[] }[];
  unread: string[];
  reachesConnector: boolean;
}

function scanRoutes(): RouteScan[] {
  const helpers = libPathHelpers();
  return filesUnder(API_DIR, (n) => n === "route.ts").map((file) => {
    const route = path.relative(API_DIR, path.dirname(file));
    const sf = parse(file);
    const { local, exported, unread } = functionsOf(sf);
    let reachesConnector = false;
    each(sf, (n) => {
      if (ts.isTemplateExpression(n) && isConnectorPath(n)) {
        reachesConnector = true;
      }
      if (ts.isCallExpression(n) && helpers.has(calleeName(n) ?? "")) {
        reachesConnector = true;
      }
    });
    const handlers = [...exported]
      .filter(([method]) => METHODS.has(method))
      .map(([method, fn]) => ({
        handler: `${method} ${route}`,
        values: pathValues(fn, local, helpers),
      }));
    return { route, handlers, unread, reachesConnector };
  });
}

const ROUTES = scanRoutes();
const HANDLERS = ROUTES.flatMap((r) => r.handlers);

describe("every handler that puts an id into a connector path checks it first", () => {
  it("finds the lib functions that put an argument into a connector path", () => {
    const helpers = libPathHelpers();
    expect(Object.fromEntries(helpers)).toMatchObject({
      getContext: [0],
      updateContextProperties: [0],
      removeParticipant: [0],
      pullTransferData: [0, 1],
    });
  });

  it("finds the handlers this change guards", () => {
    const building = HANDLERS.filter((h) => h.values.length > 0).map(
      (h) => h.handler,
    );
    expect(building).toEqual(
      expect.arrayContaining([
        "GET transfers",
        "POST transfers",
        "GET transfers/[id]",
        "GET transfers/[id]/data",
        "POST transfers/[id]/import",
        "GET negotiations",
        "POST negotiations",
        "GET negotiations/[id]",
        "GET negotiations/[id]/events",
        "GET agreements/[id]",
        "GET assets",
        "POST assets",
        "GET admin/policies",
        "PUT admin/policies",
        "DELETE admin/policies",
        "PATCH participants/[id]",
        "DELETE participants/[id]",
        "GET participants/[id]/credentials",
        "POST credentials/actions",
      ]),
    );
  });

  it("leaves no value unchecked outside the server-chosen list", () => {
    const unchecked = HANDLERS.flatMap((h) =>
      h.values
        .filter((v) => !v.checked && !SERVER_IDS[h.handler]?.[v.name])
        .map((v) => `${h.handler}: \${${v.name}}`),
    );
    expect([...new Set(unchecked)]).toEqual([]);
  });

  it("lists no server-chosen value the handler no longer puts into a path", () => {
    const stale = Object.entries(SERVER_IDS).flatMap(([handler, names]) =>
      Object.keys(names)
        .filter(
          (name) =>
            !HANDLERS.find((h) => h.handler === handler)?.values.some(
              (v) => v.name === name && !v.checked,
            ),
        )
        .map((name) => `${handler}: ${name}`),
    );
    expect(stale).toEqual([]);
  });

  it("can read every handler of a route that reaches a connector", () => {
    // `export const GET = wrap(handler)` or `export { handler as GET }`
    // would hide the handler from the checks above.
    const hidden = ROUTES.filter((r) => r.reachesConnector).flatMap((r) =>
      r.unread.map((method) => `${method} ${r.route}`),
    );
    expect(hidden).toEqual([]);
  });

  it("builds no connector path by concatenation", () => {
    const joined: string[] = [];
    for (const file of [
      ...filesUnder(API_DIR, (n) => n === "route.ts"),
      ...filesUnder(LIB_DIR, (n) => n.endsWith(".ts")),
    ]) {
      each(parse(file), (n) => {
        if (
          ts.isBinaryExpression(n) &&
          n.operatorToken.kind === ts.SyntaxKind.PlusToken &&
          [n.left, n.right].some(
            (side) =>
              (ts.isStringLiteral(side) ||
                ts.isNoSubstitutionTemplateLiteral(side)) &&
              CONNECTOR.test(side.text),
          )
        ) {
          joined.push(path.relative(SRC, file));
        }
      });
    }
    expect(joined).toEqual([]);
  });
});
