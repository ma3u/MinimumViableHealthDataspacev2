/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  NEO4J_SPE_CLIENT_CERT,
  NEO4J_SPE_CLIENT_CERT_FILE,
  NEO4J_SPE_CLIENT_KEY,
  NEO4J_SPE_CLIENT_KEY_FILE,
} from "./config.js";

// ---------------------------------------------------------------------------
// The coordinator's client certificate (ADR-100 decision 3, ADR-106)
// ---------------------------------------------------------------------------
//
// One key and certificate, signed by the SPE CA with clientAuth only
// (scripts/azure/sign-coordinator-cert.sh), for every connection the proxy
// makes to a workspace: the gateway's POST /federated/run (spe-dispatch.ts),
// Bolt, which requires it once the workspace runs with client_auth REQUIRE
// (db.ts workspaceDriverOptions), and the pinned handshake of ADR-105
// (spe-channel.ts). As PEM text (NEO4J_SPE_CLIENT_KEY, NEO4J_SPE_CLIENT_CERT,
// for an ACA secret) or as files (..._FILE). The key is never logged.

export interface ClientPems {
  key: string;
  cert: string;
}

export interface ClientSettings {
  key?: string;
  keyFile?: string;
  cert?: string;
  certFile?: string;
}

const FROM_ENV: ClientSettings = {
  key: NEO4J_SPE_CLIENT_KEY,
  keyFile: NEO4J_SPE_CLIENT_KEY_FILE,
  cert: NEO4J_SPE_CLIENT_CERT,
  certFile: NEO4J_SPE_CLIENT_CERT_FILE,
};

/** The key and certificate as PEM, or null when either is not configured. */
export function coordinatorPems(
  s: ClientSettings = FROM_ENV,
): ClientPems | null {
  const key = s.key ?? (s.keyFile ? readFileSync(s.keyFile, "utf8") : null);
  const cert = s.cert ?? (s.certFile ? readFileSync(s.certFile, "utf8") : null);
  return key && cert ? { key, cert } : null;
}

/** What neo4j-driver reads a client certificate from: two file paths. */
export interface ClientFiles {
  certfile: string;
  keyfile: string;
}

/**
 * The key and certificate as files for neo4j-driver, which reads only
 * files: the configured ones, or the PEM text written once into a private
 * temporary directory (0600). Null when either is not configured.
 */
export function coordinatorFiles(
  s: ClientSettings = FROM_ENV,
): ClientFiles | null {
  if (!(s.key || s.keyFile) || !(s.cert || s.certFile)) return null;
  let dir: string | undefined;
  const file = (name: string, text: string) => {
    dir ??= mkdtempSync(join(tmpdir(), "spe-client-"));
    const path = join(dir, name);
    writeFileSync(path, text, { mode: 0o600 });
    return path;
  };
  return {
    keyfile: s.keyFile ?? file("client.key", s.key as string),
    certfile: s.certFile ?? file("client.crt", s.cert as string),
  };
}

/**
 * The driver's clientCertificate option for these files, as a provider.
 * neo4j-driver 5.28 and 6.3 turn a plain { certfile, keyfile } into a
 * provider only for a bolt+s or neo4j+s URI; with bolt:// and encryption
 * in the config, as workspaceDriverOptions sets it, a plain object fails
 * with "getClientCertificate is not a function" (measured 2026-11-29).
 */
export function clientCertificateProvider(files: ClientFiles): {
  getClientCertificate: () => ClientFiles;
  hasUpdate: () => boolean;
} {
  const certificate = { ...files };
  return {
    getClientCertificate: () => certificate,
    hasUpdate: () => false,
  };
}
