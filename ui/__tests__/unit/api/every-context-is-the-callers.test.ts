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
 * A route acts as the participant context a caller names only when the
 * session may act as it (ADR-129, lib/edc/own-context.ts): its own
 * organisation's context, or any for EDC_ADMIN. A PATIENT takes no part in
 * the exchange and is refused by the role gate first.
 *
 * Two checks, as in every-route-needs-a-session.test.ts. The inventory reads
 * every handler: one that takes a context from the caller (a `participantId`
 * in the query or body, or the `[id]` of api/participants/[id]) must gate on
 * a role list and call `refuseForeignContext()` before the id is used, or be
 * on the list below with its reason, so a new route cannot skip the binding.
 * One that lists the control plane's contexts admits only EDC_ADMIN or asks
 * `actsAs()` for each. The behaviour block calls each handler with the real
 * guard, as a patient and as a data user naming another organisation's
 * context, and expects a 403 with `{ error }` and no connector call.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readdirSync, readFileSync, statSync } from "fs";
import path from "path";
import { getServerSession } from "next-auth/next";
import { NextRequest } from "next/server";

// The real requireAuth(), against the mocked session (setup.ts mocks it open).
vi.unmock("@/lib/auth-guard");

const mockManagement = vi.fn();
const mockIdentity = vi.fn();
vi.mock("@/lib/edc", async (orig) => ({
  ...(await orig<typeof import("@/lib/edc")>()),
  edcClient: {
    management: (...a: unknown[]) => mockManagement(...a),
    identity: (...a: unknown[]) => mockIdentity(...a),
  },
}));

vi.mock("@/lib/neo4j", () => ({ runQuery: vi.fn(async () => []) }));

// Whose context an id is: the control plane's answer in production.
const IDENTITIES: Record<string, string> = {
  "ctx-pharmaco": "did:web:identityhub%3A7083:pharmaco",
  "ctx-alpha": "did:web:identityhub%3A7083:alpha-klinik",
};
vi.mock("@/lib/edc/context-lookup", () => ({
  identityOfContext: vi.fn(async (id: string) => IDENTITIES[id] ?? null),
  contextIdForDid: vi.fn(),
  forgetContexts: vi.fn(),
}));

import { __resetCacheForTests } from "@/lib/server-cache";
import { __resetSharedStateForTests } from "@/lib/shared-state";
import { recordDemo, DEMO_ONBOARDING_SCOPE } from "@/lib/demo-records";

const API_DIR = path.resolve(__dirname, "../../../src/app/api");

/**
 * Handlers that take a `participantId` from the caller and do not bind it,
 * each with its reason. They admit no role that the binding would narrow.
 */
const OPERATOR_ONLY: Record<string, string> = {
  "GET admin/policies":
    "EDC_ADMIN, and HDAB_AUTHORITY supervising every context's policies (Art. 57)",
  "POST admin/policies": "EDC_ADMIN only: the operator acts as every context",
  "PUT admin/policies": "EDC_ADMIN only: the operator acts as every context",
  "DELETE admin/policies": "EDC_ADMIN only: the operator acts as every context",
  "POST admin/participants":
    "EDC_ADMIN only: registers a participant in the graph, no context path",
  "DELETE participants/[id]":
    "EDC_ADMIN only: removes a participant registered through /onboarding",
};

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

/**
 * The names a caller's context comes under: `participantId` on the exchange,
 * `participantContextId` where a credential is requested (ADR-137).
 */
const CALLER_CONTEXT_NAMES = ["participantId", "participantContextId"];

/** Whether the body reads `name` from the caller's query or body. */
function readsCallerContext(body: string, name: string): boolean {
  return [
    new RegExp(String.raw`\.get\(\s*"${name}"\s*\)`),
    new RegExp(String.raw`\bbody\.${name}\b`),
    new RegExp(String.raw`\{[^}]*\b${name}\b[^}]*\}\s*=\s*body\b`),
  ].some((re) => re.test(body));
}

/**
 * Routes whose path names a participant context: under api/participants/[id]
 * the id is the control plane context id, which IdentityHub shares (ADR-078).
 */
const CONTEXT_IN_PATH = /^participants\/\[id\](\/|$)/;

/** The name the body reads a context under from the caller, or null. */
function callerContext(body: string): string | null {
  return CALLER_CONTEXT_NAMES.find((n) => readsCallerContext(body, n)) ?? null;
}

/** The name a handler takes a context from the caller under, or null. */
function contextParameter(route: string, body: string): string | null {
  return CONTEXT_IN_PATH.test(route) ? "id" : callerContext(body);
}

/** Calls that check the id rather than use it. */
const CHECKS = new Set([
  "refuseNonPlainIds",
  "isPlainId",
  "refuseForeignContext",
  "get",
]);

/** Where the id named `name` is first used: a template, or a call argument. */
function firstUse(body: string, name = "participantId"): number {
  // String literals name the parameter in error messages; they are not uses.
  const code = body.replace(/"(?:[^"\\\n]|\\.)*"/g, (s) =>
    " ".repeat(s.length),
  );
  const uses: number[] = [];
  const template = code.indexOf("${" + name + "}");
  if (template >= 0) uses.push(template);
  // `id` is also a property everywhere (`t.id`); only the variable counts.
  const ref = name === "id" ? String.raw`(?<![.\w$])id\b` : `\\b${name}\\b`;
  for (const m of code.matchAll(
    new RegExp(String.raw`(\w+)\(([^()]*?)` + ref, "g"),
  )) {
    if (!CHECKS.has(m[1])) uses.push(m.index ?? 0);
  }
  return uses.length ? Math.min(...uses) : -1;
}

/** What is wrong with a handler that takes a context as `name`. */
function bindingProblem(
  body: string,
  name: string | null = callerContext(body),
): string | null {
  if (!name) return null;
  if (/requireAuth\(\s*\)/.test(body)) {
    return "gates on any session, not on a role list";
  }
  const asked = body.indexOf("refuseForeignContext(");
  if (asked < 0) return "never asks refuseForeignContext()";
  const used = firstUse(body, name);
  if (used >= 0 && used < asked) {
    return "uses the id before refuseForeignContext()";
  }
  return null;
}

/** A handler that lists the control plane's contexts. */
const LISTS_CONTEXTS = /\b(listContexts|listTenantViews)\(/;

/** What is wrong with a handler that lists contexts. */
function listingProblem(body: string): string | null {
  if (!LISTS_CONTEXTS.test(body)) return null;
  if (/requireAuth\(\s*\[\s*"EDC_ADMIN"\s*\]\s*\)/.test(body)) return null;
  if (/requireAuth\(\s*\)/.test(body)) {
    return "gates on any session, not on a role list";
  }
  return body.includes("actsAs(")
    ? null
    : "lists contexts without asking actsAs()";
}

function handlers(text: string): [string, string][] {
  return [
    ...text.matchAll(
      /export async function (GET|POST|PUT|DELETE|PATCH)\b([\s\S]*?)(?=\nexport async function|$)/g,
    ),
  ].map(([, method, body]) => [method, body]);
}

describe("a route acts as a context only when the session may (ADR-129)", () => {
  it("binds every handler that takes a context from the caller", () => {
    const files = routeFiles(API_DIR);
    expect(files.length).toBeGreaterThan(50);
    const problems: string[] = [];
    const bound: string[] = [];
    for (const file of files) {
      const route = path.relative(API_DIR, path.dirname(file));
      for (const [method, body] of handlers(readFileSync(file, "utf8"))) {
        const name = `${method} ${route}`;
        const param = contextParameter(route, body);
        if (name in OPERATOR_ONLY) continue;
        const problem = bindingProblem(body, param);
        if (problem) problems.push(`${name}: ${problem}`);
        else if (param) bound.push(name);
      }
    }
    expect(problems).toEqual([]);
    // The thirteen handlers of the exchange and the two that take the context
    // from the path, at least.
    expect(bound).toEqual(
      expect.arrayContaining([
        "GET participants/[id]/credentials",
        "PATCH participants/[id]",
        "POST credentials/request",
      ]),
    );
    expect(bound.length).toBeGreaterThanOrEqual(15);
  });

  it("lists no exception that no longer takes a context", () => {
    const takes = new Set<string>();
    for (const file of routeFiles(API_DIR)) {
      const route = path.relative(API_DIR, path.dirname(file));
      for (const [method, body] of handlers(readFileSync(file, "utf8"))) {
        if (contextParameter(route, body)) takes.add(`${method} ${route}`);
      }
    }
    expect(Object.keys(OPERATOR_ONLY).filter((h) => !takes.has(h))).toEqual([]);
  });

  it("lists contexts only for the operator, or each as the session may act as it", () => {
    const problems: string[] = [];
    const asking: string[] = [];
    for (const file of routeFiles(API_DIR)) {
      const route = path.relative(API_DIR, path.dirname(file));
      for (const [method, body] of handlers(readFileSync(file, "utf8"))) {
        const problem = listingProblem(body);
        if (problem) problems.push(`${method} ${route}: ${problem}`);
        else if (LISTS_CONTEXTS.test(body) && body.includes("actsAs(")) {
          asking.push(`${method} ${route}`);
        }
      }
    }
    expect(problems).toEqual([]);
    expect(asking).toEqual(
      expect.arrayContaining(["GET participants", "GET participants/me"]),
    );
  });

  it("would catch a handler that skips the binding or asks too late", () => {
    const never = `
      const auth = await requireAuth(EXCHANGE_ROLES);
      const participantId = req.nextUrl.searchParams.get("participantId");
      const refused = refuseNonPlainIds({ participantId });
      await edcClient.management(\`/v5/participants/\${participantId}/assets\`);`;
    const late = `
      const auth = await requireAuth(EXCHANGE_ROLES);
      const { participantId, assetId } = body;
      if (!participantId) return bad("participantId is required");
      const rows = await listDemo("transfer", participantId);
      const foreign = await refuseForeignContext(auth.session, participantId);`;
    const open = `
      const auth = await requireAuth();
      const participantId = typeof body.participantId === "string" ? body.participantId : "";
      const foreign = await refuseForeignContext(auth.session, participantId);`;
    const good = `
      const auth = await requireAuth(EXCHANGE_ROLES);
      const participantId = req.nextUrl.searchParams.get("participantId");
      if (!participantId) return NextResponse.json({ error: "participantId is required" });
      const refused = refuseNonPlainIds({ participantId });
      const foreign = await refuseForeignContext(auth.session, participantId);
      await edcClient.management(\`/v5/participants/\${participantId}/assets\`);`;
    expect(bindingProblem(never)).toBe("never asks refuseForeignContext()");
    expect(bindingProblem(late)).toBe(
      "uses the id before refuseForeignContext()",
    );
    expect(bindingProblem(open)).toBe(
      "gates on any session, not on a role list",
    );
    expect(bindingProblem(good)).toBeNull();
  });

  it("would catch the credential request that took any context", () => {
    const old = `
      const auth = await requireAuth();
      const body = await req.json();
      const { participantContextId, credentialType } = body;
      return NextResponse.json({ participantContextId, credentialType });`;
    expect(callerContext(old)).toBe("participantContextId");
    expect(bindingProblem(old)).toBe(
      "gates on any session, not on a role list",
    );
  });

  it("would catch a context in the path used before the check", () => {
    const pathLate = `
      const auth = await requireAuth(EXCHANGE_ROLES);
      const { id } = await params;
      const refused = refuseNonPlainIds({ id });
      const ctx = await getContext(id);
      const foreign = await refuseForeignContext(auth.session, id);`;
    const pathGood = `
      const auth = await requireAuth(EXCHANGE_ROLES);
      const { id } = await params;
      const refused = refuseNonPlainIds({ id });
      const foreign = await refuseForeignContext(auth.session, id);
      const ctx = await getContext(id);
      return NextResponse.json([{ profileId: ctx.id }]);`;
    expect(contextParameter("participants/[id]/credentials", "")).toBe("id");
    expect(contextParameter("participants/[id]", "")).toBe("id");
    expect(contextParameter("transfers/[id]", "")).toBeNull();
    expect(bindingProblem(pathLate, "id")).toBe(
      "uses the id before refuseForeignContext()",
    );
    expect(bindingProblem(pathGood, "id")).toBeNull();
  });

  it("would catch a handler that lists contexts without asking", () => {
    const shown = `
      const auth = await requireAuth(EXCHANGE_ROLES);
      return NextResponse.json(await listTenantViews());`;
    const filtered = `
      const auth = await requireAuth(EXCHANGE_ROLES);
      return NextResponse.json(await listTenantViews((c) => actsAs(auth.session, c.identity)));`;
    const operator = `
      const auth = await requireAuth(["EDC_ADMIN"]);
      const contexts = await listContexts();`;
    expect(listingProblem(shown)).toBe(
      "lists contexts without asking actsAs()",
    );
    expect(listingProblem(filtered)).toBeNull();
    expect(listingProblem(operator)).toBeNull();
  });
});

/* ── Behaviour, with the real guard ─────────────────────────────────── */

const PATIENT = {
  user: { id: "patient1", name: "Patient One", email: "patient1@demo.ehds" },
  roles: ["PATIENT"],
};
const RESEARCHER = {
  user: {
    id: "researcher",
    name: "Researcher",
    email: "researcher@pharmaco.de",
  },
  roles: ["EDC_USER_PARTICIPANT", "DATA_USER"],
};
const ADMIN = {
  user: {
    id: "edcadmin",
    name: "EDC Admin",
    email: "admin@health-dataspace.local",
  },
  roles: ["EDC_ADMIN"],
};

function signIn(session: object | null) {
  vi.mocked(getServerSession).mockResolvedValue(session as never);
}

const url = (p: string) => `http://localhost${p}`;
const get = (p: string) => new NextRequest(url(p));
const post = (p: string, body: object) =>
  new NextRequest(url(p), { method: "POST", body: JSON.stringify(body) });
const patch = (p: string, body: object) =>
  new NextRequest(url(p), { method: "PATCH", body: JSON.stringify(body) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** Each handler of the exchange, called as the context `ctx`. */
const HANDLERS: [string, (ctx: string) => Promise<Response>][] = [
  [
    "GET /api/transfers",
    async (ctx) =>
      (await import("@/app/api/transfers/route")).GET(
        get(`/api/transfers?participantId=${ctx}`),
      ),
  ],
  [
    "POST /api/transfers",
    async (ctx) =>
      (await import("@/app/api/transfers/route")).POST(
        post("/api/transfers", {
          participantId: ctx,
          contractId: "agreement-1",
          counterPartyAddress: "http://provider/api/dsp/2025-1",
          consumerDid: "did:web:pharmaco.de:research",
        }),
      ),
  ],
  [
    "GET /api/transfers/[id]",
    async (ctx) =>
      (await import("@/app/api/transfers/[id]/route")).GET(
        get(`/api/transfers/tp-1?participantId=${ctx}`),
        params("tp-1"),
      ),
  ],
  [
    "GET /api/transfers/[id]/data",
    async (ctx) =>
      (await import("@/app/api/transfers/[id]/data/route")).GET(
        get(`/api/transfers/tp-1/data?participantId=${ctx}`),
        params("tp-1"),
      ),
  ],
  [
    "POST /api/transfers/[id]/import",
    async (ctx) =>
      (await import("@/app/api/transfers/[id]/import/route")).POST(
        post("/api/transfers/tp-1/import", { participantId: ctx }),
        params("tp-1"),
      ),
  ],
  [
    "GET /api/negotiations",
    async (ctx) =>
      (await import("@/app/api/negotiations/route")).GET(
        get(`/api/negotiations?participantId=${ctx}`),
      ),
  ],
  [
    "POST /api/negotiations",
    async (ctx) =>
      (await import("@/app/api/negotiations/route")).POST(
        post("/api/negotiations", {
          participantId: ctx,
          assetId: "fhir-patient-search",
          offerId: "offer-1",
        }),
      ),
  ],
  [
    "GET /api/negotiations/[id]",
    async (ctx) =>
      (await import("@/app/api/negotiations/[id]/route")).GET(
        get(`/api/negotiations/neg-1?participantId=${ctx}`),
        params("neg-1"),
      ),
  ],
  [
    "GET /api/negotiations/[id]/events",
    async (ctx) =>
      (await import("@/app/api/negotiations/[id]/events/route")).GET(
        get(`/api/negotiations/neg-1/events?participantId=${ctx}`),
        params("neg-1"),
      ),
  ],
  [
    "GET /api/agreements/[id]",
    async (ctx) =>
      (await import("@/app/api/agreements/[id]/route")).GET(
        get(`/api/agreements/agr-1?participantId=${ctx}`),
        params("agr-1"),
      ),
  ],
  [
    "GET /api/agreements/reusable",
    async (ctx) =>
      (await import("@/app/api/agreements/reusable/route")).GET(
        get(
          `/api/agreements/reusable?participantId=${ctx}&assetId=fhir-patient-search&providerDid=did:web:alpha-klinik.de:participant`,
        ),
      ),
  ],
  [
    "GET /api/assets",
    async (ctx) =>
      (await import("@/app/api/assets/route")).GET(
        get(`/api/assets?participantId=${ctx}`),
      ),
  ],
  [
    "GET /api/assets/datasets",
    async (ctx) =>
      (await import("@/app/api/assets/datasets/route")).GET(
        get(`/api/assets/datasets?participantId=${ctx}`),
      ),
  ],
  [
    "GET /api/assets/[id]/dataset",
    async (ctx) =>
      (await import("@/app/api/assets/[id]/dataset/route")).GET(
        get(`/api/assets/a/dataset?participantId=${ctx}`),
        params("a"),
      ),
  ],
  [
    "PUT /api/assets/[id]/dataset",
    async (ctx) =>
      (await import("@/app/api/assets/[id]/dataset/route")).PUT(
        new NextRequest(url("/api/assets/a/dataset"), {
          method: "PUT",
          body: JSON.stringify({ participantId: ctx, datasetId: "dataset:a" }),
        }),
        params("a"),
      ),
  ],
  [
    "POST /api/assets",
    async (ctx) =>
      (await import("@/app/api/assets/route")).POST(
        post("/api/assets", {
          participantId: ctx,
          assetId: "asset-1",
          name: "Asset",
        }),
      ),
  ],
  [
    "GET /api/participants/[id]/credentials",
    async (ctx) =>
      (await import("@/app/api/participants/[id]/credentials/route")).GET(
        get(`/api/participants/${ctx}/credentials`),
        params(ctx),
      ),
  ],
  [
    "PATCH /api/participants/[id]",
    async (ctx) =>
      (await import("@/app/api/participants/[id]/route")).PATCH(
        patch(`/api/participants/${ctx}`, {
          properties: { displayName: "Renamed" },
        }),
        params(ctx),
      ),
  ],
  [
    "POST /api/credentials/request",
    async (ctx) =>
      (await import("@/app/api/credentials/request/route")).POST(
        post("/api/credentials/request", {
          participantContextId: ctx,
          credentialType: "MembershipCredential",
        }),
      ),
  ],
];

/** A handler of the table by name. */
const handler = (name: string) => {
  const found = HANDLERS.find(([n]) => n === name);
  if (!found) throw new Error(`no handler ${name}`);
  return found[1];
};

/** Two contexts on the control plane: PharmaCo's and AlphaKlinik's. */
function twoContexts() {
  mockManagement.mockImplementation(async (p: string) =>
    p === "/v5/participants"
      ? [
          {
            "@id": "ctx-pharmaco",
            identity: IDENTITIES["ctx-pharmaco"],
            state: "ACTIVATED",
          },
          {
            "@id": "ctx-alpha",
            identity: IDENTITIES["ctx-alpha"],
            state: "ACTIVATED",
          },
        ]
      : [],
  );
}

const listMine = async () =>
  (await import("@/app/api/participants/me/route")).GET();

beforeEach(() => {
  mockManagement.mockReset();
  mockManagement.mockResolvedValue([]);
  mockIdentity.mockReset();
  mockIdentity.mockResolvedValue([]);
  __resetCacheForTests();
  __resetSharedStateForTests();
});

describe("a patient takes no part in the exchange", () => {
  beforeEach(() => signIn(PATIENT));

  it.each(HANDLERS)("%s answers 403 with { error }", async (_name, call) => {
    const res = await call("ctx-pharmaco");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Forbidden" });
    expect(mockManagement).not.toHaveBeenCalled();
    expect(mockIdentity).not.toHaveBeenCalled();
  });

  it("GET /api/participants answers 403 with { error }", async () => {
    const res = await (await import("@/app/api/participants/route")).GET();
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Forbidden" });
  });

  it("GET /api/participants/me answers 403 with { error }", async () => {
    const res = await listMine();
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Forbidden" });
    expect(mockManagement).not.toHaveBeenCalled();
  });

  it("GET /api/tasks answers 403 with { error }", async () => {
    const res = await (
      await import("@/app/api/tasks/route")
    ).GET(new Request(url("/api/tasks")));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Forbidden" });
  });
});

/**
 * Handlers a data user is refused by role before any context is read: a
 * data user registers no asset (ADR-137) and offers none (ADR-141). A holder
 * of another organisation is refused for the context, in its own block below.
 */
const NOT_FOR_DATA_USERS = new Set([
  "POST /api/assets",
  "PUT /api/assets/[id]/dataset",
]);

describe("a data user acts only as its own organisation's context", () => {
  beforeEach(() => signIn(RESEARCHER));

  it.each(HANDLERS.filter(([name]) => !NOT_FOR_DATA_USERS.has(name)))(
    "%s answers 403 with { error } for another organisation's context",
    async (_name, call) => {
      const res = await call("ctx-alpha");
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.error).toBe("Forbidden");
      expect(body.reason).toContain("its own organisation");
      expect(JSON.stringify(body)).not.toContain("ctx-alpha");
      expect(mockManagement).not.toHaveBeenCalled();
      expect(mockIdentity).not.toHaveBeenCalled();
    },
  );

  it.each(HANDLERS)(
    "%s answers 403 for a context no organisation is known for",
    async (_name, call) => {
      const res = await call("ctx-unknown");
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("Forbidden");
    },
  );

  it("reads its own context's transfers", async () => {
    const res = await HANDLERS[0][1]("ctx-pharmaco");
    expect(res.status).toBe(200);
    expect(mockManagement).toHaveBeenCalledWith(
      "/v5/participants/ctx-pharmaco/transferprocesses/request",
      "POST",
      expect.anything(),
    );
  });

  it("acts as a bundled context of its organisation when the control plane names none", async () => {
    // public/mock/participants.json: PharmaCo's context in the demo.
    const res = await HANDLERS[0][1]("772f6576b2a6472cb2e373dabc928517");
    expect(res.status).toBe(200);
    const alpha = await HANDLERS[0][1]("24be78bf13fc4873b503844d908fcbd2");
    expect(alpha.status).toBe(403);
  });

  it("is told which contexts it may act as", async () => {
    mockManagement.mockImplementation(async (p: string) =>
      p === "/v5/participants"
        ? [
            {
              "@id": "ctx-pharmaco",
              identity: IDENTITIES["ctx-pharmaco"],
              state: "ACTIVATED",
            },
            {
              "@id": "ctx-alpha",
              identity: IDENTITIES["ctx-alpha"],
              state: "ACTIVATED",
            },
          ]
        : [],
    );
    const res = await (await import("@/app/api/participants/route")).GET();
    const list = (await res.json()) as { "@id": string; mayActAs: boolean }[];
    expect(Object.fromEntries(list.map((p) => [p["@id"], p.mayActAs]))).toEqual(
      { "ctx-pharmaco": true, "ctx-alpha": false },
    );
  });

  it("lists only its own contexts' tasks", async () => {
    mockManagement.mockImplementation(async (p: string) => {
      if (p === "/v5/participants") {
        return [
          { "@id": "ctx-pharmaco", identity: IDENTITIES["ctx-pharmaco"] },
          { "@id": "ctx-alpha", identity: IDENTITIES["ctx-alpha"] },
        ];
      }
      const ctx = p.split("/")[3];
      return p.includes("contractnegotiations")
        ? [{ "@id": `neg-${ctx}`, state: "FINALIZED", assetId: "a" }]
        : [];
    });
    const res = await (
      await import("@/app/api/tasks/route")
    ).GET(new Request(url("/api/tasks")));
    const body = (await res.json()) as { tasks: { id: string }[] };
    expect(body.tasks.map((t) => t.id)).toEqual(["neg-ctx-pharmaco"]);
    expect(
      mockManagement.mock.calls.some(([p]) => String(p).includes("ctx-alpha")),
    ).toBe(false);
  });

  it("sees another context's assets without their backend address", async () => {
    mockManagement.mockImplementation(async (p: string) => {
      if (p === "/v5/participants") {
        return [
          { "@id": "ctx-pharmaco", identity: IDENTITIES["ctx-pharmaco"] },
          { "@id": "ctx-alpha", identity: IDENTITIES["ctx-alpha"] },
        ];
      }
      const ctx = p.split("/")[3];
      return [
        {
          "@id": `asset-${ctx}`,
          properties: { name: ctx },
          dataAddress: { baseUrl: `http://${ctx}.internal/fhir` },
          privateProperties: { note: "kept" },
        },
      ];
    });
    const res = await (
      await import("@/app/api/assets/route")
    ).GET(get("/api/assets"));
    const groups = (await res.json()) as {
      participantId: string;
      assets: Record<string, unknown>[];
    }[];
    const of = (ctx: string) =>
      groups.find((g) => g.participantId === ctx)?.assets[0];
    expect(of("ctx-alpha")).not.toHaveProperty("dataAddress");
    expect(of("ctx-alpha")).not.toHaveProperty("privateProperties");
    expect(of("ctx-alpha")).toMatchObject({ name: "ctx-alpha" });
    expect(of("ctx-pharmaco")).toHaveProperty("dataAddress");
  });

  it("is shown only its own contexts as its own (GET /api/participants/me)", async () => {
    twoContexts();
    const res = await listMine();
    expect(res.status).toBe(200);
    const list = (await res.json()) as { id: string }[];
    expect(list.map((t) => t.id)).toEqual(["ctx-pharmaco"]);
    // Another organisation's context is not even asked about its credential.
    expect(
      mockIdentity.mock.calls.some(([p]) => String(p).includes("ctx-alpha")),
    ).toBe(false);
  });

  it("is not shown a registration that has no context yet (GET /api/participants/me)", async () => {
    twoContexts();
    await recordDemo("participant", DEMO_ONBOARDING_SCOPE, {
      "@id": "registration-without-context",
    });
    const list = (await (await listMine()).json()) as Record<string, unknown>[];
    expect(list.map((t) => t.id ?? t["@id"])).toEqual(["ctx-pharmaco"]);
  });

  it("reads its own context's credentials", async () => {
    const res = await handler("GET /api/participants/[id]/credentials")(
      "ctx-pharmaco",
    );
    expect(res.status).toBe(200);
    expect(mockIdentity).toHaveBeenCalledWith(
      "/v1/participants/ctx-pharmaco/credentials",
    );
  });

  it("changes its own context's details", async () => {
    const res = await handler("PATCH /api/participants/[id]")("ctx-pharmaco");
    expect(res.status).toBe(200);
    expect(mockManagement).toHaveBeenCalledWith(
      "/v5/participants/ctx-pharmaco",
      "PUT",
      expect.objectContaining({
        properties: expect.objectContaining({ displayName: "Renamed" }),
      }),
    );
  });
});

describe("a data holder registers assets in its own organisation's context only", () => {
  const LMC = {
    user: { id: "lmcuser", name: "LMC User", email: "lmc@limburg-mc.nl" },
    roles: ["EDC_USER_PARTICIPANT", "DATA_HOLDER"],
  };

  // Registering offers an asset, and so does linking one later (ADR-141).
  const OFFERING = ["POST /api/assets", "PUT /api/assets/[id]/dataset"];

  it.each(OFFERING)(
    "%s answers 403 with { error, reason } for AlphaKlinik's context",
    async (name) => {
      signIn(LMC);
      const res = await handler(name)("ctx-alpha");
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.reason).toContain("its own organisation");
      expect(JSON.stringify(body)).not.toContain("ctx-alpha");
      expect(mockManagement).not.toHaveBeenCalled();
    },
  );

  it.each(OFFERING)(
    "%s refuses a data user by role, even for its own context (ADR-137)",
    async (name) => {
      signIn(RESEARCHER);
      const res = await handler(name)("ctx-pharmaco");
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "Forbidden" });
      expect(mockManagement).not.toHaveBeenCalled();
    },
  );
});

describe("an operator acts as any context", () => {
  beforeEach(() => signIn(ADMIN));

  it("reads AlphaKlinik's transfers", async () => {
    const res = await HANDLERS[0][1]("ctx-alpha");
    expect(res.status).toBe(200);
  });

  it("is told it may act as every context", async () => {
    mockManagement.mockImplementation(async (p: string) =>
      p === "/v5/participants"
        ? [
            {
              "@id": "ctx-alpha",
              identity: IDENTITIES["ctx-alpha"],
              state: "ACTIVATED",
            },
          ]
        : [],
    );
    const res = await (await import("@/app/api/participants/route")).GET();
    const list = (await res.json()) as { mayActAs: boolean }[];
    expect(list.every((p) => p.mayActAs)).toBe(true);
  });

  it("is shown every context as its own (GET /api/participants/me)", async () => {
    twoContexts();
    const res = await listMine();
    const list = (await res.json()) as { id: string }[];
    expect(list.map((t) => t.id).sort()).toEqual(["ctx-alpha", "ctx-pharmaco"]);
  });

  it("is shown a registration that has no context yet, first (GET /api/participants/me)", async () => {
    twoContexts();
    await recordDemo("participant", DEMO_ONBOARDING_SCOPE, {
      "@id": "registration-without-context",
    });
    const list = (await (await listMine()).json()) as Record<string, unknown>[];
    expect(list.map((t) => t.id ?? t["@id"])).toEqual([
      "registration-without-context",
      "ctx-pharmaco",
      "ctx-alpha",
    ]);
  });

  it("reads and changes AlphaKlinik's context", async () => {
    expect(
      (await handler("GET /api/participants/[id]/credentials")("ctx-alpha"))
        .status,
    ).toBe(200);
    expect(
      (await handler("PATCH /api/participants/[id]")("ctx-alpha")).status,
    ).toBe(200);
  });
});
