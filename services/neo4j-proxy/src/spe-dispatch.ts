/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { readFileSync } from "node:fs";
import { Agent, request } from "node:https";
import neo4j from "neo4j-driver";
import type { OptOutScope } from "@health-dataspace/query-rules";
import {
  NEO4J_SPE1_GATEWAY_URL,
  NEO4J_SPE2_GATEWAY_URL,
  NEO4J_SPE_CA_CERT,
  NEO4J_SPE_CA_FILE,
  SPE_DIRECT_BOLT,
  SPE_GATEWAY_TIMEOUT_MS,
} from "./config.js";
import { readSession, type SpeTarget } from "./db.js";
import { federationTxConfig } from "./federation-query.js";
import { secondaryUseSession } from "./opt-out.js";
import { coordinatorPems } from "./spe-client-cert.js";

// ---------------------------------------------------------------------------
// How the coordinator asks one SPE (ADR-100 decision 2, #1236)
// ---------------------------------------------------------------------------
//
// A workspace with a gateway URL is asked through POST /federated/run, with
// mutual TLS: the proxy presents the coordinator's client certificate and
// trusts only the SPE CA for the workspace's. The gateway applies the
// refusals again, records the query in the workspace under the
// federationQueryId and masks its counts below k before they leave the
// attested group, so the coordinator never receives an unmasked count. The
// coordinator still masks and combines what comes back, as a second line.
//
// A workspace without a gateway URL is asked over Bolt only while
// SPE_DIRECT_BOLT is on (the compose stack); the hub graph standing in for
// SPE-1 is not a workspace and is always read directly. Either way the
// query runs without the persons who opted out (Art. 71, ADR-062).

type Row = Record<string, any>;

export interface WorkspaceQuery {
  federationQueryId: string;
  cypher: string;
  params: Record<string, unknown>;
  minK: number;
  /** The data permit(s) the query runs under, recorded by the workspace. */
  permitId: string | null;
  scope?: OptOutScope;
}

export interface SpeAnswer {
  rows: Row[];
  via: "gateway" | "bolt";
}

export interface DispatchConfig {
  gatewayUrls: Record<string, string | undefined>;
  directBolt: boolean;
  /** The SPE CA and the coordinator's key and certificate, PEM. */
  tls: () => { ca: string; key: string; cert: string };
  timeoutMs: number;
}

/** A gateway that answered with something other than a masked answer. */
export class GatewayError extends Error {
  constructor(
    readonly status: number | null,
    message: string,
  ) {
    super(message);
    this.name = "GatewayError";
  }
}

const pem = (text?: string, file?: string): string | undefined =>
  text ?? (file ? readFileSync(file, "utf8") : undefined);

let tlsCache: { ca: string; key: string; cert: string } | undefined;

/** The configuration from the environment (config.ts). */
export const DEFAULT_DISPATCH: DispatchConfig = {
  gatewayUrls: {
    "SPE-1": NEO4J_SPE1_GATEWAY_URL,
    "SPE-2": NEO4J_SPE2_GATEWAY_URL,
  },
  directBolt: SPE_DIRECT_BOLT,
  tls: () => {
    if (tlsCache) return tlsCache;
    const ca = pem(NEO4J_SPE_CA_CERT, NEO4J_SPE_CA_FILE);
    const client = coordinatorPems();
    if (!ca || !client)
      throw new GatewayError(
        null,
        "a gateway needs NEO4J_SPE_CA_CERT and the coordinator's client key and certificate (NEO4J_SPE_CLIENT_KEY_FILE, NEO4J_SPE_CLIENT_CERT_FILE)",
      );
    tlsCache = { ca, key: client.key, cert: client.cert };
    return tlsCache;
  },
  timeoutMs: SPE_GATEWAY_TIMEOUT_MS,
};

/** How a query reaches this SPE, or null when it may not be asked at all. */
export function routeOf(
  spe: SpeTarget,
  c: DispatchConfig = DEFAULT_DISPATCH,
): "gateway" | "bolt" | null {
  if (spe.workspace && c.gatewayUrls[spe.label]) return "gateway";
  if (!spe.workspace || c.directBolt) return "bolt";
  return null;
}

const agents = new WeakMap<DispatchConfig, Agent>();

function agentFor(c: DispatchConfig): Agent {
  let a = agents.get(c);
  if (!a) {
    const { ca, key, cert } = c.tls();
    a = new Agent({ ca, key, cert, keepAlive: true, minVersion: "TLSv1.3" });
    agents.set(c, a);
  }
  return a;
}

const MAX_ANSWER = 8 * 1024 * 1024;

/** POST /federated/run on one gateway; the parsed answer of a 200. */
export function postFederatedRun(
  url: string,
  body: Record<string, unknown>,
  c: DispatchConfig = DEFAULT_DISPATCH,
): Promise<Row> {
  const target = new URL("/federated/run", url);
  if (target.protocol !== "https:")
    return Promise.reject(new GatewayError(null, "a gateway URL is https"));
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request(
      target,
      {
        method: "POST",
        agent: agentFor(c),
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload),
        },
        timeout: c.timeoutMs,
      },
      (res) => {
        const parts: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_ANSWER) {
            req.destroy(
              new GatewayError(res.statusCode ?? null, "answer too large"),
            );
          } else parts.push(chunk);
        });
        res.on("end", () => {
          let parsed: Row = {};
          try {
            parsed = JSON.parse(Buffer.concat(parts).toString("utf8"));
          } catch {
            parsed = {};
          }
          if (res.statusCode !== 200)
            reject(
              new GatewayError(
                res.statusCode ?? null,
                `gateway answered ${res.statusCode}: ${String(
                  parsed.error ?? "",
                )}`,
              ),
            );
          else resolve(parsed);
        });
        res.on("error", reject);
      },
    );
    req.on("timeout", () =>
      req.destroy(new GatewayError(null, `no answer within ${c.timeoutMs} ms`)),
    );
    req.on("error", reject);
    req.end(payload);
  });
}

const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * A query as a gateway can run it. The gateway takes JSON, and JSON has no
 * integer: a driver Integer (`neo4j.int(10)`) serialised as the map
 * `{low, high}`, and the workspace refused `LIMIT $limit` with a map, so
 * every template with a limit answered 502 over a gateway while it worked
 * over Bolt (2026-12-10, "What are the top 10 conditions?"). A plain number
 * would not do either: the driver in the workspace sends a JSON number as a
 * float, and LIMIT refuses 10.0.
 *
 * So an Integer travels as a number, and the Cypher reads it back as one:
 * `$limit` becomes `toInteger($limit)`. Only parameters that were Integers
 * are wrapped; a plain number was a float over Bolt and stays one.
 */
export function forGateway(
  cypher: string,
  params: Record<string, unknown>,
): { cypher: string; params: Record<string, unknown> } {
  const out: Record<string, unknown> = {};
  let text = cypher;
  for (const [name, value] of Object.entries(params)) {
    if (!neo4j.isInt(value)) {
      out[name] = value;
      continue;
    }
    if (!neo4j.integer.inSafeRange(value))
      throw new GatewayError(
        null,
        `parameter ${name} is an integer a gateway cannot be sent`,
      );
    out[name] = neo4j.integer.toNumber(value);
    if (PARAM_NAME.test(name))
      text = text
        .split(new RegExp(`\\$${name}(?![A-Za-z0-9_])`))
        .join(`toInteger($${name})`);
  }
  return { cypher: text, params: out };
}

/**
 * Asks one SPE. Rows carry `_source`. Throws when the SPE did not answer, or
 * when it is a workspace that may not be asked over Bolt and has no gateway.
 */
export async function askSpe(
  spe: SpeTarget,
  q: WorkspaceQuery,
  c: DispatchConfig = DEFAULT_DISPATCH,
): Promise<SpeAnswer> {
  const route = routeOf(spe, c);
  if (route === "gateway") {
    const wire = forGateway(q.cypher, q.params);
    const answer = await postFederatedRun(
      c.gatewayUrls[spe.label] as string,
      {
        federationQueryId: q.federationQueryId,
        cypher: wire.cypher,
        params: wire.params,
        minK: q.minK,
        permitId: q.permitId,
        scope: { art71Exception: q.scope?.art71Exception === true },
      },
      c,
    );
    if (
      answer.federationQueryId !== q.federationQueryId ||
      !Array.isArray(answer.rows)
    )
      throw new GatewayError(200, "the gateway's answer is not for this query");
    return {
      via: "gateway",
      rows: (answer.rows as Row[]).map((r) => ({ _source: spe.label, ...r })),
    };
  }
  if (route === null)
    throw new GatewayError(
      null,
      `${spe.label} has no gateway configured and SPE_DIRECT_BOLT is off`,
    );
  // Art. 71 (ADR-062): the workspace answers without the persons who opted
  // out; read-only, so the database refuses a write a pattern missed.
  const session = secondaryUseSession(readSession(spe.driver), q.scope);
  try {
    const result = await session.run(
      // nosemgrep: cypher-built-from-request-input -- caller-supplied Cypher by design, in a read-only session; refusedCypher and checkReIdentification before it
      q.cypher,
      q.params,
      federationTxConfig(q.federationQueryId),
    );
    return {
      via: "bolt",
      rows: result.records.map((r) => {
        const obj: Row = { _source: spe.label };
        r.keys.forEach((key) => {
          const val = r.get(key);
          obj[String(key)] = neo4j.isInt(val) ? val.toNumber() : val;
        });
        return obj;
      }),
    };
  } finally {
    await session.close();
  }
}

/** The permit ids of an ODRL scope, as one value for the workspace's record. */
export function permitIdOf(
  scope: { permits?: Array<{ permitId?: string }> } | undefined,
): string | null {
  const ids = (scope?.permits ?? [])
    .map((p) => p?.permitId)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
  return ids.length ? ids.join(",") : null;
}
