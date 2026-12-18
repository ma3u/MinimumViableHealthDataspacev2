/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import { join } from "node:path";
import type { TLSSocket } from "node:tls";
import neo4j, { type Driver } from "neo4j-driver";
import {
  federatedAnswer,
  forSecondaryUse,
  isRowLevelAboutPersons,
  patientIdentityRead,
  refusedAnswer,
  refusedCypher,
  type OptOutScope,
} from "@health-dataspace/query-rules";

// ---------------------------------------------------------------------------
// The workspace's gateway: the one way a federated query reaches its data
// (ADR-100 decision 2, #1236)
// ---------------------------------------------------------------------------
//
// One endpoint, POST /federated/run, over TLS with the key Trustee released
// to this attested workspace (ADR-105; a refused workspace has a throwaway
// key, so no coordinator completes a handshake with it). For each request:
//
//   1. the client certificate is signed by the SPE CA and names the
//      coordinator (both measured: they are environment values, so they are
//      in the ccePolicy and its hash);
//   2. the coordinator's refusals are applied again: read-only Cypher,
//      nothing outside the graph, no list of records about persons, and k
//      never below this workspace's minimum;
//   3. an SpeEvent {kind: 'federated-query'} is written, and nothing is
//      answered when that write fails;
//   4. the query runs in a read session with the Art. 71 opt-out filter;
//   5. every count below k becomes "<k";
//   6. the event gets the outcome and the row count, and only then does the
//      masked answer go out.
//
// The rules are the proxy's own, from packages/query-rules. This file is in
// the trusted computing base and in the policy hash (ADR-073): keep it small.
// It logs ids, outcomes and counts, never the query's parameters or rows.

export const GATEWAY_PATH = "/federated/run";
/** The coordinator's certificate must be for TLS client authentication. */
export const CLIENT_AUTH = "1.3.6.1.5.5.7.3.2";
/** The federation agreement's floor: no workspace masks below 5. */
export const MIN_K_FLOOR = 5;
export const DEFAULT_PORT = 8443;
export const DEFAULT_COORDINATOR = "mvhd federation coordinator";
const MAX_BODY = 64 * 1024;
const MAX_CYPHER = 20_000;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Row = Record<string, unknown>;

export interface FederatedRun {
  federationQueryId: string;
  cypher: string;
  params: Record<string, unknown>;
  permitId: string | null;
  scope: OptOutScope;
}

/** What the gateway writes before it runs anything. */
export interface QueryEvent {
  eventId: string;
  federationQueryId: string;
  cypherSha256: string;
  permitId: string | null;
  at: string;
  minK: number;
  art71Exception: boolean;
}

export interface QueryOutcome {
  outcome: "success" | "failure";
  rows: number;
  filtered: number;
  suppressionReason: string | null;
  at: string;
}

/** The workspace's Neo4j, as the gateway uses it. */
export interface GatewayStore {
  record(e: QueryEvent): Promise<void>;
  finish(e: QueryEvent, o: QueryOutcome): Promise<void>;
  read(
    cypher: string,
    params: Record<string, unknown>,
    federationQueryId: string,
  ): Promise<Row[]>;
}

export interface GatewayOptions {
  speId: string;
  /** The Bolt key and certificate Trustee's release put in bolt-tls. */
  key: Buffer;
  cert: Buffer;
  /** The SPE CA, the only issuer of a coordinator certificate. */
  clientCa: Buffer;
  /** The subject CN of the coordinator's certificate. */
  coordinator: string;
  minK: number;
  store: GatewayStore;
  now?: () => Date;
  log?: (msg: string) => void;
}

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

const refuse = (status: number, error: string, extra = {}): Answer => ({
  status,
  body: { error, ...extra },
});

/** The request's fields, or why it is not one. */
export function parseRun(body: unknown): FederatedRun | Answer {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b !== "object" || Array.isArray(b))
    return refuse(400, "the body is not a JSON object");
  if (
    typeof b.federationQueryId !== "string" ||
    !UUID_V4.test(b.federationQueryId)
  )
    return refuse(400, "federationQueryId must be a UUID v4");
  if (
    typeof b.cypher !== "string" ||
    !b.cypher.trim() ||
    b.cypher.length > MAX_CYPHER
  )
    return refuse(400, "cypher must be a non-empty string");
  const params = b.params ?? {};
  if (typeof params !== "object" || params === null || Array.isArray(params))
    return refuse(400, "params must be an object");
  if (b.permitId != null && typeof b.permitId !== "string")
    return refuse(400, "permitId must be a string");
  const scope = (b.scope ?? {}) as Record<string, unknown>;
  return {
    federationQueryId: b.federationQueryId,
    cypher: b.cypher,
    params: params as Record<string, unknown>,
    permitId: (b.permitId as string | undefined) ?? null,
    scope: { art71Exception: scope.art71Exception === true },
  };
}

/** k for one request: the caller may ask for more, never for less. */
export function kFor(requested: unknown, minimum: number): number {
  return typeof requested === "number" && Number.isInteger(requested)
    ? Math.max(requested, minimum)
    : minimum;
}

/** True when the TLS peer is the coordinator: CA-verified, its name, clientAuth. */
export function isCoordinator(socket: TLSSocket, coordinator: string): boolean {
  if (!socket.authorized) return false;
  const peer = socket.getPeerCertificate();
  if (!peer || !peer.subject) return false;
  return (
    peer.subject.CN === coordinator &&
    Array.isArray(peer.ext_key_usage) &&
    peer.ext_key_usage.includes(CLIENT_AUTH)
  );
}

/** Steps 2 to 6 for a request whose caller is the coordinator. */
export async function runFederated(
  run: FederatedRun,
  requestedMinK: unknown,
  opts: GatewayOptions,
): Promise<Answer> {
  const now = opts.now ?? (() => new Date());
  const log = opts.log ?? (() => undefined);
  const id = run.federationQueryId;

  const refused = refusedCypher(run.cypher);
  if (refused === "write")
    return refuse(403, "write operations are not permitted", { refused });
  if (refused === "outside")
    return refuse(403, "reads outside the graph are not permitted", {
      refused,
    });
  const disguised = refusedAnswer(run.cypher);
  if (disguised) return refuse(403, disguised, { refused: "disguised_count" });
  // who a patient is never leaves the workspace, as a key beside a count
  // either; every node here may be a patient (#475, #1236)
  const identity = patientIdentityRead(run.cypher, {
    unlabelledAsPerson: true,
  });
  if (identity) return refuse(403, identity, { refused: "patient_identity" });
  if (isRowLevelAboutPersons(run.cypher))
    return refuse(
      403,
      "a list of records about persons never leaves a workspace",
      {
        refused: "row_level",
      },
    );
  const k = kFor(requestedMinK, opts.minK);

  const event: QueryEvent = {
    eventId: randomUUID(),
    federationQueryId: id,
    cypherSha256: createHash("sha256").update(run.cypher, "utf8").digest("hex"),
    permitId: run.permitId,
    at: now().toISOString(),
    minK: k,
    art71Exception: run.scope.art71Exception === true,
  };
  try {
    await opts.store.record(event);
  } catch {
    log(`federated query ${id}: not recorded, not answered`);
    return refuse(
      503,
      "the workspace could not record the query, so it does not answer",
    );
  }

  let rows: Row[];
  try {
    rows = await opts.store.read(
      forSecondaryUse(run.cypher, run.scope),
      run.params,
      id,
    );
  } catch {
    // The driver's message can quote the query; the caller gets none of it.
    await opts.store
      .finish(event, {
        outcome: "failure",
        rows: 0,
        filtered: 0,
        suppressionReason: null,
        at: now().toISOString(),
      })
      .catch(() => undefined);
    log(`federated query ${id}: failed`);
    return refuse(502, "the query failed in the workspace");
  }

  const masked = federatedAnswer(
    run.cypher,
    [{ source: opts.speId, records: rows }],
    k,
  );
  try {
    await opts.store.finish(event, {
      outcome: "success",
      rows: masked.rows.length,
      filtered: masked.filtered,
      suppressionReason: masked.suppressionReason,
      at: now().toISOString(),
    });
  } catch {
    log(`federated query ${id}: outcome not recorded, not answered`);
    return refuse(
      503,
      "the workspace could not record the outcome, so it does not answer",
    );
  }
  log(
    `federated query ${id}: ${masked.rows.length} row(s), ${masked.filtered} masked, k=${k}`,
  );
  return {
    status: 200,
    body: {
      federationQueryId: id,
      speId: opts.speId,
      rows: masked.rows,
      filtered: masked.filtered,
      minKApplied: k,
      aggregateSuppressed: masked.aggregateSuppressed,
      suppressionReason: masked.suppressionReason,
    },
  };
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        resolve(null);
        req.destroy();
      } else parts.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", reject);
  });
}

async function handle(
  req: IncomingMessage,
  opts: GatewayOptions,
): Promise<Answer> {
  // Step 1. The handshake already refused a certificate the SPE CA did not sign.
  if (!isCoordinator(req.socket as TLSSocket, opts.coordinator))
    return refuse(403, "only the coordinator's certificate is accepted");
  if (req.url !== GATEWAY_PATH) return refuse(404, "Not found");
  if (req.method !== "POST") return refuse(405, "only POST");
  const text = await readBody(req);
  if (text === null) return refuse(413, "the request is too large");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return refuse(400, "the body is not JSON");
  }
  const run = parseRun(body);
  if ("status" in run) return run;
  return runFederated(run, (body as Record<string, unknown>).minK, opts);
}

/** The HTTPS server; mutual TLS with the SPE CA, TLS 1.3 only. */
export function createGateway(opts: GatewayOptions): Server {
  if (!Number.isInteger(opts.minK) || opts.minK < MIN_K_FLOOR)
    throw new Error(
      `the workspace minimum k must be an integer of at least ${MIN_K_FLOOR}`,
    );
  if (!opts.coordinator) throw new Error("no coordinator identity configured");
  const server = createServer(
    {
      key: opts.key,
      cert: opts.cert,
      ca: [opts.clientCa],
      requestCert: true,
      rejectUnauthorized: true,
      minVersion: "TLSv1.3",
    },
    (req: IncomingMessage, res: ServerResponse) => {
      handle(req, opts)
        .catch(() => refuse(500, "the gateway failed"))
        .then((a) => {
          res.writeHead(a.status, { "content-type": "application/json" });
          res.end(JSON.stringify(a.body));
        });
    },
  );
  server.requestTimeout = 120_000;
  return server;
}

/**
 * The options from the environment the template sets (and confcom
 * measures) and the Bolt directory spe-unlock wrote: SPE_GATEWAY_CLIENT_CA
 * (the SPE CA, PEM or base64 of it), SPE_GATEWAY_COORDINATOR,
 * SPE_GATEWAY_MIN_K, SPE_GATEWAY_PORT. Without the CA there is no gateway.
 */
export function gatewayFromEnv(
  env: NodeJS.ProcessEnv,
  boltTlsDir: string,
  speId: string,
  store: GatewayStore,
  log?: (msg: string) => void,
): { options: GatewayOptions; port: number } {
  const ca = (env.SPE_GATEWAY_CLIENT_CA ?? "").trim();
  if (!ca) throw new Error("SPE_GATEWAY_CLIENT_CA is not set: no gateway");
  const clientCa = ca.startsWith("-----BEGIN")
    ? Buffer.from(ca, "utf8")
    : Buffer.from(ca, "base64");
  if (!clientCa.toString("latin1").includes("-----BEGIN CERTIFICATE"))
    throw new Error("SPE_GATEWAY_CLIENT_CA is not a PEM certificate");
  const port = Number(env.SPE_GATEWAY_PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("SPE_GATEWAY_PORT is not a port");
  return {
    port,
    options: {
      speId,
      key: readFileSync(join(boltTlsDir, "private.key")),
      cert: readFileSync(join(boltTlsDir, "public.crt")),
      clientCa,
      coordinator: env.SPE_GATEWAY_COORDINATOR || DEFAULT_COORDINATOR,
      minK: Number(env.SPE_GATEWAY_MIN_K ?? MIN_K_FLOOR),
      store,
      log,
    },
  };
}

// ---- the workspace's Neo4j ---------------------------------------------------

/**
 * A Neo4j integer as a number. The mask counts only numbers, so a count left
 * as a driver Integer object would pass it unmasked.
 */
function plain(v: unknown): unknown {
  if (neo4j.isInt(v)) {
    const i = v as ReturnType<typeof neo4j.int>;
    return i.inSafeRange() ? i.toNumber() : i.toString();
  }
  return Array.isArray(v) ? v.map(plain) : v;
}

/**
 * The store on the workspace's own Neo4j. The event copies what the
 * workspace recorded about its attestation, so the proxy's sync puts it on
 * the `spe` chain with the same fields as every other SpeEvent; the query
 * runs in a read session (Neo4j refuses any write in it).
 */
export function neo4jStore(driver: Driver, speId: string): GatewayStore {
  const write = async (cypher: string, params: Record<string, unknown>) => {
    const session = driver.session({ database: "neo4j" });
    try {
      return await session.executeWrite((tx) => tx.run(cypher, params));
    } finally {
      await session.close();
    }
  };
  const detail = (e: QueryEvent, o?: QueryOutcome) =>
    JSON.stringify({
      federationQueryId: e.federationQueryId,
      cypherSha256: e.cypherSha256,
      minK: e.minK,
      art71Exception: e.art71Exception,
      ...(o
        ? {
            rows: o.rows,
            filtered: o.filtered,
            suppressionReason: o.suppressionReason,
            finishedAt: o.at,
            ...(o.outcome === "failure"
              ? { reason: "the query failed in the workspace" }
              : {}),
          }
        : {}),
    });
  return {
    async record(e) {
      await write(
        `OPTIONAL MATCH (s:SpeAttestation {speId: $speId})
         MERGE (ev:SpeEvent {eventId: $e.eventId})
           ON CREATE SET ev.type = 'spe.federated_query', ev.kind = 'federated-query',
             ev.federationQueryId = $e.federationQueryId, ev.cypherSha256 = $e.cypherSha256,
             ev.permitId = $e.permitId, ev.at = $e.at, ev.outcome = 'started',
             ev.speId = $speId, ev.policyHash = s.policyHash,
             ev.teeType = coalesce(s.teeType, 'none'),
             ev.attestationScope = coalesce(s.attestationScope, 'none'),
             ev.simulated = coalesce(s.simulated, true), ev.loadId = s.loadId,
             ev.detail = $detail`,
        { speId, e, detail: detail(e) },
      );
    },
    async finish(e, o) {
      const res = await write(
        `MATCH (ev:SpeEvent {eventId: $eventId})
         SET ev.outcome = $outcome, ev.rows = $rows, ev.finishedAt = $at,
             ev.detail = $detail
         RETURN count(ev) AS n`,
        {
          eventId: e.eventId,
          outcome: o.outcome,
          rows: neo4j.int(o.rows),
          at: o.at,
          detail: detail(e, o),
        },
      );
      if (neo4j.integer.toNumber(res.records[0]?.get("n") ?? 0) !== 1)
        throw new Error("the event is gone");
    },
    async read(cypher, params, federationQueryId) {
      const session = driver.session({
        database: "neo4j",
        defaultAccessMode: neo4j.session.READ,
      });
      try {
        // nosemgrep: cypher-built-from-request-input -- the coordinator's Cypher by design, checked by refusedCypher and run in a read session
        const res = await session.run(cypher, params, {
          metadata: { federationQueryId, app: "mvhd-spe-gateway" },
          timeout: 60_000,
        });
        return res.records.map((r) => {
          const row: Row = {};
          for (const key of r.keys) row[String(key)] = plain(r.get(key));
          return row;
        });
      } finally {
        await session.close();
      }
    },
  };
}
