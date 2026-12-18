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
 * ADR-100 step 4 (#1236) at the routes: with SPE-2's gateway configured and
 * SPE_DIRECT_BOLT off, POST /federated/query and GET /federated/stats ask
 * SPE-2 only through POST /federated/run with mutual TLS, pass the query's
 * federationQueryId, and never receive an unmasked count from it. The
 * coordinator keeps its own masking and combineCounts as a second line.
 * SPE-1 here is the hub graph, which is no workspace and is read directly.
 */
import { rmSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { TLSSocket } from "node:tls";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { COORDINATOR, hasOpenssl, makeSpeCerts } from "./spe-certs.js";

const certs = hasOpenssl ? makeSpeCerts() : null;
const seen: Array<{ cn: unknown; body: Record<string, any> }> = [];
let reply: (body: Record<string, any>) => [number, unknown] = () => [500, {}];

let gateway: Server | null = null;
if (certs) {
  gateway = createServer(
    {
      key: certs.serverKey,
      cert: certs.serverCert,
      ca: [certs.ca],
      requestCert: true,
      rejectUnauthorized: true,
    },
    (req, res) => {
      let text = "";
      req.on("data", (c) => (text += c));
      req.on("end", () => {
        const body = JSON.parse(text);
        seen.push({
          cn: (req.socket as TLSSocket).getPeerCertificate().subject?.CN,
          body,
        });
        const [status, out] = reply(body);
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(out));
      });
    },
  );
  const port = await new Promise<number>((done) =>
    gateway!.listen(0, "localhost", () =>
      done((gateway!.address() as { port: number }).port),
    ),
  );
  // Read by config.ts when the proxy is imported below.
  process.env.NEO4J_SPE2_GATEWAY_URL = `https://localhost:${port}`;
  process.env.NEO4J_SPE_CA_FILE = certs.caFile;
  process.env.NEO4J_SPE_CLIENT_KEY_FILE = certs.coordinatorKeyFile;
  process.env.NEO4J_SPE_CLIENT_CERT_FILE = certs.coordinatorCertFile;
  process.env.SPE_DIRECT_BOLT = "false";
}

const mockRun = vi.fn();
const mockSession = { run: mockRun, close: vi.fn() };
const mockDriver = {
  session: vi.fn(() => mockSession),
  getServerInfo: vi.fn().mockResolvedValue({ address: "mock:7687" }),
  close: vi.fn(),
};
const appendQueryAudit = vi.fn().mockResolvedValue({});
vi.mock("../src/audit-chain.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/audit-chain.js")>()),
  appendQueryAudit: (...a: unknown[]) => appendQueryAudit(...a),
}));
vi.mock("neo4j-driver", () => ({
  default: {
    driver: vi.fn(() => mockDriver),
    auth: { basic: vi.fn() },
    int: vi.fn((n: number) => n),
    isInt: vi.fn(() => false),
    integer: { toNumber: (n: unknown) => Number(n) },
  },
}));

const { app, main } = await import("../src/index.js");
const { setSpe2Driver } = await import("../src/db.js");
import supertest from "supertest";

const request = supertest(app);

function fakeResult(rows: Array<Record<string, unknown>>) {
  return {
    records: rows.map((row) => ({
      keys: Object.keys(row),
      get: (k: string) => row[k],
    })),
  };
}

describe.skipIf(!hasOpenssl)("the federated routes through the gateway", () => {
  beforeAll(async () => {
    vi.spyOn(app, "listen").mockImplementation(
      (_port: unknown, cb?: () => void) => {
        if (cb) cb();
        return { close: vi.fn() } as never;
      },
    );
    await main();
    // SPE-2 is a workspace the proxy has a Bolt driver for, as on Azure.
    setSpe2Driver(mockDriver as never);
  });

  afterAll(async () => {
    await new Promise((d) => gateway?.close(d));
    if (certs) rmSync(certs.dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    mockRun.mockReset();
    appendQueryAudit.mockReset();
    appendQueryAudit.mockResolvedValue({});
    seen.length = 0;
  });

  const COUNT = "MATCH (p:Patient) RETURN p.gender AS gender, count(p) AS n";

  it("asks SPE-2 only through its gateway, with the query's id, and masks the hub's count itself", async () => {
    // The hub graph as SPE-1 answers over Bolt, unmasked; SPE-2's gateway
    // has masked its own small count already.
    mockRun.mockResolvedValue(fakeResult([{ gender: "female", n: 3 }]));
    reply = (b) => [
      200,
      {
        federationQueryId: b.federationQueryId,
        rows: [
          { gender: "female", n: "<5" },
          { gender: "male", n: 9 },
        ],
      },
    ];
    const res = await request.post("/federated/query").send({
      cypher: COUNT,
      odrlScope: {
        participantId: "did:web:pharmaco.de:research",
        participantName: "PharmaCo Research AG",
        permissions: [],
        prohibitions: [],
        accessibleDatasets: [],
        temporalLimit: null,
        policyIds: [],
        hasActiveContract: true,
        hdabApproved: true,
        permits: [{ permitId: "permit-medreg-42", purpose: "research" }],
      },
    });
    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0].cn).toBe(COORDINATOR);
    expect(seen[0].body).toMatchObject({
      federationQueryId: res.body.federationQueryId,
      cypher: COUNT,
      minK: 5,
      permitId: "permit-medreg-42",
    });
    // Only the hub was asked over Bolt; the gateway's workspace was not.
    // (The hub's own TransferEvent write goes to the same mocked session.)
    const queries = mockRun.mock.calls.filter(
      (c) => !String(c[0]).includes("TransferEvent"),
    );
    expect(queries).toHaveLength(1);
    expect(res.body.results).toEqual([
      { _source: "SPE-1", gender: "female", n: "<5" },
      { _source: "SPE-2", gender: "female", n: "<5" },
      { _source: "SPE-2", gender: "male", n: 9 },
    ]);
    expect(res.body.sources).toEqual(["SPE-1", "SPE-2"]);
  });

  it("reports SPE-2 as failed when its gateway answers nothing", async () => {
    mockRun.mockResolvedValue(fakeResult([{ n: 40 }]));
    reply = () => [503, { error: "the workspace could not record the query" }];
    const res = await request
      .post("/federated/query")
      .send({ cypher: "MATCH (p:Patient) RETURN count(p) AS n" });
    expect(res.status).toBe(200);
    expect(res.body.results).toContainEqual({
      _source: "SPE-2",
      _error: "SPE query failed",
    });
    expect(JSON.stringify(res.body)).not.toContain("could not record");
  });

  it("adds the statistics without a count the gateway masked", async () => {
    // SPE-1 (the hub): 20 patients and the conditions, over Bolt.
    mockRun
      .mockResolvedValueOnce(
        fakeResult([
          { patients: 20, encounters: 50, conditions: 30, observations: 90 },
        ]),
      )
      .mockResolvedValueOnce(fakeResult([{ name: "Asthma", cnt: 6 }]))
      .mockResolvedValueOnce(fakeResult([{ gender: "female", cnt: 11 }]));
    // SPE-2: the gateway masked every count below 5.
    reply = (b) => {
      const c = String(b.cypher);
      const rows = c.includes("observations")
        ? [{ patients: "<5", encounters: 12, conditions: 8, observations: 40 }]
        : c.includes("c.name")
          ? [{ name: "Asthma", cnt: "<5" }]
          : [{ gender: "female", cnt: "<5" }];
      return [200, { federationQueryId: b.federationQueryId, rows }];
    };
    const res = await request.get("/federated/stats");
    expect(res.status).toBe(200);
    expect(seen.map((s) => s.body.federationQueryId)).toEqual(
      Array(3).fill(res.body.federationQueryId),
    );
    expect(res.body.totals).toEqual({
      patients: 20,
      encounters: 62,
      conditions: 38,
      observations: 130,
    });
    expect(res.body.aggregatedConditions).toEqual([
      { name: "Asthma", count: 6 },
    ]);
    const spe2 = res.body.perSpe.find(
      (s: { source: string }) => s.source === "SPE-2",
    );
    expect(spe2.patients).toBe("<5");
  });
});

// The file must not leave the gateway settings to the next file's imports.
afterAll(() => {
  for (const name of [
    "NEO4J_SPE2_GATEWAY_URL",
    "NEO4J_SPE_CA_FILE",
    "NEO4J_SPE_CLIENT_KEY_FILE",
    "NEO4J_SPE_CLIENT_CERT_FILE",
    "SPE_DIRECT_BOLT",
  ])
    delete process.env[name];
});
