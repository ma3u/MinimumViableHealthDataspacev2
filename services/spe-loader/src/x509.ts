/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";

// ---------------------------------------------------------------------------
// The two X.509 structures the loader makes itself (ADR-105, #1236)
// ---------------------------------------------------------------------------
//
// - A certificate signing request for a workspace's Bolt key, made in the
//   Trustee admin job beside the key, so only the request leaves the job
//   (decision 1). The SPE CA signs it with spe-tls.sh.
// - A self-signed certificate for a throwaway key, written by spe-unlock when
//   Trustee released no key, so Neo4j still starts, empty, with a certificate
//   the proxy does not trust (decision 3).
// - A self-signed client certificate for the loaders inside the group
//   (spe-ingest and its gateway), made by spe-unlock on every boot and
//   trusted by Neo4j by itself, once Bolt requires a client certificate
//   (ADR-106).
//
// Node has no API for either, and the key must not leave the process to make
// them (no openssl on a temporary key file), so this is the small part of DER
// they need: EC P-256 keys, ECDSA with SHA-256, a subject of O, OU and CN, a
// subjectAltName of DNS names. Nothing here logs; no error carries a key.

// ---- DER ----------------------------------------------------------------

function derLength(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), derLength(body.length), body]);
}

const seq = (...parts: Buffer[]) => tlv(0x30, ...parts);
const set = (...parts: Buffer[]) => tlv(0x31, ...parts);
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, "utf8"));
const octets = (b: Buffer) => tlv(0x04, b);
const bits = (b: Buffer, unused = 0) => tlv(0x03, Buffer.from([unused]), b);
const TRUE = tlv(0x01, Buffer.from([0xff]));

function oid(dotted: string): Buffer {
  const [a, b, ...rest] = dotted.split(".").map(Number);
  const out = [40 * a + b];
  for (const n of rest) {
    const chunk: number[] = [n & 0x7f];
    for (let v = Math.floor(n / 128); v > 0; v = Math.floor(v / 128))
      chunk.unshift(0x80 | (v & 0x7f));
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
}

/** A non-negative INTEGER from big-endian bytes. */
function uint(b: Buffer): Buffer {
  let i = 0;
  while (i < b.length - 1 && b[i] === 0) i++;
  const v = b.subarray(i);
  return tlv(0x02, v[0] & 0x80 ? Buffer.concat([Buffer.from([0]), v]) : v);
}

/** UTCTime until 2049, GeneralizedTime from 2050 (RFC 5280 4.1.2.5). */
function time(d: Date): Buffer {
  const iso = d.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return d.getUTCFullYear() < 2050
    ? tlv(0x17, Buffer.from(`${iso.slice(2)}Z`, "latin1"))
    : tlv(0x18, Buffer.from(`${iso}Z`, "latin1"));
}

const OID = {
  organization: "2.5.4.10",
  organizationalUnit: "2.5.4.11",
  commonName: "2.5.4.3",
  ecdsaWithSha256: "1.2.840.10045.4.3.2",
  extensionRequest: "1.2.840.113549.1.9.14",
  subjectAltName: "2.5.29.17",
  basicConstraints: "2.5.29.19",
  keyUsage: "2.5.29.15",
  extKeyUsage: "2.5.29.37",
  serverAuth: "1.3.6.1.5.5.7.3.1",
  clientAuth: "1.3.6.1.5.5.7.3.2",
} as const;

const ECDSA_SHA256 = seq(oid(OID.ecdsaWithSha256));

export interface Subject {
  organization?: string;
  organizationalUnit?: string;
  commonName: string;
}

function name(s: Subject): Buffer {
  const rdn = (type: string, value: string) => set(seq(oid(type), utf8(value)));
  return seq(
    ...(s.organization ? [rdn(OID.organization, s.organization)] : []),
    ...(s.organizationalUnit
      ? [rdn(OID.organizationalUnit, s.organizationalUnit)]
      : []),
    rdn(OID.commonName, s.commonName),
  );
}

function extension(id: string, value: Buffer, critical = false): Buffer {
  return seq(oid(id), ...(critical ? [TRUE] : []), octets(value));
}

const DNS_NAME =
  /^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$/;

function subjectAltName(dnsNames: readonly string[]): Buffer {
  for (const n of dnsNames)
    if (!DNS_NAME.test(n) || n.length > 253)
      throw new Error(`'${n}' is not a DNS name`);
  return extension(
    OID.subjectAltName,
    seq(...dnsNames.map((n) => tlv(0x82, Buffer.from(n, "latin1")))),
  );
}

/** The extensions of a TLS server certificate, as spe-tls.sh gives them. */
function serverExtensions(dnsNames: readonly string[]): Buffer[] {
  return [
    extension(OID.basicConstraints, seq(), true),
    // digitalSignature only: bit 0, seven unused bits.
    extension(OID.keyUsage, bits(Buffer.from([0x80]), 7), true),
    extension(OID.extKeyUsage, seq(oid(OID.serverAuth))),
    subjectAltName(dnsNames),
  ];
}

/**
 * The extensions of a TLS client certificate: clientAuth only and no name to
 * serve, so it cannot pass for a server, and not a CA, so nothing chains to
 * it even where it is trusted.
 */
function clientExtensions(): Buffer[] {
  return [
    extension(OID.basicConstraints, seq(), true),
    extension(OID.keyUsage, bits(Buffer.from([0x80]), 7), true),
    extension(OID.extKeyUsage, seq(oid(OID.clientAuth))),
  ];
}

function signed(tbs: Buffer, key: KeyObject): Buffer {
  return seq(tbs, ECDSA_SHA256, bits(sign("sha256", tbs, key)));
}

function pem(label: string, der: Buffer): string {
  const b64 = der.toString("base64").replace(/(.{64})/g, "$1\n");
  return `-----BEGIN ${label}-----\n${b64.replace(
    /\n$/,
    "",
  )}\n-----END ${label}-----\n`;
}

function ecPrivateKey(key: Buffer | KeyObject): KeyObject {
  const k = Buffer.isBuffer(key)
    ? createPrivateKey({ key, format: "pem" })
    : key;
  if (
    k.asymmetricKeyType !== "ec" ||
    k.asymmetricKeyDetails?.namedCurve !== "prime256v1"
  )
    throw new Error("an EC P-256 private key is needed");
  return k;
}

// ---- what the loader makes ---------------------------------------------

/** A new EC P-256 key as PKCS#8 PEM, the form Neo4j reads. */
export function newBoltKey(): Buffer {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return Buffer.from(
    privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    "utf8",
  );
}

/**
 * A PKCS#10 request for `key` (PKCS#8 PEM or a KeyObject), signed by it, with
 * the subject and, as an extensionRequest, the server extensions for
 * `dnsNames`. PEM, public.
 */
export function certificateRequest(
  key: Buffer | KeyObject,
  subject: Subject,
  dnsNames: readonly string[],
): string {
  const k = ecPrivateKey(key);
  const spki = createPublicKey(k).export({ type: "spki", format: "der" });
  const info = seq(
    uint(Buffer.from([0])),
    name(subject),
    spki,
    tlv(
      0xa0,
      seq(oid(OID.extensionRequest), set(seq(...serverExtensions(dnsNames)))),
    ),
  );
  return pem("CERTIFICATE REQUEST", signed(info, k));
}

/**
 * A certificate for `key` signed by itself: subject and issuer the same,
 * valid from an hour ago for `days`, server extensions for `dnsNames`. PEM.
 */
export function selfSignedCertificate(
  key: Buffer | KeyObject,
  subject: Subject,
  dnsNames: readonly string[],
  opts: { now?: Date; days?: number } = {},
): string {
  return selfSigned(key, subject, serverExtensions(dnsNames), opts);
}

/**
 * A self-signed TLS client certificate for `key`: clientAuth only, not a CA,
 * valid from an hour ago for `days` (default 2: one boot). PEM.
 */
export function selfSignedClientCertificate(
  key: Buffer | KeyObject,
  subject: Subject,
  opts: { now?: Date; days?: number } = {},
): string {
  return selfSigned(key, subject, clientExtensions(), {
    days: 2,
    ...opts,
  });
}

function selfSigned(
  key: Buffer | KeyObject,
  subject: Subject,
  extensions: Buffer[],
  opts: { now?: Date; days?: number },
): string {
  const k = ecPrivateKey(key);
  const spki = createPublicKey(k).export({ type: "spki", format: "der" });
  const now = opts.now ?? new Date();
  const from = new Date(now.getTime() - 3600_000);
  const until = new Date(now.getTime() + (opts.days ?? 365) * 86_400_000);
  // A positive 64-bit serial (RFC 5280: at most 20 octets, non-negative).
  const serial = randomBytes(8);
  serial[0] &= 0x7f;
  const tbs = seq(
    tlv(0xa0, uint(Buffer.from([2]))),
    uint(serial),
    ECDSA_SHA256,
    name(subject),
    seq(time(from), time(until)),
    name(subject),
    spki,
    tlv(0xa3, seq(...extensions)),
  );
  return pem("CERTIFICATE", signed(tbs, k));
}
