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
 * ADR-105 decision 1 (#1236): the Trustee admin job makes each workspace's
 * Bolt key and puts it into Trustee as default/spe-<n>/tls-key; only a
 * certificate signing request leaves the job. The SPE CA signs that request
 * with spe-tls.sh, which no longer makes keys. A request on the share is the
 * marker that Trustee holds the key, so a second run keeps both unless told
 * to rekey.
 */
import { execFileSync } from "node:child_process";
import {
  X509Certificate,
  createPrivateKey,
  createPublicKey,
} from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { provisionTlsKey, workspaceSubject } from "../src/tls-key.js";
import { certificateRequest, newBoltKey } from "../src/x509.js";

const FQDN = "mvhd-spe-2-test.westeurope.azurecontainer.io";
const SPE_TLS = resolve(__dirname, "../../../scripts/azure/spe-tls.sh");

const hasOpenssl = (() => {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "spe-tls-key-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A fake admin that keeps what was put, as Trustee's repository would. */
function fakeAdmin() {
  const stored = new Map<string, Buffer>();
  const setResource = vi.fn(async (path: string, value: Buffer) => {
    stored.set(path, Buffer.from(value));
  });
  return { stored, admin: { setResource } };
}

describe("certificateRequest", () => {
  it("is signed by the key, for the workspace's name, as spe-tls.sh made it", () => {
    const key = newBoltKey();
    const pem = certificateRequest(key, workspaceSubject(FQDN), [FQDN]);
    expect(pem).toMatch(/^-----BEGIN CERTIFICATE REQUEST-----\n/);
    expect(pem).not.toContain("PRIVATE");
  });

  it("refuses a name that is not a DNS name", () => {
    expect(() =>
      certificateRequest(newBoltKey(), workspaceSubject("x"), ["bad name"]),
    ).toThrow(/not a DNS name/);
  });

  it.skipIf(!hasOpenssl)(
    "verifies with openssl, subject and SAN as asked",
    () => {
      const file = join(dir, "r.csr");
      writeFileSync(
        file,
        certificateRequest(newBoltKey(), workspaceSubject(FQDN), [FQDN]),
      );
      const text = execFileSync(
        "openssl",
        ["req", "-in", file, "-noout", "-verify", "-text"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      );
      expect(text).toContain(`CN=${FQDN}`);
      expect(text).toContain("O=MedReg DE");
      expect(text).toContain(`DNS:${FQDN}`);
      expect(text).toContain("prime256v1");
    },
  );
});

describe("provisionTlsKey (the admin job's tls-key command)", () => {
  it("puts a new key into Trustee and writes only the request out", async () => {
    const { stored, admin } = fakeAdmin();
    const csrOut = join(dir, "extracts", "spe-2-tls.csr");
    const logged: string[] = [];
    const r = await provisionTlsKey({
      admin,
      n: 2,
      fqdn: FQDN,
      csrOut,
      rekey: false,
      log: (m) => logged.push(m),
    });
    expect(r).toBe("made");
    expect([...stored.keys()]).toEqual(["default/spe-2/tls-key"]);
    const key = stored.get("default/spe-2/tls-key") as Buffer;
    // The key Trustee got belongs to the request the job wrote out.
    const csr = readFileSync(csrOut, "utf8");
    expect(csr).toMatch(/^-----BEGIN CERTIFICATE REQUEST-----/);
    expect(csr).not.toContain("PRIVATE");
    expect(createPrivateKey(key).asymmetricKeyDetails?.namedCurve).toBe(
      "prime256v1",
    );
    expect(existsSync(`${csrOut}.tmp`)).toBe(false);
    const body = key.toString("utf8").split("\n")[1];
    expect(logged.join("\n")).not.toContain(body);
    expect(logged.join("\n")).toContain("not written anywhere else");
  });

  it("keeps the key and the request when the request is already there", async () => {
    const { admin } = fakeAdmin();
    const csrOut = join(dir, "spe-1-tls.csr");
    writeFileSync(csrOut, "existing request\n");
    const r = await provisionTlsKey({
      admin,
      n: 1,
      fqdn: FQDN,
      csrOut,
      rekey: false,
    });
    expect(r).toBe("kept");
    expect(admin.setResource).not.toHaveBeenCalled();
    expect(readFileSync(csrOut, "utf8")).toBe("existing request\n");
  });

  it("replaces both with rekey", async () => {
    const { admin } = fakeAdmin();
    const csrOut = join(dir, "spe-1-tls.csr");
    writeFileSync(csrOut, "existing request\n");
    const r = await provisionTlsKey({
      admin,
      n: 1,
      fqdn: FQDN,
      csrOut,
      rekey: true,
    });
    expect(r).toBe("made");
    expect(admin.setResource).toHaveBeenCalledOnce();
    expect(readFileSync(csrOut, "utf8")).toMatch(/CERTIFICATE REQUEST/);
  });

  it("writes no request when Trustee did not take the key, and zeroes the key", async () => {
    let seen: Buffer | null = null;
    const admin = {
      setResource: vi.fn(async (_p: string, v: Buffer) => {
        seen = v;
        throw new Error("Trustee answered 401");
      }),
    };
    const csrOut = join(dir, "spe-1-tls.csr");
    await expect(
      provisionTlsKey({ admin, n: 1, fqdn: FQDN, csrOut, rekey: false }),
    ).rejects.toThrow(/401/);
    expect(existsSync(csrOut)).toBe(false);
    expect((seen as unknown as Buffer).every((b) => b === 0)).toBe(true);
  });

  it("changes nothing in Trustee for a name that cannot be in a certificate", async () => {
    const { admin } = fakeAdmin();
    await expect(
      provisionTlsKey({
        admin,
        n: 1,
        fqdn: "not a name",
        csrOut: join(dir, "x.csr"),
        rekey: false,
      }),
    ).rejects.toThrow(/DNS name/);
    expect(admin.setResource).not.toHaveBeenCalled();
  });
});

describe.skipIf(!hasOpenssl)("spe-tls.sh signs the request (ADR-105)", () => {
  it("gives a certificate for the key in Trustee, under the SPE CA, and makes no key", async () => {
    const { stored, admin } = fakeAdmin();
    const csr = join(dir, "spe-2-tls.csr");
    await provisionTlsKey({
      admin,
      n: 2,
      fqdn: FQDN,
      csrOut: csr,
      rekey: false,
    });
    const ca = join(dir, "ca");
    const out = join(dir, "tls-2");
    execFileSync("bash", [SPE_TLS, ca, csr, out, FQDN], { stdio: "ignore" });
    expect(existsSync(join(out, "private.key"))).toBe(false);
    const cert = new X509Certificate(readFileSync(join(out, "public.crt")));
    const caCert = new X509Certificate(readFileSync(join(ca, "ca.crt")));
    expect(cert.verify(caCert.publicKey)).toBe(true);
    expect(cert.checkHost(FQDN)).toBe(FQDN);
    const key = stored.get("default/spe-2/tls-key") as Buffer;
    expect(
      cert.publicKey.export({ type: "spki", format: "der" }).equals(
        createPublicKey(createPrivateKey(key)).export({
          type: "spki",
          format: "der",
        }),
      ),
    ).toBe(true);
  });

  it("refuses a request for another name, or one that is not a request", async () => {
    const { admin } = fakeAdmin();
    const csr = join(dir, "spe-2-tls.csr");
    await provisionTlsKey({
      admin,
      n: 2,
      fqdn: FQDN,
      csrOut: csr,
      rekey: false,
    });
    const run = (file: string, name: string) =>
      execFileSync(
        "bash",
        [SPE_TLS, join(dir, "ca"), file, join(dir, "o"), name],
        {
          stdio: "pipe",
        },
      );
    expect(() => run(csr, "other.example")).toThrow();
    const junk = join(dir, "junk.csr");
    writeFileSync(junk, "not a request\n");
    expect(() => run(junk, FQDN)).toThrow();
    expect(existsSync(join(dir, "o", "public.crt"))).toBe(false);
  });
});
