/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { KbsAdmin } from "./kbs.js";
import { tlsKeyPath, type SpeNumber } from "./spes.js";
import { certificateRequest, newBoltKey, type Subject } from "./x509.js";

// ---------------------------------------------------------------------------
// A workspace's Bolt TLS key, made beside Trustee (ADR-105 decision 1, #1236)
// ---------------------------------------------------------------------------
//
// Run in the Trustee admin job (mvhd-trustee-admin, as MedReg DE), as the
// extract keys are: a new EC P-256 key goes straight into Trustee as
// default/spe-<n>/tls-key, and only a certificate signing request leaves the
// job, written to the share the script fetches the sealed extracts from.
// The SPE CA signs it on the maintainer's machine (spe-tls.sh) until ADR-100
// moves the CA to the access body.
//
// The request is the marker that the key was made: it is written only once
// Trustee holds the key, so a request on the share means a key in Trustee
// that it belongs to. With a request there, nothing is replaced unless
// `rekey` is given (21-aci-confidential-spe.sh --tls-keys --rekey-tls, or
// when it finds Trustee holding no key for the request).

/** The subject spe-tls.sh gave the workspace certificates before ADR-105. */
export function workspaceSubject(fqdn: string): Subject {
  return {
    organization: "MedReg DE",
    organizationalUnit: "SPE workspaces",
    commonName: fqdn,
  };
}

export interface ProvisionTlsKey {
  admin: Pick<KbsAdmin, "setResource">;
  n: SpeNumber;
  /** The workspace's DNS name: CN and the one subjectAltName. */
  fqdn: string;
  /** Where the request goes (the job's /extracts share). */
  csrOut: string;
  rekey: boolean;
  /** Wraps the Trustee call (retries while Trustee starts); identity by default. */
  withTrustee?: (call: () => Promise<void>) => Promise<void>;
  log?: (msg: string) => void;
}

/** Makes the key and its request, or keeps both. Never logs or writes the key. */
export async function provisionTlsKey(
  p: ProvisionTlsKey,
): Promise<"kept" | "made"> {
  const log = p.log ?? (() => undefined);
  const path = tlsKeyPath(p.n);
  if (existsSync(p.csrOut) && !p.rekey) {
    log(
      `SPE-${p.n}: ${p.csrOut} is there, so Trustee holds ${path}; kept (rekey replaces it)`,
    );
    return "kept";
  }
  const key = newBoltKey();
  let csr: string;
  try {
    // Made before the key goes in, so a bad name changes nothing in Trustee.
    csr = certificateRequest(key, workspaceSubject(p.fqdn), [p.fqdn]);
    const call = () => p.admin.setResource(path, key);
    await (p.withTrustee ? p.withTrustee(call) : call());
  } finally {
    key.fill(0);
  }
  mkdirSync(dirname(p.csrOut), { recursive: true });
  const tmp = `${p.csrOut}.tmp`;
  writeFileSync(tmp, csr, { mode: 0o644 });
  renameSync(tmp, p.csrOut);
  log(
    `SPE-${p.n}: TLS key put into Trustee at ${path} (not written anywhere else); request for ${p.fqdn} at ${p.csrOut}`,
  );
  return "made";
}
