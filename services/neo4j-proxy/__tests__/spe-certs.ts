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
 * Certificates for the gateway tests, made as on Azure: the SPE CA and a
 * workspace certificate by scripts/azure/spe-tls.sh, the coordinator's
 * client certificate by scripts/azure/sign-coordinator-cert.sh. EC P-256
 * keys from openssl, in a temporary directory; nothing is kept.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SCRIPTS = resolve(__dirname, "../../../scripts/azure");

export const COORDINATOR = "mvhd federation coordinator";

export const hasOpenssl = (() => {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

export interface SpeCerts {
  dir: string;
  caFile: string;
  ca: string;
  /** The workspace's key and certificate, for the name `localhost`. */
  serverKey: string;
  serverCert: string;
  coordinatorKeyFile: string;
  coordinatorCertFile: string;
  /** A self-signed certificate for localhost that no SPE CA signed. */
  strangerKey: string;
  strangerCert: string;
}

export function makeSpeCerts(): SpeCerts {
  const dir = mkdtempSync(join(tmpdir(), "spe-gateway-certs-"));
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
  keyAndRequest("server", "localhost");
  execFileSync(
    join(SCRIPTS, "spe-tls.sh"),
    [join(dir, "ca"), join(dir, "server.csr"), join(dir, "ws"), "localhost"],
    { stdio: "ignore" },
  );
  keyAndRequest("coordinator", COORDINATOR);
  execFileSync(
    join(SCRIPTS, "sign-coordinator-cert.sh"),
    [join(dir, "ca"), join(dir, "coordinator.csr"), join(dir, "co")],
    { stdio: "ignore" },
  );
  ssl(
    "ecparam",
    "-name",
    "prime256v1",
    "-genkey",
    "-noout",
    "-out",
    "stranger.key",
  );
  ssl(
    "req",
    "-x509",
    "-new",
    "-key",
    "stranger.key",
    "-days",
    "2",
    "-subj",
    "/CN=localhost",
    "-addext",
    "subjectAltName=DNS:localhost",
    "-out",
    "stranger.crt",
  );
  const read = (f: string) => readFileSync(join(dir, f), "utf8");
  return {
    dir,
    caFile: join(dir, "ca/ca.crt"),
    ca: read("ca/ca.crt"),
    serverKey: read("server.key"),
    serverCert: read("ws/public.crt"),
    coordinatorKeyFile: join(dir, "coordinator.key"),
    coordinatorCertFile: join(dir, "co/client.crt"),
    strangerKey: read("stranger.key"),
    strangerCert: read("stranger.crt"),
  };
}
