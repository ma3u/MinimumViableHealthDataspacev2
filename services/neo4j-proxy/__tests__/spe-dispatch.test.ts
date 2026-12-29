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
 * ADR-100 decision 2 (#1236), the coordinator's side: a workspace with a
 * gateway is asked through POST /federated/run with mutual TLS, presenting
 * the coordinator's certificate and trusting only the SPE CA for the
 * workspace's; it is never asked over Bolt then. The direct Bolt path is
 * for a workspace without a gateway while SPE_DIRECT_BOLT is on (compose),
 * and for the hub graph standing in for SPE-1.
 */
import { readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { TLSSocket } from "node:tls";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import neo4j from "neo4j-driver";
import type { SpeTarget } from "../src/db.js";
import {
  askSpe,
  forGateway,
  GatewayError,
  permitIdOf,
  routeOf,
  type DispatchConfig,
} from "../src/spe-dispatch.js";
import {
  COORDINATOR,
  hasOpenssl,
  makeSpeCerts,
  type SpeCerts,
} from "./spe-certs.js";

const ID = "6f1c2d3e-4a5b-4c6d-8e7f-901a2b3c4d5e";

function target(label: string, workspace: boolean, run = vi.fn()): SpeTarget {
  const session = { run, close: vi.fn().mockResolvedValue(undefined) };
  return {
    label,
    workspace,
    driver: { session: vi.fn(() => session) } as never,
  };
}

const config = (over: Partial<DispatchConfig> = {}): DispatchConfig => ({
  gatewayUrls: {},
  directBolt: false,
  tls: () => {
    throw new GatewayError(null, "no TLS in this test");
  },
  timeoutMs: 5000,
  ...over,
});

describe("routeOf", () => {
  it("takes the gateway for a workspace that has one, and Bolt only where it may", () => {
    const withGateway = config({ gatewayUrls: { "SPE-2": "https://x" } });
    expect(routeOf(target("SPE-2", true), withGateway)).toBe("gateway");
    expect(routeOf(target("SPE-1", true), withGateway)).toBeNull();
    expect(routeOf(target("SPE-1", true), config({ directBolt: true }))).toBe(
      "bolt",
    );
    // The hub graph as SPE-1 is no workspace; it has no gateway.
    expect(routeOf(target("SPE-1", false), withGateway)).toBe("bolt");
  });
});

describe("permitIdOf", () => {
  it("names the scope's permits, or none", () => {
    expect(permitIdOf(undefined)).toBeNull();
    expect(permitIdOf({ permits: [] })).toBeNull();
    expect(
      permitIdOf({ permits: [{ permitId: "p-1" }, { permitId: "p-2" }] }),
    ).toBe("p-1,p-2");
  });
});

describe("forGateway: an integer parameter over JSON (2026-12-10)", () => {
  const top = `MATCH (c:Condition) RETURN c.display AS condition, count(*) AS count
               ORDER BY count DESC LIMIT $limit`;

  it("sends a driver Integer as a number and reads it back with toInteger", () => {
    const wire = forGateway(top, { limit: neo4j.int(10) });
    // JSON would have written {"low":10,"high":0}, which LIMIT refuses.
    expect(JSON.parse(JSON.stringify(wire.params))).toEqual({ limit: 10 });
    expect(wire.cypher).toContain("LIMIT toInteger($limit)");
    expect(wire.cypher).not.toMatch(/LIMIT \$limit/);
  });

  it("wraps every use of the parameter, and no other parameter", () => {
    const wire = forGateway(
      "MATCH (p:Patient) WHERE p.age > $min AND p.rank <= $limit AND p.n = $limits RETURN count(p) AS n LIMIT $limit",
      { limit: neo4j.int(5), limits: 2, min: 18, condition: "asthma" },
    );
    expect(wire.cypher).toBe(
      "MATCH (p:Patient) WHERE p.age > $min AND p.rank <= toInteger($limit) AND p.n = $limits RETURN count(p) AS n LIMIT toInteger($limit)",
    );
    expect(wire.params).toEqual({
      limit: 5,
      limits: 2,
      min: 18,
      condition: "asthma",
    });
  });

  it("leaves a query without Integers as it is", () => {
    const params = { since: 2020, condition: "asthma" };
    expect(forGateway("RETURN $since, $condition", params)).toEqual({
      cypher: "RETURN $since, $condition",
      params,
    });
  });

  it("refuses an integer a JSON number cannot hold", () => {
    expect(() =>
      forGateway("RETURN $big", { big: neo4j.int("9007199254740993") }),
    ).toThrow(/cannot be sent/);
  });
});

describe("askSpe without a gateway", () => {
  it("asks a workspace over Bolt only with SPE_DIRECT_BOLT, without the persons who opted out", async () => {
    const run = vi.fn().mockResolvedValue({
      records: [{ keys: ["n"], get: () => 7 }],
    });
    const spe = target("SPE-2", true, run);
    const q = {
      federationQueryId: ID,
      cypher: "MATCH (p:Patient) RETURN count(p) AS n",
      params: {},
      minK: 5,
      permitId: null,
    };
    await expect(askSpe(spe, q, config())).rejects.toThrow(
      /no gateway configured and SPE_DIRECT_BOLT is off/,
    );
    expect(run).not.toHaveBeenCalled();
    const answer = await askSpe(spe, q, config({ directBolt: true }));
    expect(answer).toEqual({ via: "bolt", rows: [{ _source: "SPE-2", n: 7 }] });
    expect(run.mock.calls[0][0]).toContain(
      "(p:(Patient)&!OptedOut&!OwnUseOnly)",
    );
    expect(run.mock.calls[0][2]).toMatchObject({
      metadata: { federationQueryId: ID },
    });
  });

  it("refuses a gateway URL that is not https, before any connection", async () => {
    await expect(
      askSpe(
        target("SPE-2", true),
        {
          federationQueryId: ID,
          cypher: "RETURN 1",
          params: {},
          minK: 5,
          permitId: null,
        },
        config({
          gatewayUrls: { "SPE-2": "http://localhost:1" },
          tls: () => ({ ca: "", key: "", cert: "" }),
        }),
      ),
    ).rejects.toThrow(/https/);
  });
});

describe.skipIf(!hasOpenssl)("askSpe through a gateway, mutual TLS", () => {
  let certs: SpeCerts;
  let gateway: Server;
  let stranger: Server;
  let url: string;
  let strangerUrl: string;
  const seen: Array<{ cn: unknown; body: Record<string, unknown> }> = [];
  let reply: (body: Record<string, unknown>) => [number, unknown] = (b) => [
    200,
    { federationQueryId: b.federationQueryId, rows: [{ n: "<5" }, { n: 12 }] },
  ];

  const listen = (s: Server) =>
    new Promise<string>((done) =>
      s.listen(0, "localhost", () =>
        done(`https://localhost:${(s.address() as { port: number }).port}`),
      ),
    );

  beforeAll(async () => {
    certs = makeSpeCerts();
    // A stand-in for the workspace's gateway: the SPE CA's certificate for
    // localhost, and it asks for a client certificate from the SPE CA.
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
    // A server whose certificate no SPE CA signed: a copy of the template,
    // or anyone else at the address.
    stranger = createServer(
      { key: certs.strangerKey, cert: certs.strangerCert },
      (_req, res) => res.end("{}"),
    );
    url = await listen(gateway);
    strangerUrl = await listen(stranger);
  }, 30_000);

  afterAll(async () => {
    await new Promise((d) => gateway?.close(d));
    await new Promise((d) => stranger?.close(d));
    if (certs) rmSync(certs.dir, { recursive: true, force: true });
  });

  const tls = () => ({
    ca: certs.ca,
    key: readFileSync(certs.coordinatorKeyFile, "utf8"),
    cert: readFileSync(certs.coordinatorCertFile, "utf8"),
  });
  const query = {
    federationQueryId: ID,
    cypher: "MATCH (p:Patient) RETURN p.gender AS g, count(p) AS n",
    params: { since: 2020 },
    minK: 7,
    permitId: "permit-hdab-7",
    scope: { art71Exception: true },
  };

  it("posts the run with the coordinator's certificate and returns the masked rows", async () => {
    const run = vi.fn();
    const answer = await askSpe(
      target("SPE-2", true, run),
      query,
      config({ gatewayUrls: { "SPE-2": url }, tls }),
    );
    expect(answer).toEqual({
      via: "gateway",
      rows: [
        { _source: "SPE-2", n: "<5" },
        { _source: "SPE-2", n: 12 },
      ],
    });
    const last = seen[seen.length - 1];
    expect(last.cn).toBe(COORDINATOR);
    expect(last.body).toEqual({
      federationQueryId: ID,
      cypher: query.cypher,
      params: { since: 2020 },
      minK: 7,
      permitId: "permit-hdab-7",
      scope: { art71Exception: true },
    });
    // Never over Bolt as well.
    expect(run).not.toHaveBeenCalled();
  });

  it("fails on a gateway's refusal, with its status", async () => {
    reply = () => [503, { error: "the workspace could not record the query" }];
    const err = await askSpe(
      target("SPE-2", true),
      query,
      config({ gatewayUrls: { "SPE-2": url }, tls }),
    ).catch((e) => e);
    expect(err).toBeInstanceOf(GatewayError);
    expect(err.status).toBe(503);
    reply = (b) => [200, { federationQueryId: b.federationQueryId, rows: [] }];
  });

  it("refuses an answer for another query", async () => {
    reply = () => [200, { federationQueryId: "another", rows: [{ n: 99 }] }];
    await expect(
      askSpe(
        target("SPE-2", true),
        query,
        config({ gatewayUrls: { "SPE-2": url }, tls }),
      ),
    ).rejects.toThrow(/not for this query/);
    reply = (b) => [200, { federationQueryId: b.federationQueryId, rows: [] }];
  });

  it("does not talk to a server the SPE CA did not sign for", async () => {
    await expect(
      askSpe(
        target("SPE-2", true),
        query,
        config({ gatewayUrls: { "SPE-2": strangerUrl }, tls }),
      ),
    ).rejects.toThrow();
  });

  it("sends nothing without the coordinator's key and certificate", async () => {
    const before = seen.length;
    await expect(
      askSpe(
        target("SPE-2", true),
        query,
        config({ gatewayUrls: { "SPE-2": url } }),
      ),
    ).rejects.toThrow(/no TLS/);
    // And a request without a client certificate never reaches the handler.
    const noClient = config({
      gatewayUrls: { "SPE-2": url },
      tls: () => ({
        ca: certs.ca,
        key: certs.strangerKey,
        cert: certs.strangerCert,
      }),
    });
    await expect(
      askSpe(target("SPE-2", true), query, noClient),
    ).rejects.toThrow();
    expect(seen.length).toBe(before);
  });
});
