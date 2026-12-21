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
 * The workspace's Bolt server key comes from Trustee (ADR-100 decision 3,
 * ADR-105, #1236), not the secret volume: spe-unlock writes it as PKCS#8
 * PEM, mode 0640 for Neo4j's group, beside the public certificate, into the
 * in-memory directory Neo4j reads its Bolt TLS from. A resource that is not a
 * private key is refused without being echoed. When no key came, a throwaway
 * key and a self-signed certificate go there instead and the data does not,
 * so Neo4j starts empty with a certificate the proxy does not trust.
 */
import {
  X509Certificate,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
} from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BoltTlsKeyError,
  boltTlsKeyPem,
  settleBoltTls,
  speCaFromEnv,
  throwawayBoltTls,
  writeBoltTls,
  writeLoaderTls,
} from "../src/bolt-tls.js";
import type { UnlockOutcome } from "../src/load.js";
import { tlsKeyPath } from "../src/spes.js";

/** A throwaway EC P-256 key, as the admin job makes, in the given encoding. */
function ecKey(type: "pkcs8" | "sec1"): Buffer {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return Buffer.from(privateKey.export({ type, format: "pem" }) as string);
}

const mode = (file: string) => statSync(file).mode & 0o777;

// PEM armour built at run time: the secret scanners in pre-commit match the
// literal header, and no key is committed here, only generated per test.
const armour = (kind: string, edge: "BEGIN" | "END") =>
  `-----${edge} ${kind}-----`;
const PKCS8 = ["PRIVATE", "KEY"].join(" ");
const SEC1 = ["EC", PKCS8].join(" ");

describe("tlsKeyPath", () => {
  it("names the Trustee resource beside the extract key", () => {
    expect(tlsKeyPath(1)).toBe("default/spe-1/tls-key");
    expect(tlsKeyPath(2)).toBe("default/spe-2/tls-key");
  });
});

describe("boltTlsKeyPem", () => {
  it("keeps a PKCS#8 key as PKCS#8 PEM", () => {
    const pem = boltTlsKeyPem(ecKey("pkcs8")).toString("utf8");
    expect(pem.startsWith(armour(PKCS8, "BEGIN"))).toBe(true);
  });

  it("converts a SEC1 key to the PKCS#8 Neo4j reads", () => {
    const sec1 = ecKey("sec1");
    expect(sec1.toString("utf8").startsWith(armour(SEC1, "BEGIN"))).toBe(true);
    const pem = boltTlsKeyPem(sec1).toString("utf8");
    expect(pem.startsWith(armour(PKCS8, "BEGIN"))).toBe(true);
    expect(pem).not.toContain(SEC1);
  });

  it("refuses what is not a PEM private key, and never quotes it", () => {
    const notAKey = Buffer.from("c2VjcmV0LWxvb2tpbmctYnl0ZXM=");
    expect(() => boltTlsKeyPem(notAKey)).toThrow(BoltTlsKeyError);
    try {
      boltTlsKeyPem(notAKey);
    } catch (err) {
      expect((err as Error).message).not.toContain("c2VjcmV0");
    }
    const broken = Buffer.from(
      `${armour(PKCS8, "BEGIN")}\nc2VjcmV0LWxvb2tpbmc=\n${armour(
        PKCS8,
        "END",
      )}\n`,
    );
    expect(() => boltTlsKeyPem(broken)).toThrow(/not an unencrypted PEM/);
    try {
      boltTlsKeyPem(broken);
    } catch (err) {
      expect((err as Error).message).not.toContain("c2VjcmV0");
    }
  });

  it("refuses a public key or a certificate in the key's place", () => {
    const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const pub = Buffer.from(
      publicKey.export({ type: "spki", format: "pem" }) as string,
    );
    expect(() => boltTlsKeyPem(pub)).toThrow(BoltTlsKeyError);
  });
});

let secrets: string;
let out: string;
beforeEach(() => {
  secrets = mkdtempSync(join(tmpdir(), "spe-secrets-"));
  out = join(mkdtempSync(join(tmpdir(), "spe-bolt-")), "bolt-tls");
  writeFileSync(join(secrets, "public.crt"), "certificate\n");
});
afterEach(() => {
  rmSync(secrets, { recursive: true, force: true });
  rmSync(join(out, ".."), { recursive: true, force: true });
});

describe("writeBoltTls", () => {
  it("writes the key 0640 for Neo4j's group and the certificate 0644, and nothing else", () => {
    const pem = boltTlsKeyPem(ecKey("pkcs8"));
    const expected = Buffer.from(pem);
    const written = writeBoltTls(out, {
      privateKeyPem: pem,
      certificateFile: join(secrets, "public.crt"),
    });
    expect(written).toEqual(["private.key", "public.crt"]);
    expect(readFileSync(join(out, "private.key"))).toEqual(expected);
    expect(mode(join(out, "private.key"))).toBe(0o640);
    expect(readFileSync(join(out, "public.crt"), "utf8")).toBe("certificate\n");
    expect(mode(join(out, "public.crt"))).toBe(0o644);
    // The password stays in the secret volume (NEO4J_AUTH_PATH reads it there).
    expect(existsSync(join(out, "neo4j-auth"))).toBe(false);
  });

  it("zeroes the key in memory once it is written", () => {
    const pem = boltTlsKeyPem(ecKey("pkcs8"));
    writeBoltTls(out, {
      privateKeyPem: pem,
      certificateFile: join(secrets, "public.crt"),
    });
    expect(pem.every((b) => b === 0)).toBe(true);
  });

  it("replaces a key already there and sets its mode again", () => {
    const certificateFile = join(secrets, "public.crt");
    writeBoltTls(out, {
      privateKeyPem: boltTlsKeyPem(ecKey("pkcs8")),
      certificateFile,
    });
    const second = boltTlsKeyPem(ecKey("pkcs8"));
    const expected = Buffer.from(second);
    writeBoltTls(out, { privateKeyPem: second, certificateFile });
    expect(readFileSync(join(out, "private.key"))).toEqual(expected);
    expect(mode(join(out, "private.key"))).toBe(0o640);
  });

  it("refuses to write a key without a certificate, and zeroes it", () => {
    const pem = boltTlsKeyPem(ecKey("pkcs8"));
    expect(() => writeBoltTls(out, { privateKeyPem: pem })).toThrow(
      /certificate/,
    );
    expect(pem.every((b) => b === 0)).toBe(true);
    expect(existsSync(join(out, "private.key"))).toBe(false);
  });
});

describe("throwawayBoltTls", () => {
  it("is a fresh P-256 key with a certificate signed by itself", () => {
    const a = throwawayBoltTls();
    const b = throwawayBoltTls();
    const cert = new X509Certificate(a.certificatePem);
    const pub = createPublicKey(createPrivateKey(a.privateKeyPem));
    expect(cert.verify(pub)).toBe(true);
    expect(cert.subject).toBe(cert.issuer);
    expect(cert.subject).toContain("unattested");
    expect(cert.ca).toBe(false);
    expect(cert.checkHost("localhost")).toBe("localhost");
    expect(pub.asymmetricKeyDetails?.namedCurve).toBe("prime256v1");
    expect(a.privateKeyPem.equals(b.privateKeyPem)).toBe(false);
    expect(
      a.privateKeyPem.toString("utf8").startsWith(armour(PKCS8, "BEGIN")),
    ).toBe(true);
  });
});

describe("settleBoltTls (spe-unlock, ADR-105 decisions 2 and 3)", () => {
  const TLS = "default/spe-2/tls-key";
  const base: UnlockOutcome = {
    loadId: "load-1",
    speId: "SPE-2",
    permitId: "permit-test",
    policyHash: null,
    keyPath: "default/spe-2/extract-key",
    ok: true,
    attestedAt: "2026-11-29T08:00:00.000Z",
    keyReleasedAt: "2026-11-29T08:00:01.000Z",
  };
  const opts = () => ({
    dir: out,
    certificateFile: join(secrets, "public.crt"),
  });

  it("writes the released key and the workspace's certificate, and keeps the data", () => {
    const pem = boltTlsKeyPem(ecKey("pkcs8"));
    const expected = Buffer.from(pem);
    const plaintext = Buffer.from("extract");
    const logged: string[] = [];
    const s = settleBoltTls(
      {
        outcome: {
          ...base,
          tlsKey: { path: TLS, releasedAt: base.keyReleasedAt },
        },
        plaintext,
        tlsKey: pem,
      },
      { ...opts(), log: (m) => logged.push(m) },
    );
    expect(s.attested).toBe(true);
    expect(s.outcome.ok).toBe(true);
    expect(s.plaintext?.toString()).toBe("extract");
    expect(readFileSync(join(out, "private.key"))).toEqual(expected);
    expect(readFileSync(join(out, "public.crt"), "utf8")).toBe("certificate\n");
    const body = expected.toString("utf8").split("\n")[1];
    expect(logged.join("\n")).not.toContain(body);
  });

  it("a refused attestation: a throwaway key and certificate, nothing else changes", () => {
    const refused: UnlockOutcome = {
      ...base,
      ok: false,
      stage: "attestation",
      reason: "attestation failed: PolicyDeny",
      keyReleasedAt: undefined,
    };
    const s = settleBoltTls(
      { outcome: refused, plaintext: null, tlsKey: null },
      opts(),
    );
    expect(s.attested).toBe(false);
    expect(s.outcome).toEqual(refused);
    expect(s.plaintext).toBeNull();
    const cert = new X509Certificate(readFileSync(join(out, "public.crt")));
    // Not the workspace's certificate: self-signed, which the proxy does not trust.
    expect(cert.subject).toBe(cert.issuer);
    expect(
      cert.verify(
        createPublicKey(
          createPrivateKey(readFileSync(join(out, "private.key"))),
        ),
      ),
    ).toBe(true);
    expect(mode(join(out, "private.key"))).toBe(0o640);
  });

  it("an extract key released but no TLS key: no data either, a refusal naming the TLS key", () => {
    const plaintext = Buffer.from("patient data");
    const s = settleBoltTls(
      {
        outcome: {
          ...base,
          tlsKey: { path: TLS, reason: `Trustee refused ${TLS}: PolicyDeny` },
        },
        plaintext,
        tlsKey: null,
      },
      opts(),
    );
    expect(s.attested).toBe(false);
    expect(s.plaintext).toBeNull();
    expect(plaintext.every((b) => b === 0)).toBe(true);
    expect(s.outcome).toMatchObject({
      ok: false,
      stage: "key",
      keyPath: TLS,
      reason: expect.stringContaining(`Trustee refused ${TLS}`),
    });
    expect(
      new X509Certificate(readFileSync(join(out, "public.crt"))).subject,
    ).toContain("unattested");
  });

  it("an extract that did not open with the TLS key released: the real key, so the refusal can be read", () => {
    const pem = boltTlsKeyPem(ecKey("pkcs8"));
    const refused: UnlockOutcome = {
      ...base,
      ok: false,
      stage: "decrypt",
      reason: "the released key does not open the extract",
      tlsKey: { path: TLS, releasedAt: base.keyReleasedAt },
    };
    const s = settleBoltTls(
      { outcome: refused, plaintext: null, tlsKey: pem },
      opts(),
    );
    expect(s.attested).toBe(true);
    expect(s.outcome).toEqual(refused);
    expect(readFileSync(join(out, "public.crt"), "utf8")).toBe("certificate\n");
  });
});

/**
 * ADR-106: Bolt requires a client certificate. Neo4j trusts what is in
 * <bolt-tls>/trusted: the SPE CA, for the coordinator, and a self-signed
 * client certificate spe-unlock makes on every boot for the loaders inside
 * the group, whose key goes to the in-memory loader-tls volume only. Written
 * whether or not the workspace attested, so a refused workspace's spe-ingest
 * still reaches its Neo4j to record the refusal.
 */
describe("the Bolt trusted directory and the loader's certificate (ADR-106)", () => {
  const CA_PEM = `${armour("CERTIFICATE", "BEGIN")}\nMIIB\n${armour(
    "CERTIFICATE",
    "END",
  )}\n`;
  let loader: string;
  beforeEach(() => {
    loader = mkdtempSync(join(tmpdir(), "spe-loader-tls-"));
  });
  afterEach(() => rmSync(loader, { recursive: true, force: true }));

  it("speCaFromEnv takes the PEM or base64 of it, and refuses anything else", () => {
    expect(speCaFromEnv(CA_PEM)).toBe(CA_PEM);
    expect(speCaFromEnv(Buffer.from(CA_PEM).toString("base64"))).toBe(CA_PEM);
    expect(() => speCaFromEnv(undefined)).toThrow(/not set/);
    expect(() => speCaFromEnv("bm90IGEgY2VydA==")).toThrow(/not a PEM/);
  });

  it("writes the SPE CA and a fresh clientAuth-only certificate to trusted, its key 0600 to loader-tls", () => {
    const written = writeLoaderTls(out, loader, CA_PEM);
    expect(
      written.map((p) => p.replace(out, "<bolt>").replace(loader, "<loader>")),
    ).toEqual([
      "<bolt>/trusted/spe-ca.crt",
      "<bolt>/trusted/loader.crt",
      "<loader>/client.crt",
      "<loader>/client.key",
    ]);
    expect(readFileSync(join(out, "trusted/spe-ca.crt"), "utf8")).toBe(CA_PEM);
    expect(mode(join(loader, "client.key"))).toBe(0o600);
    expect(mode(join(out, "trusted/loader.crt"))).toBe(0o644);
    const cert = new X509Certificate(readFileSync(join(loader, "client.crt")));
    expect(readFileSync(join(out, "trusted/loader.crt"), "utf8")).toBe(
      readFileSync(join(loader, "client.crt"), "utf8"),
    );
    // For TLS clients only, not a CA and no name to serve: nothing chains to
    // it, and it cannot pass for the workspace.
    expect(cert.keyUsage).toEqual(["1.3.6.1.5.5.7.3.2"]);
    expect(cert.ca).toBe(false);
    expect(cert.subjectAltName).toBeUndefined();
    expect(cert.subject).toBe(cert.issuer);
    const key = createPrivateKey(readFileSync(join(loader, "client.key")));
    expect(cert.checkPrivateKey(key)).toBe(true);
    // The key stays in the loader volume, never in Neo4j's directory.
    expect(existsSync(join(out, "trusted/client.key"))).toBe(false);
    // Another boot, another key.
    writeLoaderTls(out, loader, CA_PEM);
    expect(
      new X509Certificate(readFileSync(join(loader, "client.crt")))
        .fingerprint256,
    ).not.toBe(cert.fingerprint256);
  });

  it("settleBoltTls writes them for an attested and for a refused workspace", () => {
    const base: UnlockOutcome = {
      loadId: "load-1",
      speId: "SPE-1",
      permitId: "permit-test",
      policyHash: null,
      keyPath: "default/spe-1/extract-key",
      ok: false,
      stage: "attestation",
      reason: "attestation failed",
    };
    settleBoltTls(
      { outcome: base, plaintext: null, tlsKey: null },
      {
        dir: out,
        certificateFile: join(secrets, "public.crt"),
        loader: { dir: loader, speCaPem: CA_PEM },
      },
    );
    expect(existsSync(join(out, "trusted/spe-ca.crt"))).toBe(true);
    expect(existsSync(join(loader, "client.key"))).toBe(true);
    rmSync(join(out, "trusted"), { recursive: true });
    settleBoltTls(
      {
        outcome: { ...base, ok: true, stage: undefined, reason: undefined },
        plaintext: Buffer.from("extract"),
        tlsKey: boltTlsKeyPem(ecKey("pkcs8")),
      },
      {
        dir: out,
        certificateFile: join(secrets, "public.crt"),
        loader: { dir: loader, speCaPem: CA_PEM },
      },
    );
    expect(existsSync(join(out, "trusted/loader.crt"))).toBe(true);
  });
});
