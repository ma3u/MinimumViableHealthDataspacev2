import { createPrivateKey } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// ---------------------------------------------------------------------------
// The workspace's Bolt TLS directory, from the key Trustee released
// (ADR-100 decision 3, #1236)
// ---------------------------------------------------------------------------
//
// The server key is the Trustee resource default/spe-<n>/tls-key, released
// to the same attested workspace as the extract key, so a copy of the
// template running elsewhere with secrets of its own cannot present the
// workspace's certificate. The certificate is public and the password is the
// loader's, so both may keep coming from the group's secret volume; this
// writes the three into the directory Neo4j uses as its Bolt SSL base
// directory (dbms.ssl.policy.bolt.base_directory).
//
// Nothing here prints or logs the key, and no error message carries it.

export class BoltTlsKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BoltTlsKeyError";
  }
}

/**
 * The released resource as PKCS#8 PEM, which Neo4j reads. spe-tls.sh makes
 * PKCS#8 already; a SEC1 or PKCS#1 PEM is converted. Anything that is not an
 * unencrypted PEM private key is refused, without saying what it was.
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
  /** PKCS#8 PEM, from boltTlsKeyPem. Zeroed once written. */
  privateKeyPem: Buffer;
  /** The workspace's certificate (the secret volume's public.crt). */
  certificateFile: string;
  /** neo4j/<password> for NEO4J_AUTH_PATH (the secret volume's neo4j-auth). */
  authFile: string;
}

/**
 * Writes private.key (0600), public.crt (0644) and neo4j-auth (0600) into
 * `dir`, the names the template's NEO4J_dbms_ssl_policy_bolt_* and
 * NEO4J_AUTH_PATH settings use. A file already there is replaced, and its
 * mode set again. Returns the names written.
 *
 * Neo4j reads the key as its own user (uid 7474 in the official image), so
 * the process that calls this must run as that user, or the 0600 key is
 * unreadable to it.
 */
export function writeBoltTls(dir: string, files: BoltTlsFiles): string[] {
  mkdirSync(dir, { recursive: true });
  const key = join(dir, "private.key");
  try {
    writeFileSync(key, files.privateKeyPem, { mode: 0o600 });
    chmodSync(key, 0o600);
  } finally {
    files.privateKeyPem.fill(0);
  }
  const cert = join(dir, "public.crt");
  copyFileSync(files.certificateFile, cert);
  chmodSync(cert, 0o644);
  const auth = join(dir, "neo4j-auth");
  copyFileSync(files.authFile, auth);
  chmodSync(auth, 0o600);
  return ["private.key", "public.crt", "neo4j-auth"];
}
