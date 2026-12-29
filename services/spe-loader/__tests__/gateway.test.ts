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
 * ADR-100 decision 2 (#1236): each workspace answers a federated query
 * through its own gateway, inside the attested group. Over a real TLS
 * server with certificates made here (by spe-tls.sh and
 * sign-coordinator-cert.sh, as on Azure): only the coordinator's client
 * certificate from the SPE CA gets an answer; the coordinator's refusals are
 * applied again; nothing is answered when the record cannot be written; the
 * query runs without the persons who opted out (Art. 71, ADR-062); and every
 * count below k leaves as "<k", with the same code the proxy masks with.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { Server } from "node:https";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import neo4j from "neo4j-driver";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createGateway,
  DEFAULT_COORDINATOR,
  gatewayFromEnv,
  kFor,
  neo4jStore,
  parseRun,
  type GatewayOptions,
  type GatewayStore,
  type QueryEvent,
  type QueryOutcome,
} from "../src/gateway.js";

const SPE_TLS = resolve(__dirname, "../../../scripts/azure/spe-tls.sh");
const SIGN_COORDINATOR = resolve(
  __dirname,
  "../../../scripts/azure/sign-coordinator-cert.sh",
);

const hasOpenssl = (() => {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const ID = "0b9e6a3c-2f4d-4c1e-9a7b-5d6e7f8a9b0c";
const COUNT_BY_GENDER =
  "MATCH (p:Patient) RETURN p.gender AS gender, count(p) AS n";

type Row = Record<string, unknown>;

/** The workspace's Neo4j, recorded: what was written, read and finished. */
function fakeStore(
  opts: {
    rows?: Row[];
    recordFails?: boolean;
    readFails?: boolean;
    finishFails?: boolean;
  } = {},
) {
  const calls: Array<
    | { op: "record"; e: QueryEvent }
    | { op: "read"; cypher: string; params: Row; id: string }
    | { op: "finish"; e: QueryEvent; o: QueryOutcome }
  > = [];
  const store: GatewayStore = {
    async record(e) {
      calls.push({ op: "record", e });
      if (opts.recordFails) throw new Error("Neo.TransientError: no leader");
    },
    async read(cypher, params, id) {
      calls.push({ op: "read", cypher, params, id });
      if (opts.readFails) throw new Error(`failed on ${cypher}`);
      return opts.rows ?? [];
    },
    async finish(e, o) {
      calls.push({ op: "finish", e, o });
      if (opts.finishFails) throw new Error("gone");
    },
  };
  return { store, calls };
}

describe("parseRun and kFor", () => {
  it("takes the fields of a run and nothing else from the scope", () => {
    const run = parseRun({
      federationQueryId: ID,
      cypher: COUNT_BY_GENDER,
      params: { a: 1 },
      permitId: "permit-1",
      scope: { art71Exception: true, participantId: "x" },
    });
    expect(run).toEqual({
      federationQueryId: ID,
      cypher: COUNT_BY_GENDER,
      params: { a: 1 },
      permitId: "permit-1",
      scope: { art71Exception: true },
    });
  });

  it("refuses what is not a run", () => {
    const status = (b: unknown) => (parseRun(b) as { status?: number }).status;
    expect(status({ cypher: "RETURN 1" })).toBe(400);
    expect(
      status({ federationQueryId: "not-a-uuid", cypher: "RETURN 1" }),
    ).toBe(400);
    expect(status({ federationQueryId: ID, cypher: "  " })).toBe(400);
    expect(
      status({ federationQueryId: ID, cypher: "RETURN 1", params: [] }),
    ).toBe(400);
    expect(
      status({ federationQueryId: ID, cypher: "RETURN 1", permitId: 3 }),
    ).toBe(400);
    expect(status([1])).toBe(400);
  });

  it("never lets k fall below the workspace minimum", () => {
    expect(kFor(3, 5)).toBe(5);
    expect(kFor(11, 5)).toBe(11);
    expect(kFor("2", 5)).toBe(5);
    expect(kFor(undefined, 5)).toBe(5);
    expect(kFor(5.5, 5)).toBe(5);
  });
});

describe.skipIf(!hasOpenssl)("the gateway over mutual TLS", () => {
  let dir: string;
  let ca: Buffer;
  let server: Server;
  let port: number;
  let options: GatewayOptions;
  let current: ReturnType<typeof fakeStore>;
  const file = (name: string) => readFileSync(join(dir, name));
  const ssl = (...args: string[]) =>
    execFileSync("openssl", args, { cwd: dir, stdio: "ignore" });
  const keyAndRequest = (name: string, cn: string) => {
    ssl(
      "ecparam",
      "-name",
      "prime256v1",
      "-genkey",
      "-noout",
      "-out",
      `${name}.key`,
    );
    ssl(
      "req",
      "-new",
      "-key",
      `${name}.key`,
      "-subj",
      `/CN=${cn}`,
      "-out",
      `${name}.csr`,
    );
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "spe-gateway-"));
    mkdirSync(join(dir, "ca"));
    // The workspace's certificate for localhost, from the SPE CA spe-tls.sh
    // makes with its first request; the key is the one Trustee would hold.
    keyAndRequest("server", "localhost");
    execFileSync(
      SPE_TLS,
      [join(dir, "ca"), join(dir, "server.csr"), join(dir, "ws"), "localhost"],
      {
        stdio: "ignore",
      },
    );
    // The coordinator's client certificate, from the same CA.
    keyAndRequest("coordinator", DEFAULT_COORDINATOR);
    execFileSync(
      SIGN_COORDINATOR,
      [join(dir, "ca"), join(dir, "coordinator.csr"), join(dir, "co")],
      {
        stdio: "ignore",
      },
    );
    // Someone else with a certificate for TLS clients from the same CA.
    writeFileSync(
      join(dir, "client.ext"),
      "basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=clientAuth\n",
    );
    keyAndRequest("intruder", "someone else");
    ssl(
      "x509",
      "-req",
      "-in",
      "intruder.csr",
      "-CA",
      "ca/ca.crt",
      "-CAkey",
      "ca/ca.key",
      "-CAcreateserial",
      "-days",
      "2",
      "-extfile",
      "client.ext",
      "-out",
      "intruder.crt",
    );
    ca = file("ca/ca.crt");
    server = createGateway(
      (options = {
        speId: "SPE-2",
        key: file("server.key"),
        cert: file("ws/public.crt"),
        clientCa: ca,
        coordinator: DEFAULT_COORDINATOR,
        minK: 5,
        get store() {
          return current.store;
        },
        now: () => new Date("2026-11-29T10:00:00.000Z"),
      }),
    );
    port = await new Promise<number>((done) =>
      server.listen(0, "127.0.0.1", () =>
        done((server.address() as { port: number }).port),
      ),
    );
  }, 30_000);

  afterAll(async () => {
    await new Promise((done) => server?.close(done));
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  /** One request, as the proxy sends it; an error when TLS refused it. */
  function post(
    body: unknown,
    client: { key?: Buffer; cert?: Buffer } = {
      key: file("coordinator.key"),
      cert: file("co/client.crt"),
    },
    path = "/federated/run",
  ): Promise<{ status?: number; body?: Row; error?: string }> {
    return new Promise((done) => {
      const req = request(
        {
          host: "127.0.0.1",
          port,
          path,
          method: "POST",
          servername: "localhost",
          ca,
          ...client,
          headers: { "content-type": "application/json" },
        },
        (res) => {
          let text = "";
          res.on("data", (c) => (text += c));
          res.on("end", () =>
            done({ status: res.statusCode, body: JSON.parse(text || "{}") }),
          );
          res.on("error", (e) => done({ error: e.message }));
        },
      );
      req.on("error", (e: NodeJS.ErrnoException) =>
        done({ error: e.code ?? e.message }),
      );
      req.end(JSON.stringify(body));
    });
  }

  const run = (cypher: string, extra: Row = {}) => ({
    federationQueryId: ID,
    cypher,
    params: {},
    minK: 5,
    permitId: "permit-hdab-1",
    scope: {},
    ...extra,
  });

  it("answers the coordinator: recorded first, run without opt-outs, masked, then the outcome", async () => {
    current = fakeStore({
      rows: [
        { gender: "female", n: 3 },
        { gender: "male", n: 12 },
      ],
    });
    const res = await post(run(COUNT_BY_GENDER));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      federationQueryId: ID,
      speId: "SPE-2",
      rows: [
        { gender: "female", n: "<5" },
        { gender: "male", n: 12 },
      ],
      filtered: 1,
      minKApplied: 5,
      suppressionReason: "small_cells",
    });
    expect(current.calls.map((c) => c.op)).toEqual([
      "record",
      "read",
      "finish",
    ]);
    const [rec, read, fin] = current.calls as unknown as [
      { e: QueryEvent },
      { cypher: string; id: string },
      { o: QueryOutcome },
    ];
    expect(rec.e).toMatchObject({
      federationQueryId: ID,
      permitId: "permit-hdab-1",
      cypherSha256: createHash("sha256").update(COUNT_BY_GENDER).digest("hex"),
      at: "2026-11-29T10:00:00.000Z",
      minK: 5,
      art71Exception: false,
    });
    // Art. 71: the person-level pattern excludes the opt-out label.
    expect(read.cypher).toContain("(p:(Patient)&!OptedOut&!OwnUseOnly)");
    expect(read.id).toBe(ID);
    expect(fin.o).toMatchObject({ outcome: "success", rows: 2, filtered: 1 });
  });

  it("brings back who opted out only under an Art. 71(4) exception, and records that it did", async () => {
    current = fakeStore({ rows: [{ gender: "female", n: 7 }] });
    const res = await post(
      run(COUNT_BY_GENDER, { scope: { art71Exception: true } }),
    );
    expect(res.status).toBe(200);
    const [rec, read] = current.calls as unknown as [
      { e: QueryEvent },
      { cypher: string },
    ];
    expect(read.cypher).not.toContain("OptedOut");
    expect(read.cypher).toContain("(p:(Patient)&!OwnUseOnly)");
    expect(rec.e.art71Exception).toBe(true);
  });

  it("masks with the larger k when the coordinator asks for one, never a smaller", async () => {
    current = fakeStore({ rows: [{ n: 8 }] });
    expect((await post(run(COUNT_BY_GENDER, { minK: 10 }))).body).toMatchObject(
      {
        rows: [{ n: "<10" }],
        minKApplied: 10,
      },
    );
    current = fakeStore({ rows: [{ n: 4 }] });
    expect((await post(run(COUNT_BY_GENDER, { minK: 2 }))).body).toMatchObject({
      rows: [{ n: "<5" }],
      minKApplied: 5,
    });
  });

  it("answers nothing when the record cannot be written, and runs nothing", async () => {
    current = fakeStore({ recordFails: true, rows: [{ n: 50 }] });
    const res = await post(run(COUNT_BY_GENDER));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      error: "the workspace could not record the query, so it does not answer",
    });
    expect(current.calls.map((c) => c.op)).toEqual(["record"]);
  });

  it("answers nothing when the outcome cannot be recorded", async () => {
    current = fakeStore({ finishFails: true, rows: [{ n: 50 }] });
    const res = await post(run(COUNT_BY_GENDER));
    expect(res.status).toBe(503);
    expect(res.body?.rows).toBeUndefined();
  });

  it("records a failed query as failed and does not quote the database", async () => {
    current = fakeStore({ readFails: true });
    const res = await post(run(COUNT_BY_GENDER));
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain("MATCH");
    const fin = current.calls.find((c) => c.op === "finish") as {
      o: QueryOutcome;
    };
    expect(fin.o).toMatchObject({ outcome: "failure", rows: 0 });
  });

  it("applies the coordinator's refusals again, before anything is recorded", async () => {
    const cases: Array<[string, string]> = [
      ["MATCH (p:Patient) SET p.x = 1 RETURN count(p)", "write"],
      ["LOAD CSV FROM 'file:///etc/passwd' AS l RETURN count(l)", "outside"],
      [
        "MATCH (p) CALL apoc.load.json('http://x') YIELD value RETURN count(*)",
        "outside",
      ],
      ["MATCH (p:Patient) RETURN p.gender AS g", "row_level"],
      // who a patient is, as a key beside a count (#475, #1236)
      [
        "MATCH (p:Patient) RETURN p.name AS name, count(*) AS n",
        "patient_identity",
      ],
      ["MATCH (n) RETURN n.name AS name, count(*) AS n", "patient_identity"],
      // a count the mask cannot see (#1236, answer-shape.ts)
      ["MATCH (p:Patient) RETURN toString(count(p)) AS n", "disguised_count"],
    ];
    for (const [cypher, refused] of cases) {
      current = fakeStore({ rows: [{ n: 99 }] });
      const res = await post(run(cypher));
      expect(res.status, cypher).toBe(403);
      expect(res.body?.refused, cypher).toBe(refused);
      expect(current.calls, cypher).toEqual([]);
    }
  });

  it("refuses a request without a client certificate in the handshake", async () => {
    current = fakeStore({ rows: [{ n: 99 }] });
    const res = await post(run(COUNT_BY_GENDER), {});
    expect(res.status).toBeUndefined();
    expect(res.error).toBeTruthy();
    expect(current.calls).toEqual([]);
  });

  it("refuses a client certificate from another CA, even one with the coordinator's name", async () => {
    const other = join(dir, "other");
    mkdirSync(other, { recursive: true });
    ssl(
      "ecparam",
      "-name",
      "prime256v1",
      "-genkey",
      "-noout",
      "-out",
      "other/ca.key",
    );
    ssl(
      "req",
      "-x509",
      "-new",
      "-key",
      "other/ca.key",
      "-days",
      "2",
      "-subj",
      "/CN=not the SPE CA",
      "-out",
      "other/ca.crt",
    );
    keyAndRequest("impostor", DEFAULT_COORDINATOR);
    execFileSync(SIGN_COORDINATOR, [other, join(dir, "impostor.csr"), other], {
      stdio: "ignore",
    });
    current = fakeStore({ rows: [{ n: 99 }] });
    const res = await post(run(COUNT_BY_GENDER), {
      key: file("impostor.key"),
      cert: file("other/client.crt"),
    });
    expect(res.status).toBeUndefined();
    expect(res.error).toBeTruthy();
    expect(current.calls).toEqual([]);
  });

  it("refuses a certificate from the SPE CA that is not the coordinator's", async () => {
    current = fakeStore({ rows: [{ n: 99 }] });
    const intruder = await post(run(COUNT_BY_GENDER), {
      key: file("intruder.key"),
      cert: file("intruder.crt"),
    });
    expect(intruder.status).toBe(403);
    expect(intruder.body).toEqual({
      error: "only the coordinator's certificate is accepted",
    });
    // A workspace's own certificate is for servers: no other workspace, and
    // no copy holding one, can ask as the coordinator.
    const workspace = await post(run(COUNT_BY_GENDER), {
      key: file("server.key"),
      cert: file("ws/public.crt"),
    });
    expect(workspace.status === undefined || workspace.status === 403).toBe(
      true,
    );
    expect(current.calls).toEqual([]);
  });

  it("serves one path and one method", async () => {
    current = fakeStore();
    expect((await post(run(COUNT_BY_GENDER), undefined, "/other")).status).toBe(
      404,
    );
    expect((await post({ cypher: "RETURN 1" })).status).toBe(400);
    expect(current.calls).toEqual([]);
  });

  it("will not start below the agreement's k of 5", () => {
    expect(() => createGateway({ ...options, minK: 3 })).toThrow(/at least 5/);
    expect(() => createGateway({ ...options, coordinator: "" })).toThrow(
      /coordinator/,
    );
  });

  it("takes its settings from the measured environment and the Bolt directory", () => {
    const tls = join(dir, "bolt-tls");
    mkdirSync(tls, { recursive: true });
    execFileSync("cp", [join(dir, "server.key"), join(tls, "private.key")]);
    execFileSync("cp", [join(dir, "ws/public.crt"), join(tls, "public.crt")]);
    const { store } = fakeStore();
    const { options: o, port: p } = gatewayFromEnv(
      { SPE_GATEWAY_CLIENT_CA: ca.toString("base64") },
      tls,
      "SPE-1",
      store,
    );
    expect(p).toBe(8443);
    expect(o.coordinator).toBe(DEFAULT_COORDINATOR);
    expect(o.minK).toBe(5);
    expect(o.clientCa.toString()).toBe(ca.toString());
    expect(() => gatewayFromEnv({}, tls, "SPE-1", store)).toThrow(
      /SPE_GATEWAY_CLIENT_CA/,
    );
    expect(() =>
      gatewayFromEnv(
        { SPE_GATEWAY_CLIENT_CA: "bm90IGEgY2VydA==" },
        tls,
        "SPE-1",
        store,
      ),
    ).toThrow(/PEM/);
  });
});

describe.skipIf(!hasOpenssl)("sign-coordinator-cert.sh", () => {
  it("signs only a request for the coordinator's name, for TLS clients only", () => {
    const dir = mkdtempSync(join(tmpdir(), "spe-coord-"));
    try {
      const ssl = (...args: string[]) =>
        execFileSync("openssl", args, { cwd: dir, stdio: "ignore" });
      // No CA yet: nothing is signed, and no CA is made.
      ssl(
        "ecparam",
        "-name",
        "prime256v1",
        "-genkey",
        "-noout",
        "-out",
        "c.key",
      );
      ssl(
        "req",
        "-new",
        "-key",
        "c.key",
        "-subj",
        `/CN=${DEFAULT_COORDINATOR}`,
        "-out",
        "c.csr",
      );
      expect(() =>
        execFileSync(
          SIGN_COORDINATOR,
          [join(dir, "ca"), join(dir, "c.csr"), join(dir, "out")],
          {
            stdio: "ignore",
          },
        ),
      ).toThrow();
      ssl(
        "ecparam",
        "-name",
        "prime256v1",
        "-genkey",
        "-noout",
        "-out",
        "w.key",
      );
      ssl(
        "req",
        "-new",
        "-key",
        "w.key",
        "-subj",
        "/CN=localhost",
        "-out",
        "w.csr",
      );
      execFileSync(
        SPE_TLS,
        [join(dir, "ca"), join(dir, "w.csr"), join(dir, "ws"), "localhost"],
        {
          stdio: "ignore",
        },
      );
      // Another name is refused.
      ssl(
        "req",
        "-new",
        "-key",
        "c.key",
        "-subj",
        "/CN=someone else",
        "-out",
        "x.csr",
      );
      expect(() =>
        execFileSync(
          SIGN_COORDINATOR,
          [join(dir, "ca"), join(dir, "x.csr"), join(dir, "out")],
          {
            stdio: "ignore",
          },
        ),
      ).toThrow();
      execFileSync(
        SIGN_COORDINATOR,
        [join(dir, "ca"), join(dir, "c.csr"), join(dir, "out")],
        {
          stdio: "ignore",
        },
      );
      const text = execFileSync(
        "openssl",
        ["x509", "-in", join(dir, "out/client.crt"), "-noout", "-text"],
        {
          encoding: "utf8",
        },
      );
      expect(text).toContain("TLS Web Client Authentication");
      expect(text).not.toContain("TLS Web Server Authentication");
      expect(text).not.toContain("Subject Alternative Name");
      expect(text).toContain(`CN=${DEFAULT_COORDINATOR}`);
      execFileSync(
        "openssl",
        [
          "verify",
          "-CAfile",
          join(dir, "ca/ca.crt"),
          join(dir, "out/client.crt"),
        ],
        {
          stdio: "ignore",
        },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("neo4jStore", () => {
  /** A driver that answers each run with `records` and keeps what it was sent. */
  function fakeDriver(records: Array<Record<string, unknown>>) {
    const sessions: Array<{ config: Row; runs: Array<[string, Row, Row?]> }> =
      [];
    const driver = {
      session(config: Row) {
        const s = { config, runs: [] as Array<[string, Row, Row?]> };
        sessions.push(s);
        const result = (cypher: string, params: Row, tx?: Row) => {
          s.runs.push([cypher, params, tx]);
          return Promise.resolve({
            records: records.map((r) => ({
              keys: Object.keys(r),
              get: (k: string) => r[k],
            })),
          });
        };
        return {
          run: result,
          executeWrite: (fn: (tx: { run: typeof result }) => unknown) =>
            fn({ run: result }),
          close: () => Promise.resolve(),
        };
      },
    };
    return { driver: driver as never, sessions };
  }

  const event: QueryEvent = {
    eventId: "ev-1",
    federationQueryId: ID,
    cypherSha256: "ab".repeat(32),
    permitId: null,
    at: "2026-11-29T10:00:00.000Z",
    minK: 5,
    art71Exception: false,
  };

  it("reads in a read session and gives counts as numbers, so the mask sees them", async () => {
    const { driver, sessions } = fakeDriver([
      { n: neo4j.int(3), xs: [neo4j.int(7)] },
    ]);
    const rows = await neo4jStore(driver, "SPE-1").read(
      "MATCH (n) RETURN count(n) AS n",
      {},
      ID,
    );
    expect(rows).toEqual([{ n: 3, xs: [7] }]);
    expect(sessions[0].config).toMatchObject({
      defaultAccessMode: neo4j.session.READ,
    });
    expect(sessions[0].runs[0][2]).toMatchObject({
      metadata: { federationQueryId: ID },
    });
  });

  it("records the event with MERGE and finishes it on the same id", async () => {
    const { driver, sessions } = fakeDriver([{ n: neo4j.int(1) }]);
    const store = neo4jStore(driver, "SPE-1");
    await store.record(event);
    await store.finish(event, {
      outcome: "success",
      rows: 2,
      filtered: 1,
      suppressionReason: "small_cells",
      at: "2026-11-29T10:00:01.000Z",
    });
    const [recordRun] = sessions[0].runs;
    expect(recordRun[0]).toContain("MERGE (ev:SpeEvent {eventId: $e.eventId})");
    expect(recordRun[0]).toContain("ev.kind = 'federated-query'");
    expect(recordRun[0]).not.toMatch(/\bCREATE\b(?! SET)/);
    expect(JSON.parse(String(recordRun[1].detail))).toMatchObject({
      federationQueryId: ID,
    });
    const [finishRun] = sessions[1].runs;
    expect(finishRun[1]).toMatchObject({ eventId: "ev-1", outcome: "success" });
    expect(JSON.parse(String(finishRun[1].detail))).toMatchObject({
      rows: 2,
      filtered: 1,
    });
  });

  it("fails when the event to finish is gone", async () => {
    const { driver } = fakeDriver([{ n: neo4j.int(0) }]);
    await expect(
      neo4jStore(driver, "SPE-1").finish(event, {
        outcome: "success",
        rows: 0,
        filtered: 0,
        suppressionReason: null,
        at: "x",
      }),
    ).rejects.toThrow(/gone/);
  });
});
