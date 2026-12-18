/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { createPrivateKey } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { UnlockOutcome } from "./load.js";
import {
  newBoltKey,
  selfSignedCertificate,
  selfSignedClientCertificate,
} from "./x509.js";

// ---------------------------------------------------------------------------
// The workspace's Bolt TLS directory, from the key Trustee released
// (ADR-100 decision 3, ADR-105, #1236)
// ---------------------------------------------------------------------------
//
// The server key is the Trustee resource default/spe-<n>/tls-key, made in the
// Trustee admin job and released to the same attested workspace as the
// extract key, so a copy of the template running elsewhere with secrets of
// its own cannot present the workspace's certificate. The certificate is
// public and comes from the group's secret volume. spe-unlock writes the two
// into the in-memory volume Neo4j uses as its Bolt SSL base directory
// (dbms.ssl.policy.bolt.base_directory, /ssl/bolt in the neo4j container).
// The Neo4j password stays in the secret volume, where NEO4J_AUTH_PATH reads
// it (ADR-105 decision 4).
//
// When no key came (attestation failed, Trustee refused), a throwaway key and
// a self-signed certificate go there instead, so Neo4j still starts, empty,
// and the proxy, which trusts only the SPE CA, records the workspace as
// unattested (ADR-105 decision 3).
//
// Nothing here prints or logs a key, and no error message carries one.

/** The group of Neo4j's user in the official image (neo4j:neo4j, 7474:7474). */
export const NEO4J_GID = 7474;

export class BoltTlsKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BoltTlsKeyError";
  }
}

/**
 * The released resource as PKCS#8 PEM, which Neo4j reads. The admin job
 * makes PKCS#8 already; a SEC1 or PKCS#1 PEM is converted. Anything that is
 * not an unencrypted PEM private key is refused, without saying what it was.
 */
export function boltTlsKeyPem(resource: Buffer): Buffer {
  if (!resource.subarray(0, 64).toString("latin1").includes("-----BEGIN"))
    throw new BoltTlsKeyError("the released TLS key is not PEM");
  let key: ReturnType<typeof createPrivateKey>;
  try {
    key = createPrivateKey({ key: resource, format: "pem" });
  } catch {
    // Node's message may quote the input's shape; ours never does.
    throw new BoltTlsKeyError(
      "the released TLS key is not an unencrypted PEM private key",
    );
  }
  return Buffer.from(
    key.export({ type: "pkcs8", format: "pem" }) as string,
    "utf8",
  );
}

export interface BoltTlsFiles {
  /** PKCS#8 PEM, from boltTlsKeyPem or throwawayBoltTls. Zeroed once written. */
  privateKeyPem: Buffer;
  /** The workspace's certificate (the secret volume's public.crt)... */
  certificateFile?: string;
  /** ...or the certificate itself (the throwaway's). */
  certificatePem?: string;
}

/**
 * Writes private.key (0640) and public.crt (0644) into `dir`, the names the
 * template's NEO4J_dbms_ssl_policy_bolt_* settings use. A file already there
 * is replaced, and its mode set again. Returns the names written.
 *
 * Neo4j reads the key as its own user (uid 7474, group 7474). spe-unlock runs
 * as the image's uid 1000 with group 7474 (`USER 1000:7474` in the
 * Dockerfile; ACI refuses a securityContext with these),
 * so the key it writes belongs to group 7474, and 0640 lets Neo4j read it and
 * nobody else.
 */
export function writeBoltTls(dir: string, files: BoltTlsFiles): string[] {
  if (!files.certificateFile && !files.certificatePem) {
    files.privateKeyPem.fill(0);
    throw new Error("writeBoltTls needs a certificate file or PEM");
  }
  mkdirSync(dir, { recursive: true });
  const key = join(dir, "private.key");
  try {
    writeFileSync(key, files.privateKeyPem, { mode: 0o640 });
    chmodSync(key, 0o640);
  } finally {
    files.privateKeyPem.fill(0);
  }
  const cert = join(dir, "public.crt");
  if (files.certificateFile) copyFileSync(files.certificateFile, cert);
  else writeFileSync(cert, files.certificatePem as string);
  chmodSync(cert, 0o644);
  return ["private.key", "public.crt"];
}

/**
 * A fresh key and a self-signed certificate for a workspace that got no key
 * from Trustee. Nobody trusts it: spe-ingest connects to localhost with
 * bolt+ssc (any certificate), the proxy trusts the SPE CA only. Made in
 * memory, never kept anywhere but the in-memory volume.
 */
export function throwawayBoltTls(now: Date = new Date()): {
  privateKeyPem: Buffer;
  certificatePem: string;
} {
  const privateKeyPem = newBoltKey();
  const certificatePem = selfSignedCertificate(
    privateKeyPem,
    {
      organizationalUnit: "SPE workspaces",
      commonName: "unattested SPE workspace (throwaway key)",
    },
    ["localhost"],
    { now },
  );
  return { privateKeyPem, certificatePem };
}

// ---- who may connect to Bolt (ADR-106) ------------------------------------
//
// Neo4j's Bolt SSL policy reads every certificate in <bolt-tls>/trusted. With
// client_auth OPTIONAL or REQUIRE it accepts a client certificate that chains
// to one of them and, the JVM checks this, whose extendedKeyUsage allows
// clientAuth. Two go there:
//
//   - spe-ca.crt: the SPE CA, for the coordinator's certificate
//     (sign-coordinator-cert.sh). A workspace's server certificate from the
//     same CA carries serverAuth only and is refused as a client.
//   - loader.crt: a self-signed client certificate spe-unlock makes on this
//     boot for the loaders inside the group (spe-ingest, its gateway). Its
//     key goes to <loader-tls>, an in-memory volume only spe-unlock and
//     spe-ingest mount; nothing of it outlives the group. It is not a CA, so
//     nothing chains to it.

/** The SPE CA as PEM, from SPE_BOLT_CLIENT_CA (the PEM or base64 of it). */
export function speCaFromEnv(value: string | undefined): string {
  const v = (value ?? "").trim();
  if (!v) throw new Error("SPE_BOLT_CLIENT_CA is not set");
  const pem = v.startsWith("-----BEGIN")
    ? v
    : Buffer.from(v, "base64").toString("utf8");
  if (!pem.includes("-----BEGIN CERTIFICATE"))
    throw new Error("SPE_BOLT_CLIENT_CA is not a PEM certificate");
  return pem.endsWith("\n") ? pem : `${pem}\n`;
}

/**
 * Writes the trusted directory (spe-ca.crt, loader.crt, 0644) under
 * `boltDir` and the loader's key (0600) and certificate under `loaderDir`.
 * A new key on every call. Returns the paths written, never a key.
 */
export function writeLoaderTls(
  boltDir: string,
  loaderDir: string,
  speCaPem: string,
  now: Date = new Date(),
): string[] {
  const key = newBoltKey();
  try {
    const cert = selfSignedClientCertificate(
      key,
      {
        organizationalUnit: "SPE workspaces",
        commonName: "spe-ingest (this boot)",
      },
      { now },
    );
    const trusted = join(boltDir, "trusted");
    mkdirSync(trusted, { recursive: true });
    mkdirSync(loaderDir, { recursive: true });
    const out: Array<[string, string | Buffer, number]> = [
      [join(trusted, "spe-ca.crt"), speCaPem, 0o644],
      [join(trusted, "loader.crt"), cert, 0o644],
      [join(loaderDir, "client.crt"), cert, 0o644],
      [join(loaderDir, "client.key"), key, 0o600],
    ];
    for (const [path, content, mode] of out) {
      writeFileSync(path, content, { mode });
      chmodSync(path, mode);
    }
    return out.map(([path]) => path);
  } finally {
    key.fill(0);
  }
}

export interface SettledBoltTls {
  /** True when the workspace got its key from Trustee and presents its certificate. */
  attested: boolean;
  outcome: UnlockOutcome;
  plaintext: Buffer | null;
  written: string[];
}

/**
 * What spe-unlock does with the Bolt directory once unlock() has answered
 * (ADR-105 decisions 2 and 3):
 *
 * - the key came: it and the secret volume's certificate are written;
 * - no key came: a throwaway key and certificate are written, and the
 *   extract is dropped even if it opened, so Neo4j starts empty. The
 *   outcome becomes a refusal at the key stage naming the TLS resource, and
 *   spe-ingest records it in the workspace as it records any refusal. (Both
 *   keys are released under one rule, so this happens only when the TLS key
 *   was never put into Trustee or is not a key.)
 *
 * The caller passes the result of unlock(); nothing here throws for a
 * missing key. Never logs a key.
 */
export function settleBoltTls(
  result: {
    outcome: UnlockOutcome;
    plaintext: Buffer | null;
    tlsKey: Buffer | null;
  },
  opts: {
    dir: string;
    certificateFile: string;
    /** With the SPE CA: also the trusted directory and the loader's certificate (ADR-106). */
    loader?: { dir: string; speCaPem: string };
    now?: Date;
    log?: (msg: string) => void;
  },
): SettledBoltTls {
  const log = opts.log ?? (() => undefined);
  // Attested or not: a refused workspace's spe-ingest must still reach its
  // Neo4j to record the refusal.
  const loader = () => {
    if (!opts.loader) return [];
    const paths = writeLoaderTls(
      opts.dir,
      opts.loader.dir,
      opts.loader.speCaPem,
      opts.now,
    );
    log(
      `Bolt client certificates: Neo4j trusts the SPE CA and this boot's loader certificate (${opts.dir}/trusted); its key is in ${opts.loader.dir}`,
    );
    return paths;
  };
  if (result.tlsKey) {
    const written = writeBoltTls(opts.dir, {
      privateKeyPem: result.tlsKey,
      certificateFile: opts.certificateFile,
    });
    loader();
    log(
      `Bolt TLS: the key Trustee released and the workspace's certificate are in ${opts.dir}`,
    );
    return {
      attested: true,
      outcome: result.outcome,
      plaintext: result.plaintext,
      written,
    };
  }
  let { outcome, plaintext } = result;
  if (outcome.ok) {
    const path = outcome.tlsKey?.path ?? "the TLS key";
    plaintext?.fill(0);
    plaintext = null;
    outcome = {
      ...outcome,
      ok: false,
      stage: "key",
      keyPath: path,
      reason: `no Bolt TLS key, so no data: ${
        outcome.tlsKey?.reason ?? `${path} did not come`
      }`,
    };
  }
  const written = writeBoltTls(opts.dir, throwawayBoltTls(opts.now));
  loader();
  log(
    "Bolt TLS: no key from Trustee; Neo4j starts empty with a throwaway self-signed certificate, which the proxy does not trust (ADR-105)",
  );
  return { attested: false, outcome, plaintext, written };
}
