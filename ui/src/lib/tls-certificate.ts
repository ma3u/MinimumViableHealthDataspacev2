/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { connect } from "node:tls";

/** A plain host name such as `auth.ehds.mabu.red`; no wildcard, port or path. */
const HOST =
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

/**
 * What a host's certificate says about its end: the date, when the chain
 * verifies; `expired`, when its one fault is that it has ended; null when the
 * host does not answer in time or presents anything else.
 */
export type PresentedEnd = { end: string } | { expired: true } | null;

/**
 * Reads the end of the certificate a host presents.
 *
 * ARM gives an ACA managed certificate no `expirationDate`, only its subject
 * and provisioning state (#1342), so the operator overview reads the end from
 * the handshake instead. Nothing is sent over the connection.
 *
 * The handshake verifies the chain as any client would. A certificate that
 * fails verification is not read at all: node does not hand its date to a
 * connection it refuses, so an expired one is reported as `expired` from the
 * error code, without a date.
 */
export function presentedCertificateEnd(
  host: string,
  timeoutMs = 5_000,
): Promise<PresentedEnd> {
  if (!HOST.test(host)) return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: PresentedEnd) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    const socket = connect({ host, port: 443, servername: host }, () => {
      const end = Date.parse(socket.getPeerCertificate()?.valid_to ?? "");
      finish(Number.isNaN(end) ? null : { end: new Date(end).toISOString() });
    });
    socket.setTimeout(timeoutMs, () => finish(null));
    socket.on("error", (err) =>
      finish(hasExpired(err) ? { expired: true } : null),
    );
  });
}

/** Node names the verification fault by its OpenSSL code. */
function hasExpired(fault: unknown): boolean {
  const code =
    fault && typeof fault === "object" && "code" in fault
      ? String((fault as { code: unknown }).code)
      : String(fault ?? "");
  return code.includes("CERT_HAS_EXPIRED");
}
