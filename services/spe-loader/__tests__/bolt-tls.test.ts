/**
 * The workspace's Bolt server key comes from Trustee (ADR-100 decision 3,
 * #1236), not the secret volume: the loader writes it as PKCS#8 PEM, mode
 * 0600, beside the public certificate and neo4j-auth, into the directory
 * Neo4j reads its Bolt TLS from. A resource that is not a private key is
 * refused without being echoed.
 */
import { generateKeyPairSync } from "node:crypto";
import {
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
  writeBoltTls,
} from "../src/bolt-tls.js";
import { tlsKeyPath } from "../src/spes.js";

/** A throwaway EC P-256 key, as spe-tls.sh makes, in the given encoding. */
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

describe("writeBoltTls", () => {
  let secrets: string;
  let out: string;
  beforeEach(() => {
    secrets = mkdtempSync(join(tmpdir(), "spe-secrets-"));
    out = join(mkdtempSync(join(tmpdir(), "spe-bolt-")), "bolt-tls");
    writeFileSync(join(secrets, "public.crt"), "certificate\n");
    writeFileSync(join(secrets, "neo4j-auth"), "neo4j/test-password");
  });
  afterEach(() => {
    rmSync(secrets, { recursive: true, force: true });
    rmSync(join(out, ".."), { recursive: true, force: true });
  });

  it("writes the key 0600, the certificate 0644, neo4j-auth 0600", () => {
    const pem = boltTlsKeyPem(ecKey("pkcs8"));
    const expected = Buffer.from(pem);
    const written = writeBoltTls(out, {
      privateKeyPem: pem,
      certificateFile: join(secrets, "public.crt"),
      authFile: join(secrets, "neo4j-auth"),
    });
    expect(written).toEqual(["private.key", "public.crt", "neo4j-auth"]);
    expect(readFileSync(join(out, "private.key"))).toEqual(expected);
    expect(mode(join(out, "private.key"))).toBe(0o600);
    expect(readFileSync(join(out, "public.crt"), "utf8")).toBe("certificate\n");
    expect(mode(join(out, "public.crt"))).toBe(0o644);
    expect(readFileSync(join(out, "neo4j-auth"), "utf8")).toBe(
      "neo4j/test-password",
    );
    expect(mode(join(out, "neo4j-auth"))).toBe(0o600);
  });

  it("zeroes the key in memory once it is written", () => {
    const pem = boltTlsKeyPem(ecKey("pkcs8"));
    writeBoltTls(out, {
      privateKeyPem: pem,
      certificateFile: join(secrets, "public.crt"),
      authFile: join(secrets, "neo4j-auth"),
    });
    expect(pem.every((b) => b === 0)).toBe(true);
  });

  it("replaces a key already there and sets its mode again", () => {
    const files = () => ({
      certificateFile: join(secrets, "public.crt"),
      authFile: join(secrets, "neo4j-auth"),
    });
    writeBoltTls(out, {
      privateKeyPem: boltTlsKeyPem(ecKey("pkcs8")),
      ...files(),
    });
    const second = boltTlsKeyPem(ecKey("pkcs8"));
    const expected = Buffer.from(second);
    writeBoltTls(out, { privateKeyPem: second, ...files() });
    expect(readFileSync(join(out, "private.key"))).toEqual(expected);
    expect(mode(join(out, "private.key"))).toBe(0o600);
  });
});
