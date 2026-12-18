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
 * ADR-106 (#1236): a workspace's Bolt requires the coordinator's client
 * certificate once it runs with client_auth REQUIRE. Every connection the
 * proxy makes to a workspace presents it: the Bolt drivers
 * (workspaceDriverOptions), the gateway (spe-dispatch.ts) and the pinned
 * handshake of ADR-105, which still sends no password. The driver reads the
 * certificate from files and needs it as a provider object on a bolt:// URI.
 */
import { readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type Server, type TLSSocket } from "node:tls";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { workspaceDriverOptions } from "../src/db.js";
import { probePinnedTls } from "../src/spe-channel.js";
import {
  clientCertificateProvider,
  coordinatorFiles,
  coordinatorPems,
} from "../src/spe-client-cert.js";
import {
  COORDINATOR,
  hasOpenssl,
  makeSpeCerts,
  type SpeCerts,
} from "./spe-certs.js";

const CA = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";

describe("the coordinator's key and certificate", () => {
  it("are nothing until both are configured", () => {
    expect(coordinatorPems({})).toBeNull();
    expect(coordinatorPems({ cert: "c" })).toBeNull();
    expect(coordinatorFiles({ key: "k" })).toBeNull();
  });

  it("as PEM text become files of their own, readable by the proxy only", () => {
    const files = coordinatorFiles({ key: "the key", cert: "the cert" });
    expect(files).not.toBeNull();
    expect(readFileSync(files!.keyfile, "utf8")).toBe("the key");
    expect(readFileSync(files!.certfile, "utf8")).toBe("the cert");
    expect(statSync(files!.keyfile).mode & 0o777).toBe(0o600);
    rmSync(files!.keyfile);
    rmSync(files!.certfile);
  });

  it("as files stay those files", () => {
    expect(
      coordinatorFiles({ keyFile: "/run/k.pem", certFile: "/run/c.pem" }),
    ).toEqual({ keyfile: "/run/k.pem", certfile: "/run/c.pem" });
  });

  it("reach the driver as a provider, which it takes on a bolt:// URI", () => {
    const p = clientCertificateProvider({ certfile: "c", keyfile: "k" });
    expect(p.getClientCertificate()).toEqual({ certfile: "c", keyfile: "k" });
    expect(p.hasUpdate()).toBe(false);
  });
});

describe("workspaceDriverOptions with the coordinator's certificate", () => {
  it("presents it beside the pinned CA", () => {
    const o = workspaceDriverOptions(
      "bolt+s://spe-2.example.test:7687",
      { pem: CA },
      { certfile: "/run/c.pem", keyfile: "/run/k.pem" },
    );
    expect(o.uri).toBe("bolt://spe-2.example.test:7687");
    const provider = o.config.clientCertificate as ReturnType<
      typeof clientCertificateProvider
    >;
    expect(provider.getClientCertificate()).toEqual({
      certfile: "/run/c.pem",
      keyfile: "/run/k.pem",
    });
  });

  it("presents nothing without a CA (compose: plain Bolt), or without a certificate", () => {
    expect(
      workspaceDriverOptions(
        "bolt://neo4j-spe2:7687",
        {},
        { certfile: "c", keyfile: "k" },
      ).config,
    ).toEqual({});
    expect(
      workspaceDriverOptions("bolt+s://x:7687", { pem: CA }, null).config
        .clientCertificate,
    ).toBeUndefined();
  });
});

describe.skipIf(!hasOpenssl)(
  "the pinned handshake against a workspace that requires a client certificate",
  () => {
    let certs: SpeCerts;
    let server: Server;
    let port: number;
    const seen: unknown[] = [];

    beforeAll(async () => {
      certs = makeSpeCerts();
      server = createServer(
        {
          key: certs.serverKey,
          cert: certs.serverCert,
          ca: [certs.ca],
          requestCert: true,
          rejectUnauthorized: true,
          // In TLS 1.2 a server that requires a client certificate ends the
          // handshake without one, before the probe sees it complete; in 1.3
          // the probe's side completes first. 1.2 is the case to pin.
          maxVersion: "TLSv1.2",
        },
        (socket: TLSSocket) => {
          seen.push(socket.getPeerCertificate().subject?.CN);
          // Nothing is sent: the probe speaks no Bolt and sends no password.
          socket.on("data", () => seen.push("data"));
          socket.end();
        },
      );
      port = await new Promise<number>((done) =>
        server.listen(0, "localhost", () =>
          done((server.address() as { port: number }).port),
        ),
      );
    }, 30_000);

    afterAll(async () => {
      await new Promise((d) => server?.close(d));
      if (certs) rmSync(certs.dir, { recursive: true, force: true });
    });

    it("without a client certificate the handshake fails", async () => {
      const p = await probePinnedTls(
        { host: "localhost", port },
        certs.ca,
        5000,
      );
      expect(p.ok).toBe(false);
    });

    it("completes with the coordinator's certificate, which the workspace sees", async () => {
      const client = {
        key: readFileSync(certs.coordinatorKeyFile, "utf8"),
        cert: readFileSync(certs.coordinatorCertFile, "utf8"),
      };
      const p = await probePinnedTls(
        { host: "localhost", port },
        certs.ca,
        5000,
        client,
      );
      expect(p).toEqual({ ok: true });
      await new Promise((r) => setTimeout(r, 100));
      expect(seen).toContain(COORDINATOR);
      expect(seen).not.toContain("data");
    });
  },
);
