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
 * ADR-105 decision 3 (#1236): a workspace Trustee refused starts with a
 * throwaway key, so the proxy, which trusts the SPE CA only, cannot read its
 * own record of the refusal. The proxy records what it can observe instead:
 * the TLS handshake pinned to the SPE CA does not complete. spe.unattested
 * goes on the chain `spe` once per change of state, with the class of the
 * failure and never a secret; spe.attested once when the workspace presents
 * its certificate again. The state lives on the hub, so replicas and
 * restarts agree on it.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createTcpServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as createTlsServer } from "node:tls";
import type { Driver } from "neo4j-driver";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ChainedEvent } from "../src/audit-chain.js";
import {
  boltEndpoint,
  channelEvent,
  classifyTlsError,
  nextChannel,
  probePinnedTls,
  syncSpeChannels,
  type ChannelProbe,
} from "../src/spe-channel.js";
import { buildSpeAuditEvent, type SpeEvent } from "../src/spe-status.js";

const hasOpenssl = (() => {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("classifyTlsError", () => {
  it("names the class from the code, and copies nothing but the code", () => {
    const e = (code: unknown, message = "secret-looking message") =>
      Object.assign(new Error(message), { code });
    expect(classifyTlsError(e("DEPTH_ZERO_SELF_SIGNED_CERT"))).toEqual({
      failure: "certificate_not_trusted",
      code: "DEPTH_ZERO_SELF_SIGNED_CERT",
    });
    for (const code of [
      "SELF_SIGNED_CERT_IN_CHAIN",
      "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      "CERT_HAS_EXPIRED",
      "ERR_TLS_CERT_ALTNAME_INVALID",
    ])
      expect(classifyTlsError(e(code)).failure).toBe("certificate_not_trusted");
    expect(classifyTlsError(e("ECONNREFUSED")).failure).toBe(
      "connection_refused",
    );
    expect(classifyTlsError(e("ETIMEDOUT")).failure).toBe("timeout");
    expect(classifyTlsError(e("ENOTFOUND")).failure).toBe("name_not_resolved");
    expect(classifyTlsError(e("ECONNRESET")).failure).toBe("handshake_failed");
    expect(classifyTlsError(e("not a code: neo4j/password"))).toEqual({
      failure: "handshake_failed",
      code: null,
    });
    expect(classifyTlsError(null)).toEqual({
      failure: "handshake_failed",
      code: null,
    });
  });
});

describe("boltEndpoint", () => {
  it("reads host and port from every Bolt scheme", () => {
    expect(
      boltEndpoint("bolt+s://mvhd-spe-2-x.westeurope.azurecontainer.io:7687"),
    ).toEqual({
      host: "mvhd-spe-2-x.westeurope.azurecontainer.io",
      port: 7687,
    });
    expect(boltEndpoint("neo4j+ssc://spe1")).toEqual({
      host: "spe1",
      port: 7687,
    });
    expect(boltEndpoint("bolt://[::1]:7688")).toEqual({
      host: "::1",
      port: 7688,
    });
    expect(boltEndpoint(undefined)).toBeNull();
    expect(boltEndpoint("not a uri")).toBeNull();
  });
});

// ---- the handshake against real TLS servers --------------------------------

describe.skipIf(!hasOpenssl)("probePinnedTls", () => {
  let dir: string;
  let ca: string;
  const servers: Server[] = [];
  const listen = (s: Server) =>
    new Promise<number>((resolve) => {
      servers.push(s);
      s.listen(0, "127.0.0.1", () =>
        resolve((s.address() as { port: number }).port),
      );
    });
  const ssl = (...args: string[]) =>
    execFileSync("openssl", args, { cwd: dir, stdio: "ignore" });

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "spe-channel-"));
    // The SPE CA and a workspace certificate for localhost, as spe-tls.sh
    // signs them; and a throwaway self-signed one, as spe-unlock writes.
    ssl(
      "ecparam",
      "-name",
      "prime256v1",
      "-genkey",
      "-noout",
      "-out",
      "ca.key",
    );
    ssl(
      "req",
      "-x509",
      "-new",
      "-key",
      "ca.key",
      "-days",
      "2",
      "-subj",
      "/CN=test SPE CA",
      "-out",
      "ca.crt",
    );
    ssl(
      "ecparam",
      "-name",
      "prime256v1",
      "-genkey",
      "-noout",
      "-out",
      "ws.key",
    );
    ssl(
      "req",
      "-new",
      "-key",
      "ws.key",
      "-subj",
      "/CN=localhost",
      "-out",
      "ws.csr",
    );
    writeFileSync(join(dir, "ext"), "subjectAltName=DNS:localhost\n");
    ssl(
      "x509",
      "-req",
      "-in",
      "ws.csr",
      "-CA",
      "ca.crt",
      "-CAkey",
      "ca.key",
      "-CAcreateserial",
      "-days",
      "2",
      "-extfile",
      "ext",
      "-out",
      "ws.crt",
    );
    ssl(
      "ecparam",
      "-name",
      "prime256v1",
      "-genkey",
      "-noout",
      "-out",
      "tmp.key",
    );
    ssl(
      "req",
      "-x509",
      "-new",
      "-key",
      "tmp.key",
      "-days",
      "2",
      "-subj",
      "/CN=unattested",
      "-addext",
      "subjectAltName=DNS:localhost",
      "-out",
      "tmp.crt",
    );
    ca = readFileSync(join(dir, "ca.crt"), "utf8");
  });
  afterAll(() => {
    for (const s of servers) s.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const tlsServer = (key: string, cert: string) =>
    createTlsServer(
      {
        key: readFileSync(join(dir, key)),
        cert: readFileSync(join(dir, cert)),
      },
      (sock) => sock.end(),
    );

  it("completes against the workspace's certificate", async () => {
    const port = await listen(tlsServer("ws.key", "ws.crt"));
    expect(await probePinnedTls({ host: "localhost", port }, ca, 3000)).toEqual(
      { ok: true },
    );
  });

  it("does not complete against a throwaway self-signed certificate", async () => {
    const port = await listen(tlsServer("tmp.key", "tmp.crt"));
    expect(await probePinnedTls({ host: "localhost", port }, ca, 3000)).toEqual(
      {
        ok: false,
        failure: "certificate_not_trusted",
        code: "DEPTH_ZERO_SELF_SIGNED_CERT",
      },
    );
  });

  it("does not complete when the name is not the certificate's", async () => {
    const port = await listen(tlsServer("ws.key", "ws.crt"));
    const p = await probePinnedTls({ host: "127.0.0.1", port }, ca, 3000);
    expect(p).toMatchObject({ ok: false, failure: "certificate_not_trusted" });
  });

  it("tells a refused connection and a silent one apart", async () => {
    const closed = createTcpServer();
    const port = await listen(closed);
    await new Promise<void>((r) => closed.close(() => r()));
    expect(
      await probePinnedTls({ host: "127.0.0.1", port }, ca, 3000),
    ).toMatchObject({ ok: false, failure: "connection_refused" });
    const silent = await listen(createTcpServer(() => undefined));
    expect(
      await probePinnedTls({ host: "127.0.0.1", port: silent }, ca, 200),
    ).toEqual({ ok: false, failure: "timeout", code: null });
  });
});

// ---- the state on the hub ---------------------------------------------------

type Stored = Record<string, unknown>;

/** The hub's (:SpeWorkspace) nodes, answering the three queries spe-channel.ts runs. */
function fakeHub() {
  const nodes = new Map<string, Stored>();
  const run = vi.fn(async (cypher: string, p: Record<string, unknown>) => {
    const id = String(p.id);
    if (cypher.includes("RETURN w {.*} AS w")) {
      const w = nodes.get(id) ?? {
        speId: id,
        createdAt: "2026-11-01T06:00:00.000Z",
        permitId: "hdab-irs-lmc-2026-001",
        policyHash: `sha256:${"b".repeat(64)}`,
        teeType: "AMD SEV-SNP",
        attestationScope: "workload",
        simulated: false,
      };
      w.channelCheckedAt = p.now;
      nodes.set(id, w);
      return { records: [{ get: () => ({ ...w }) }] };
    }
    if (cypher.includes("SET w += $patch")) {
      Object.assign(nodes.get(id) as Stored, p.patch);
      return { records: [] };
    }
    if (cypher.includes("SET w.channelRecorded = true")) {
      const w = nodes.get(id);
      if (w && w.channelChanges === p.changes) w.channelRecorded = true;
      return { records: [] };
    }
    throw new Error(`unexpected query: ${cypher}`);
  });
  const driver = {
    session: () => ({
      executeWrite: (work: (tx: { run: typeof run }) => unknown) =>
        work({ run }),
      close: async () => undefined,
    }),
  } as unknown as Driver;
  return { nodes, driver, run };
}

/** The chain: dedupes on the event id, as appendAuditEventAlone's dedupeKey does. */
function fakeChain() {
  const events: SpeEvent[] = [];
  const seen = new Set<string>();
  let fail = false;
  const append = vi.fn(async (e: SpeEvent): Promise<ChainedEvent> => {
    if (fail) throw new Error("chain locked");
    const duplicate = seen.has(e.eventId);
    if (!duplicate) {
      seen.add(e.eventId);
      events.push(e);
    }
    return {
      chain: "spe",
      seq: events.length,
      prevHash: "",
      hash: "",
      resource: {},
      ...(duplicate ? { duplicate: true } : {}),
    };
  });
  return {
    events,
    append,
    failNext: (v: boolean) => {
      fail = v;
    },
  };
}

const SPE2 = {
  id: "SPE-2" as const,
  endpoint: { host: "mvhd-spe-2-x.westeurope.azurecontainer.io", port: 7687 },
};
const OK: ChannelProbe = { ok: true };
const UNTRUSTED: ChannelProbe = {
  ok: false,
  failure: "certificate_not_trusted",
  code: "DEPTH_ZERO_SELF_SIGNED_CERT",
};
const SILENT: ChannelProbe = { ok: false, failure: "timeout", code: null };

describe("nextChannel", () => {
  const ep = "spe:7687";
  it("first sight and attested: kept, nothing to record", () => {
    expect(nextChannel({}, OK, ep, "t1")).toMatchObject({
      channelState: "attested",
      channelRecorded: true,
      channelChanges: 0,
    });
  });
  it("first sight and unattested: a change to record", () => {
    expect(nextChannel({}, UNTRUSTED, ep, "t1")).toMatchObject({
      channelState: "unattested",
      channelFailure: "certificate_not_trusted",
      channelPrevState: null,
      channelChanges: 1,
      channelRecorded: false,
    });
  });
  it("the same state again: no change", () => {
    const w = { channelState: "unattested", channelFailure: "timeout" };
    expect(nextChannel(w, SILENT, ep, "t2")).toBeNull();
    expect(nextChannel({ channelState: "attested" }, OK, ep, "t2")).toBeNull();
  });
  it("another class while unattested is a change", () => {
    const w = {
      channelState: "unattested",
      channelFailure: "timeout",
      channelChanges: 3,
    };
    expect(nextChannel(w, UNTRUSTED, ep, "t2")).toMatchObject({
      channelPrevFailure: "timeout",
      channelFailure: "certificate_not_trusted",
      channelChanges: 4,
    });
  });
});

describe("syncSpeChannels", () => {
  function sync(
    hub: ReturnType<typeof fakeHub>,
    chain: ReturnType<typeof fakeChain>,
    probe: ChannelProbe,
    at: string,
    ca: string | null = "pinned CA",
  ) {
    return syncSpeChannels({
      hub: hub.driver,
      append: chain.append,
      targets: [SPE2],
      ca,
      now: () => new Date(at),
      probe: vi.fn().mockResolvedValue(probe),
    });
  }

  it("records spe.unattested once per change, not every poll, and spe.attested once on recovery", async () => {
    const hub = fakeHub();
    const chain = fakeChain();
    await sync(hub, chain, OK, "2026-11-29T07:00:00Z");
    expect(chain.events).toEqual([]);
    await sync(hub, chain, UNTRUSTED, "2026-11-29T07:01:00Z");
    await sync(hub, chain, UNTRUSTED, "2026-11-29T07:02:00Z");
    await sync(hub, chain, UNTRUSTED, "2026-11-29T07:03:00Z");
    expect(chain.events.map((e) => e.type)).toEqual(["spe.unattested"]);
    const [u] = chain.events;
    expect(u).toMatchObject({
      speId: "SPE-2",
      outcome: "failure",
      at: "2026-11-29T07:01:00.000Z",
      permitId: "hdab-irs-lmc-2026-001",
      policyHash: `sha256:${"b".repeat(64)}`,
      simulated: false,
      detail: {
        failure: "certificate_not_trusted",
        code: "DEPTH_ZERO_SELF_SIGNED_CERT",
        previous: "attested",
        endpoint: "mvhd-spe-2-x.westeurope.azurecontainer.io:7687",
      },
    });
    // What the hub can observe, not a claim that Trustee refused.
    expect(String(u.detail.note)).toMatch(/cannot tell a refusal/);
    await sync(hub, chain, OK, "2026-11-29T07:04:00Z");
    await sync(hub, chain, OK, "2026-11-29T07:05:00Z");
    expect(chain.events.map((e) => e.type)).toEqual([
      "spe.unattested",
      "spe.attested",
    ]);
    expect(chain.events[1]).toMatchObject({
      outcome: "success",
      detail: {
        unattestedSince: "2026-11-29T07:01:00.000Z",
        previousFailure: "certificate_not_trusted",
      },
    });
  });

  it("records a workspace never seen attested, and a change of class", async () => {
    const hub = fakeHub();
    const chain = fakeChain();
    await sync(hub, chain, SILENT, "2026-11-29T06:00:00Z");
    await sync(hub, chain, UNTRUSTED, "2026-11-29T06:05:00Z");
    expect(
      chain.events.map((e) => [e.type, e.detail.failure, e.detail.previous]),
    ).toEqual([
      ["spe.unattested", "timeout", "never seen by the hub"],
      ["spe.unattested", "certificate_not_trusted", "unattested"],
    ]);
    expect(new Set(chain.events.map((e) => e.eventId)).size).toBe(2);
  });

  it("appends a change whose append failed on the next sync, once", async () => {
    const hub = fakeHub();
    const chain = fakeChain();
    await sync(hub, chain, OK, "2026-11-29T07:00:00Z");
    chain.failNext(true);
    await sync(hub, chain, UNTRUSTED, "2026-11-29T07:01:00Z");
    expect(chain.events).toEqual([]);
    chain.failNext(false);
    await sync(hub, chain, UNTRUSTED, "2026-11-29T07:02:00Z");
    await sync(hub, chain, UNTRUSTED, "2026-11-29T07:03:00Z");
    expect(chain.events.map((e) => [e.type, e.at])).toEqual([
      ["spe.unattested", "2026-11-29T07:01:00.000Z"],
    ]);
  });

  it("two replicas on one hub record one event for one change", async () => {
    const hub = fakeHub();
    const chain = fakeChain();
    await sync(hub, chain, OK, "2026-11-29T07:00:00Z");
    // Replica A notes the change; its append is lost before it marks it.
    chain.failNext(true);
    await sync(hub, chain, UNTRUSTED, "2026-11-29T07:01:00Z");
    chain.failNext(false);
    // Replica B and then A again see the same unrecorded change.
    await Promise.all([
      sync(hub, chain, UNTRUSTED, "2026-11-29T07:01:30Z"),
      sync(hub, chain, UNTRUSTED, "2026-11-29T07:01:31Z"),
    ]);
    expect(chain.events).toHaveLength(1);
  });

  it("checks nothing without a pinned CA (compose speaks plain Bolt)", async () => {
    const hub = fakeHub();
    const chain = fakeChain();
    expect(
      await sync(hub, chain, UNTRUSTED, "2026-11-29T07:00:00Z", null),
    ).toEqual([]);
    expect(hub.run).not.toHaveBeenCalled();
  });

  it("never throws when the hub cannot be written", async () => {
    const chain = fakeChain();
    const broken = {
      session: () => ({
        executeWrite: () => Promise.reject(new Error("hub down")),
        close: async () => undefined,
      }),
    } as unknown as Driver;
    await expect(
      syncSpeChannels({
        hub: broken,
        append: chain.append,
        targets: [SPE2],
        ca: "pinned CA",
        probe: vi.fn().mockResolvedValue(UNTRUSTED),
      }),
    ).resolves.toEqual([]);
  });
});

describe("spe.unattested on the chain", () => {
  it("is a failure observed by the proxy, its reason in outcomeDesc, no secret in it", () => {
    const e = channelEvent("SPE-2", {
      createdAt: "2026-11-01T06:00:00.000Z",
      channelState: "unattested",
      channelFailure: "certificate_not_trusted",
      channelCode: "DEPTH_ZERO_SELF_SIGNED_CERT",
      channelSince: "2026-11-29T07:01:00.000Z",
      channelEndpoint: "mvhd-spe-2-x.westeurope.azurecontainer.io:7687",
      channelPrevState: "attested",
      channelChanges: 2,
    });
    expect(e.eventId).toBe("channel-SPE-2-2026-11-01T06:00:00.000Z-2");
    const r = buildSpeAuditEvent(e, { recorded: "2026-11-29T07:01:02.000Z" });
    expect(r.outcome).toBe("8");
    expect(r.outcomeDesc).toMatch(/no attested certificate/);
    expect(r.subtype).toEqual([
      expect.objectContaining({ code: "spe.unattested" }),
    ]);
    const agents = r.agent as Array<{ who: { display: string } }>;
    expect(agents[0].who.display).toBe("mvhd-neo4j-proxy");
    const text = JSON.stringify(r);
    expect(text).toContain('"valueString":"neo4j-proxy"');
    expect(text).not.toMatch(/password|BEGIN|PRIVATE/i);
  });
});
