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
import { isIP } from "node:net";
import { connect as tlsConnect } from "node:tls";
import type { Driver } from "neo4j-driver";
import type { ChainedEvent } from "./audit-chain.js";
import {
  NEO4J_SPE1_URI,
  NEO4J_SPE2_URI,
  NEO4J_SPE_CA_CERT,
  NEO4J_SPE_CA_FILE,
  SPE_CONNECT_TIMEOUT_MS,
} from "./config.js";
import { logger } from "./logger.js";
import { coordinatorPems, type ClientPems } from "./spe-client-cert.js";
import type { SpeEvent } from "./spe-status.js";

// ---------------------------------------------------------------------------
// Whether each workspace presents its attested certificate (ADR-105, #1236)
// ---------------------------------------------------------------------------
//
// A workspace's Bolt key is released by Trustee to that attested workspace
// only. One that was refused starts Neo4j with a throwaway key, and the
// proxy, which trusts the SPE CA and no other, cannot read it, so the
// workspace's own record of the refusal never reaches the chain. What the
// proxy can observe instead is the TLS handshake pinned to the SPE CA: the
// sync makes one per configured workspace (TLS only, no Bolt, no password),
// and appends to the chain `spe`, once per change of state:
//
//   - spe.unattested when the handshake does not complete, with the class of
//     failure (certificate_not_trusted, connection_refused, timeout,
//     name_not_resolved, handshake_failed) and the TLS error code, never a
//     message or a secret. A change of class is a change of state: a
//     workspace that was stopped (timeout) and then starts refused
//     (certificate_not_trusted) is recorded twice.
//   - spe.attested when a workspace that was recorded unattested completes
//     the handshake again. A workspace the hub has only ever seen attested
//     gets no event.
//
// The event says what the hub saw, no attested certificate. It cannot tell
// a refusal from a network fault or an impostor and does not claim to.
//
// The state is kept on the hub's (:SpeWorkspace {speId}), as the last load
// is, so every replica and every restart agrees on it: each sync takes the
// node's write lock, compares, and writes the new state in one transaction.
// The event's id comes from the node (its creation time and the count of
// changes), so a replica that records the same change dedupes on the chain,
// and a change whose append failed is appended on the next sync.

export type ChannelFailure =
  | "certificate_not_trusted"
  | "connection_refused"
  | "timeout"
  | "name_not_resolved"
  | "handshake_failed";

export type ChannelProbe =
  | { ok: true }
  | { ok: false; failure: ChannelFailure; code: string | null };

const CERT_CODE = /CERT|SIGNATURE|ISSUER|SELF_SIGNED|ALTNAME|INVALID_CA/;

/** The class of a TLS client error, from its code only. */
export function classifyTlsError(err: unknown): {
  failure: ChannelFailure;
  code: string | null;
} {
  const raw = (err as { code?: unknown } | null)?.code;
  // A code is an identifier; anything else is not copied anywhere.
  const code =
    typeof raw === "string" && /^[A-Z0-9_]{2,64}$/.test(raw) ? raw : null;
  if (code && CERT_CODE.test(code))
    return { failure: "certificate_not_trusted", code };
  if (code === "ECONNREFUSED") return { failure: "connection_refused", code };
  if (code === "ETIMEDOUT") return { failure: "timeout", code };
  if (code === "ENOTFOUND" || code === "EAI_AGAIN")
    return { failure: "name_not_resolved", code };
  return { failure: "handshake_failed", code };
}

export interface Endpoint {
  host: string;
  port: number;
}

/** host and port of a bolt / neo4j URI, any +s / +ssc variant; null if none. */
export function boltEndpoint(uri: string | undefined): Endpoint | null {
  if (!uri) return null;
  try {
    const u = new URL(uri.replace(/^(bolt|neo4j)(\+s{1,2}c?)?:/, "http:"));
    if (!u.hostname) return null;
    return {
      host: u.hostname.replace(/^\[(.*)\]$/, "$1"),
      port: u.port ? Number(u.port) : 7687,
    };
  } catch {
    return null;
  }
}

/**
 * One TLS handshake with `endpoint`, trusting `ca` and nothing else and
 * checking the name, as the workspace driver does. Closed at once; nothing
 * is sent over it. Never rejects.
 */
export function probePinnedTls(
  endpoint: Endpoint,
  ca: string,
  timeoutMs: number,
  client?: ClientPems | null,
): Promise<ChannelProbe> {
  return new Promise((resolve) => {
    let done = false;
    // The coordinator's certificate when there is one: a workspace with Bolt
    // client_auth REQUIRE (ADR-106) would otherwise end the handshake on its
    // side. Still no Bolt and no password.
    const socket = tlsConnect({
      host: endpoint.host,
      port: endpoint.port,
      ca,
      ...(client ? { key: client.key, cert: client.cert } : {}),
      servername: isIP(endpoint.host) ? undefined : endpoint.host,
      rejectUnauthorized: true,
    });
    const finish = (p: ChannelProbe) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(p);
    };
    const timer = setTimeout(
      () => finish({ ok: false, failure: "timeout", code: null }),
      timeoutMs,
    );
    timer.unref();
    socket.once("secureConnect", () => finish({ ok: true }));
    socket.once("error", (err) =>
      finish({ ok: false, ...classifyTlsError(err) }),
    );
    socket.once("close", () =>
      finish({ ok: false, failure: "handshake_failed", code: null }),
    );
  });
}

// ---- the state on the hub, and the events of its changes -----------------

type Stored = Record<string, unknown>;

const s = (v: unknown): string | null =>
  v === null || v === undefined ? null : String(v);
const n = (v: unknown): number => {
  if (typeof v === "number") return v;
  const t = (v as { toNumber?: () => number } | null)?.toNumber;
  return typeof t === "function" ? t.call(v) : Number(v ?? 0);
};

const FAILURE_TEXT: Record<ChannelFailure, string> = {
  certificate_not_trusted:
    "it presented a certificate the SPE CA did not sign for it",
  connection_refused: "it refused the connection",
  timeout: "it did not answer in time",
  name_not_resolved: "its name did not resolve",
  handshake_failed: "the TLS handshake failed",
};

const NOTE =
  "What the hub can observe: the workspace did not complete the TLS handshake pinned to the SPE CA, so it presents no attested certificate. It cannot tell a refusal by Trustee from a network fault or an impostor (ADR-105).";

/**
 * The new channel fields for the node, from what it held and what the probe
 * saw, or null when nothing changed. Pure; the transaction applies it.
 */
export function nextChannel(
  stored: Stored,
  probe: ChannelProbe,
  endpoint: string,
  now: string,
): Stored | null {
  const state = probe.ok ? "attested" : "unattested";
  const failure = probe.ok ? null : probe.failure;
  const before = s(stored.channelState);
  if (before === null && state === "attested") {
    // First sight, and fine: the state to compare with later, no event.
    return {
      channelState: state,
      channelFailure: null,
      channelCode: null,
      channelSince: now,
      channelEndpoint: endpoint,
      channelChanges: n(stored.channelChanges),
      channelRecorded: true,
    };
  }
  if (before === state && s(stored.channelFailure) === failure) return null;
  return {
    channelPrevState: before,
    channelPrevFailure: s(stored.channelFailure),
    channelPrevSince: s(stored.channelSince),
    channelState: state,
    channelFailure: failure,
    channelCode: probe.ok ? null : probe.code,
    channelSince: now,
    channelEndpoint: endpoint,
    channelChanges: n(stored.channelChanges) + 1,
    channelRecorded: false,
  };
}

/** The chain event for the node's current, not yet recorded change. */
export function channelEvent(id: string, w: Stored): SpeEvent {
  const attested = s(w.channelState) === "attested";
  const failure = s(w.channelFailure) as ChannelFailure | null;
  const detail: Record<string, unknown> = attested
    ? {
        endpoint: s(w.channelEndpoint),
        unattestedSince: s(w.channelPrevSince),
        previousFailure: s(w.channelPrevFailure),
        note: "the workspace completed the TLS handshake pinned to the SPE CA again (ADR-105)",
      }
    : {
        failure,
        code: s(w.channelCode),
        endpoint: s(w.channelEndpoint),
        previous: s(w.channelPrevState) ?? "never seen by the hub",
        reason: `no attested certificate: ${
          failure ? FAILURE_TEXT[failure] : "the TLS handshake failed"
        }`,
        note: NOTE,
      };
  return {
    eventId: `channel-${id}-${s(w.createdAt) ?? "0"}-${n(w.channelChanges)}`,
    type: attested ? "spe.attested" : "spe.unattested",
    at: s(w.channelSince) ?? new Date().toISOString(),
    outcome: attested ? "success" : "failure",
    speId: id,
    permitId: s(w.permitId),
    policyHash: s(w.policyHash),
    teeType: s(w.teeType) ?? "none",
    attestationScope: s(w.attestationScope) ?? "none",
    simulated: w.simulated !== false,
    loadId: s(w.loadId),
    detail,
  };
}

/**
 * Takes the node's lock, compares, writes the new state; returns the node as
 * it is now. One transaction, so two replicas cannot both see the change.
 */
async function noteChannel(
  hub: Driver,
  id: string,
  probe: ChannelProbe,
  endpoint: string,
  now: string,
): Promise<Stored> {
  const session = hub.session({ database: "neo4j" });
  try {
    return await session.executeWrite(async (tx) => {
      // The SET takes the node's write lock before its fields are read.
      const res = await tx.run(
        `MERGE (w:SpeWorkspace {speId: $id})
           ON CREATE SET w.createdAt = datetime()
         SET w.channelCheckedAt = $now
         RETURN w {.*} AS w`,
        { id, now },
      );
      const stored = (res.records[0]?.get("w") as Stored | undefined) ?? {};
      const patch = nextChannel(stored, probe, endpoint, now);
      if (!patch) return stored;
      await tx.run(`MATCH (w:SpeWorkspace {speId: $id}) SET w += $patch`, {
        id,
        patch,
      });
      return { ...stored, ...patch };
    });
  } finally {
    await session.close();
  }
}

async function markRecorded(
  hub: Driver,
  id: string,
  changes: number,
): Promise<void> {
  const session = hub.session({ database: "neo4j" });
  try {
    await session.executeWrite((tx) =>
      tx.run(
        `MATCH (w:SpeWorkspace {speId: $id})
         WHERE w.channelChanges = $changes
         SET w.channelRecorded = true`,
        { id, changes },
      ),
    );
  } finally {
    await session.close();
  }
}

export interface ChannelTarget {
  id: "SPE-1" | "SPE-2";
  endpoint: Endpoint;
}

/** The configured workspaces, when a CA pins them; none otherwise (compose). */
export function channelTargets(): ChannelTarget[] {
  const out: ChannelTarget[] = [];
  const one = boltEndpoint(NEO4J_SPE1_URI);
  const two = boltEndpoint(NEO4J_SPE2_URI);
  if (one) out.push({ id: "SPE-1", endpoint: one });
  if (two) out.push({ id: "SPE-2", endpoint: two });
  return out;
}

/** The coordinator's PEMs, or null when unset or unreadable (logged). */
function coordinatorPemsOrNull(): ClientPems | null {
  try {
    return coordinatorPems();
  } catch (err) {
    logger.warn(
      { err },
      "the coordinator's client certificate is not readable",
    );
    return null;
  }
}

let caCache: string | null | undefined;
/** The SPE CA the workspace drivers trust, or null when none is configured. */
export function speCaPem(): string | null {
  if (caCache !== undefined) return caCache;
  try {
    caCache =
      NEO4J_SPE_CA_CERT ??
      (NEO4J_SPE_CA_FILE ? readFileSync(NEO4J_SPE_CA_FILE, "utf8") : null);
  } catch (err) {
    logger.warn({ err }, "NEO4J_SPE_CA_FILE is not readable");
    caCache = null;
  }
  return caCache;
}

export interface ChannelSyncDeps {
  hub: Driver;
  append: (e: SpeEvent) => Promise<ChainedEvent>;
  now?: () => Date;
  targets?: ChannelTarget[];
  ca?: string | null;
  /** The coordinator's key and certificate; from the environment when unset. */
  client?: ClientPems | null;
  probe?: typeof probePinnedTls;
  timeoutMs?: number;
}

/**
 * Probes every configured workspace and appends each change of state. Only
 * with a pinned CA: without one there is no attested channel to check.
 * Returns what it appended. Never throws.
 */
export async function syncSpeChannels(
  deps: ChannelSyncDeps,
): Promise<ChainedEvent[]> {
  const ca = deps.ca === undefined ? speCaPem() : deps.ca;
  if (!ca) return [];
  const now = deps.now ?? (() => new Date());
  const probe = deps.probe ?? probePinnedTls;
  const targets = deps.targets ?? channelTargets();
  const timeoutMs = deps.timeoutMs ?? SPE_CONNECT_TIMEOUT_MS;
  const client =
    deps.client === undefined ? coordinatorPemsOrNull() : deps.client;
  const probes = await Promise.all(
    targets.map(async (t) => ({
      t,
      p: await probe(t.endpoint, ca, timeoutMs, client).catch(
        (): ChannelProbe => ({
          ok: false,
          failure: "handshake_failed",
          code: null,
        }),
      ),
    })),
  );
  const appended: ChainedEvent[] = [];
  for (const { t, p } of probes) {
    try {
      const endpoint = `${t.endpoint.host}:${t.endpoint.port}`;
      const w = await noteChannel(
        deps.hub,
        t.id,
        p,
        endpoint,
        now().toISOString(),
      );
      if (w.channelRecorded !== false) continue;
      const e = channelEvent(t.id, w);
      if (e.type === "spe.unattested")
        logger.warn(
          { spe: t.id, failure: e.detail.failure, code: e.detail.code },
          "SPE workspace presents no attested certificate; recorded as spe.unattested",
        );
      else
        logger.info(
          { spe: t.id },
          "SPE workspace presents its attested certificate again; recorded as spe.attested",
        );
      const ev = await deps.append(e);
      if (!ev.duplicate) appended.push(ev);
      await markRecorded(deps.hub, t.id, n(w.channelChanges));
    } catch (err) {
      logger.warn(
        { err, spe: t.id },
        "SPE channel state not yet on the audit chain",
      );
    }
  }
  return appended;
}

/** Tests: forget the CA read from the environment. */
export function resetSpeChannelCache(): void {
  caCache = undefined;
}
